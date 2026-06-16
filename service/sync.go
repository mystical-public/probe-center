package service

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"sort"
	"strings"
	"time"

	"probe-center/model"
	"probe-center/observability"
	"probe-center/store"

	"gorm.io/gorm"
)

var syncHTTPClient = &http.Client{
	Timeout: 30 * time.Second,
}

const (
	apiDocFormatProbe   = "probe"
	apiDocFormatSwagger = "swagger"
)

func normalizeAPIDocFormat(format string) string {
	switch strings.ToLower(strings.TrimSpace(format)) {
	case "", "default", "probe", "probe-api":
		return apiDocFormatProbe
	case "swagger", "swagger2", "swagger-2", "openapi":
		return apiDocFormatSwagger
	default:
		return strings.ToLower(strings.TrimSpace(format))
	}
}

func getServiceDocURL(svc model.Service, format string) string {
	if normalizeAPIDocFormat(format) == apiDocFormatSwagger && strings.TrimSpace(svc.SwaggerBaseURL) != "" {
		return strings.TrimSpace(svc.SwaggerBaseURL)
	}
	return strings.TrimSpace(svc.BaseURL)
}

func SyncAPIs(serviceID uint, tag string, format string) (*model.Version, error) {
	var svc model.Service
	if err := store.DB.First(&svc, serviceID).Error; err != nil {
		observability.NotifyError("sync_service_not_found", err, map[string]interface{}{
			"serviceId": serviceID,
		})
		return nil, fmt.Errorf("服务不存在: %w", err)
	}

	docFormat := normalizeAPIDocFormat(format)
	url := getServiceDocURL(svc, docFormat)
	log.Printf("[sync] start | serviceId=%d service=%s url=%s tag=%s format=%s", serviceID, svc.Name, url, tag, docFormat)

	resp, err := syncHTTPClient.Get(url)
	if err != nil {
		log.Printf("[sync] request failed | serviceId=%d url=%s err=%v", serviceID, url, err)
		observability.NotifyError("sync_http_request_failed", err, map[string]interface{}{
			"serviceId": serviceID,
			"url":       url,
		})
		return nil, fmt.Errorf("request failed: %w", err)
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(resp.Body)
	if err != nil {
		log.Printf("[sync] read body failed | serviceId=%d url=%s status=%d err=%v", serviceID, url, resp.StatusCode, err)
		observability.NotifyError("sync_read_body_failed", err, map[string]interface{}{
			"serviceId": serviceID,
			"url":       url,
			"status":    resp.StatusCode,
		})
		return nil, fmt.Errorf("read body failed: %w", err)
	}

	log.Printf("[sync] response | serviceId=%d status=%d body_len=%d", serviceID, resp.StatusCode, len(body))

	result, snapshot, err := ParseAPIDocSnapshotText(string(body), docFormat)
	if err != nil {
		log.Printf("[sync] unmarshal failed | serviceId=%d url=%s err=%v body=%s", serviceID, url, err, truncateForLog(string(body), 1000))
		observability.NotifyError("sync_unmarshal_failed", err, map[string]interface{}{
			"serviceId": serviceID,
			"url":       url,
			"status":    resp.StatusCode,
			"body":      truncateForLog(string(body), 1000),
		})
		return nil, fmt.Errorf("unmarshal %s json failed: %w", docFormat, err)
	}

	ver, count, err := saveProbeSnapshot(serviceID, tag, snapshot, result)
	if err != nil {
		return nil, err
	}

	log.Printf("[sync] completed | serviceId=%d versionId=%d totalApiCount=%d savedApiCount=%d", serviceID, ver.ID, result.TotalApiCount, count)
	return ver, nil
}

func ImportAPIsFromText(serviceID uint, tag string, text string, format string) (*model.Version, error) {
	if _, err := findService(serviceID); err != nil {
		observability.NotifyError("import_service_not_found", err, map[string]interface{}{
			"serviceId": serviceID,
		})
		return nil, fmt.Errorf("服务不存在: %w", err)
	}

	docFormat := normalizeAPIDocFormat(format)
	result, snapshot, err := ParseAPIDocSnapshotText(text, docFormat)
	if err != nil {
		observability.NotifyError("import_probe_text_invalid", err, map[string]interface{}{
			"serviceId": serviceID,
			"body":      truncateForLog(text, 1000),
		})
		return nil, err
	}

	log.Printf("[import] start | serviceId=%d tag=%s format=%s totalApiCount=%d snapshot_len=%d", serviceID, tag, docFormat, result.TotalApiCount, len(snapshot))
	ver, count, err := saveProbeSnapshot(serviceID, tag, snapshot, result)
	if err != nil {
		return nil, err
	}
	log.Printf("[import] completed | serviceId=%d versionId=%d totalApiCount=%d savedApiCount=%d", serviceID, ver.ID, result.TotalApiCount, count)
	return ver, nil
}

func findService(serviceID uint) (*model.Service, error) {
	var svc model.Service
	if err := store.DB.First(&svc, serviceID).Error; err != nil {
		return nil, err
	}
	return &svc, nil
}

func saveProbeSnapshot(serviceID uint, tag string, snapshot string, result model.ProbeResult) (*model.Version, int, error) {
	ver := model.Version{
		ServiceID: serviceID,
		Tag:       tag,
		Snapshot:  snapshot,
		ApiCount:  result.TotalApiCount,
	}
	if err := store.DB.Create(&ver).Error; err != nil {
		observability.NotifyError("sync_version_save_failed", err, map[string]interface{}{
			"serviceId": serviceID,
			"tag":       tag,
		})
		return nil, 0, err
	}

	count := 0
	for _, group := range result.Groups {
		for _, api := range group.Apis {
			paramsJSON, _ := json.Marshal(api.Params)
			returnJSON, _ := json.Marshal(api.ReturnFields)
			bodyJSON, _ := json.Marshal(api.RequestBodyFields)

			var identity model.ApiIdentity
			err := store.DB.Where("service_id = ? AND url = ? AND http_method = ?", serviceID, api.URL, api.HttpMethod).First(&identity).Error
			if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
				log.Printf("[sync] query api identity failed | serviceId=%d url=%s method=%s err=%v", serviceID, api.URL, api.HttpMethod, err)
				observability.NotifyError("sync_api_identity_query_failed", err, map[string]interface{}{
					"serviceId": serviceID,
					"url":       api.URL,
					"method":    api.HttpMethod,
				})
				continue
			}
			if errors.Is(err, gorm.ErrRecordNotFound) {
				identity = model.ApiIdentity{
					ServiceID:  serviceID,
					URL:        api.URL,
					HttpMethod: api.HttpMethod,
				}
				if errCreate := store.DB.Create(&identity).Error; errCreate != nil {
					log.Printf("[sync] create api identity failed | serviceId=%d url=%s method=%s err=%v", serviceID, api.URL, api.HttpMethod, errCreate)
					observability.NotifyError("sync_api_identity_save_failed", errCreate, map[string]interface{}{
						"serviceId": serviceID,
						"url":       api.URL,
						"method":    api.HttpMethod,
					})
					continue
				}
				log.Printf("[sync] create api identity success | id=%d url=%s method=%s", identity.ID, api.URL, api.HttpMethod)
			}

			record := model.ApiRecord{
				VersionID:     ver.ID,
				ApiIdentityID: identity.ID,
				ServiceID:     serviceID,
				URL:           api.URL,
				HttpMethod:    api.HttpMethod,
				Controller:    api.ControllerName,
				MethodName:    api.MethodName,
				Deprecated:    api.Deprecated,
				Produces:      api.Produces,
				Consumes:      api.Consumes,
				ReturnType:    api.ReturnType,
				ParamsJSON:    string(paramsJSON),
				ReturnJSON:    string(returnJSON),
				BodyJSON:      string(bodyJSON),
			}
			if err := store.DB.Create(&record).Error; err != nil {
				log.Printf("[sync] create api record failed | serviceId=%d versionId=%d url=%s method=%s err=%v", serviceID, ver.ID, api.URL, api.HttpMethod, err)
				observability.NotifyError("sync_api_record_save_failed", err, map[string]interface{}{
					"serviceId": serviceID,
					"versionId": ver.ID,
					"url":       api.URL,
					"method":    api.HttpMethod,
				})
				continue
			}
			count++
		}
	}

	return &ver, count, nil
}

func ParseAPIDocSnapshotText(text string, format string) (model.ProbeResult, string, error) {
	switch normalizeAPIDocFormat(format) {
	case apiDocFormatProbe:
		return ParseProbeSnapshotText(text)
	case apiDocFormatSwagger:
		return ParseSwaggerSnapshotText(text)
	default:
		return model.ProbeResult{}, "", fmt.Errorf("不支持的接口文档格式: %s", format)
	}
}

func ParseProbeSnapshotText(text string) (model.ProbeResult, string, error) {
	raw := strings.TrimSpace(stripJSONCodeFence(text))
	if raw == "" {
		return model.ProbeResult{}, "", fmt.Errorf("导入内容不能为空")
	}

	candidates := []string{raw}
	if extracted, ok := extractJSONObject(raw); ok && extracted != raw {
		candidates = append(candidates, extracted)
	}

	var lastErr error
	for _, candidate := range candidates {
		result, normalized, err := parseProbeJSON(candidate)
		if err == nil {
			return result, normalized, nil
		}
		lastErr = err
	}
	if lastErr == nil {
		lastErr = fmt.Errorf("未找到有效的 JSON 对象")
	}
	return model.ProbeResult{}, "", fmt.Errorf("解析 probe-api JSON 失败: %w", lastErr)
}

func parseProbeJSON(raw string) (model.ProbeResult, string, error) {
	var root json.RawMessage
	if err := json.Unmarshal([]byte(raw), &root); err != nil {
		return model.ProbeResult{}, "", err
	}

	result, ok, err := decodeProbeResult(root)
	if err != nil {
		return model.ProbeResult{}, "", err
	}
	if !ok {
		return model.ProbeResult{}, "", fmt.Errorf("JSON 中缺少 groups/apis 字段")
	}

	normalizeProbeResult(&result)
	if err := validateProbeResult(result); err != nil {
		return model.ProbeResult{}, "", err
	}

	normalized, err := json.Marshal(result)
	if err != nil {
		return model.ProbeResult{}, "", err
	}
	return result, string(normalized), nil
}

func decodeProbeResult(raw json.RawMessage) (model.ProbeResult, bool, error) {
	var result model.ProbeResult
	if err := json.Unmarshal(raw, &result); err == nil && len(result.Groups) > 0 {
		return result, true, nil
	}

	var wrapper map[string]json.RawMessage
	if err := json.Unmarshal(raw, &wrapper); err != nil {
		return model.ProbeResult{}, false, err
	}
	for _, key := range []string{"data", "result", "probe", "doc"} {
		child, exists := wrapper[key]
		if !exists {
			continue
		}
		result, ok, err := decodeProbeResult(child)
		if err != nil {
			return model.ProbeResult{}, false, err
		}
		if ok {
			return result, true, nil
		}
	}
	return model.ProbeResult{}, false, nil
}

func normalizeProbeResult(result *model.ProbeResult) {
	count := 0
	for gi := range result.Groups {
		for ai := range result.Groups[gi].Apis {
			api := &result.Groups[gi].Apis[ai]
			api.URL = strings.TrimSpace(api.URL)
			api.HttpMethod = strings.ToUpper(strings.TrimSpace(api.HttpMethod))
			if api.HttpMethod == "" {
				api.HttpMethod = "GET"
			}
			if api.ControllerName == "" {
				api.ControllerName = result.Groups[gi].Name
			}
			count++
		}
	}
	if result.TotalApiCount <= 0 {
		result.TotalApiCount = count
	}
}

func validateProbeResult(result model.ProbeResult) error {
	if len(result.Groups) == 0 {
		return fmt.Errorf("未找到接口分组 groups")
	}
	count := 0
	for _, group := range result.Groups {
		for _, api := range group.Apis {
			if strings.TrimSpace(api.URL) == "" {
				return fmt.Errorf("存在 URL 为空的接口")
			}
			count++
		}
	}
	if count == 0 {
		return fmt.Errorf("未找到可导入的接口")
	}
	return nil
}

type swaggerDoc struct {
	Swagger     string                                 `json:"swagger"`
	Info        swaggerInfo                            `json:"info"`
	Host        string                                 `json:"host"`
	BasePath    string                                 `json:"basePath"`
	Paths       map[string]map[string]swaggerOperation `json:"paths"`
	Definitions map[string]swaggerSchema               `json:"definitions"`
}

type swaggerInfo struct {
	Title       string `json:"title"`
	Description string `json:"description"`
	Version     string `json:"version"`
}

type swaggerOperation struct {
	Tags        []string                   `json:"tags"`
	Summary     string                     `json:"summary"`
	Description string                     `json:"description"`
	OperationID string                     `json:"operationId"`
	Consumes    []string                   `json:"consumes"`
	Produces    []string                   `json:"produces"`
	Deprecated  bool                       `json:"deprecated"`
	Parameters  []swaggerParameter         `json:"parameters"`
	Responses   map[string]swaggerResponse `json:"responses"`
}

type swaggerParameter struct {
	Name        string         `json:"name"`
	In          string         `json:"in"`
	Description string         `json:"description"`
	Required    bool           `json:"required"`
	Type        string         `json:"type"`
	Format      string         `json:"format"`
	Default     interface{}    `json:"default"`
	Example     interface{}    `json:"example"`
	Schema      *swaggerSchema `json:"schema"`
}

type swaggerResponse struct {
	Description string         `json:"description"`
	Schema      *swaggerSchema `json:"schema"`
}

type swaggerSchema struct {
	Ref                  string                   `json:"$ref"`
	OriginalRef          string                   `json:"originalRef"`
	Type                 string                   `json:"type"`
	Format               string                   `json:"format"`
	Title                string                   `json:"title"`
	Description          string                   `json:"description"`
	Required             []string                 `json:"required"`
	Properties           map[string]swaggerSchema `json:"properties"`
	Items                *swaggerSchema           `json:"items"`
	AdditionalProperties *swaggerSchema           `json:"additionalProperties"`
	Example              interface{}              `json:"example"`
}

func ParseSwaggerSnapshotText(text string) (model.ProbeResult, string, error) {
	raw := strings.TrimSpace(stripJSONCodeFence(text))
	if raw == "" {
		return model.ProbeResult{}, "", fmt.Errorf("导入内容不能为空")
	}
	if extracted, ok := extractJSONObject(raw); ok {
		raw = extracted
	}

	var doc swaggerDoc
	if err := json.Unmarshal([]byte(raw), &doc); err != nil {
		return model.ProbeResult{}, "", fmt.Errorf("解析 swagger JSON 失败: %w", err)
	}
	if len(doc.Paths) == 0 {
		return model.ProbeResult{}, "", fmt.Errorf("swagger JSON 中缺少 paths")
	}

	result := convertSwaggerToProbeResult(doc)
	normalizeProbeResult(&result)
	if err := validateProbeResult(result); err != nil {
		return model.ProbeResult{}, "", err
	}
	normalized, err := json.Marshal(result)
	if err != nil {
		return model.ProbeResult{}, "", err
	}
	return result, string(normalized), nil
}

func convertSwaggerToProbeResult(doc swaggerDoc) model.ProbeResult {
	groupMap := make(map[string]*model.ProbeGroup)
	methods := []string{"get", "post", "put", "delete", "patch", "head", "options"}
	paths := make([]string, 0, len(doc.Paths))
	for path := range doc.Paths {
		paths = append(paths, path)
	}
	sort.Strings(paths)

	for _, path := range paths {
		operations := doc.Paths[path]
		for _, method := range methods {
			op, ok := operations[method]
			if !ok {
				continue
			}
			groupName := swaggerOperationGroupName(op)
			group := groupMap[groupName]
			if group == nil {
				group = &model.ProbeGroup{Name: groupName, Description: groupName, ControllerClass: groupName}
				groupMap[groupName] = group
			}
			group.Apis = append(group.Apis, convertSwaggerOperation(doc, path, method, groupName, op))
		}
	}

	groupNames := make([]string, 0, len(groupMap))
	for name := range groupMap {
		groupNames = append(groupNames, name)
	}
	sort.Strings(groupNames)
	groups := make([]model.ProbeGroup, 0, len(groupNames))
	total := 0
	for _, name := range groupNames {
		group := *groupMap[name]
		total += len(group.Apis)
		groups = append(groups, group)
	}

	return model.ProbeResult{
		Title:         firstText(doc.Info.Title, "Swagger API"),
		Description:   doc.Info.Description,
		Version:       doc.Info.Version,
		BaseURL:       strings.TrimRight(doc.Host, "/") + normalizeSwaggerBasePath(doc.BasePath),
		Groups:        groups,
		TotalApiCount: total,
	}
}

func convertSwaggerOperation(doc swaggerDoc, path string, method string, groupName string, op swaggerOperation) model.ProbeApi {
	params := make([]model.ProbeParam, 0, len(op.Parameters))
	bodyFields := []model.ProbeField{}
	for _, param := range op.Parameters {
		paramIn := strings.ToLower(strings.TrimSpace(param.In))
		if paramIn == "body" && param.Schema != nil {
			bodyFields = append(bodyFields, schemaToProbeFields(doc, param.Name, param.Description, *param.Schema, param.Required, map[string]bool{})...)
			continue
		}
		params = append(params, model.ProbeParam{
			Name:      param.Name,
			Type:      swaggerParamType(param),
			Desc:      param.Description,
			Required:  param.Required,
			Example:   swaggerExampleText(param.Example, param.Default),
			ParamType: firstText(paramIn, "query"),
		})
	}

	returnType, returnFields := swaggerOperationReturnFields(doc, op)
	return model.ProbeApi{
		URL:               path,
		HttpMethod:        strings.ToUpper(method),
		Name:              firstText(op.Summary, op.OperationID, path),
		Description:       firstText(op.Description, op.Summary),
		Deprecated:        op.Deprecated,
		ControllerName:    groupName,
		MethodName:        op.OperationID,
		Produces:          strings.Join(op.Produces, ","),
		Consumes:          strings.Join(op.Consumes, ","),
		Params:            params,
		ReturnType:        returnType,
		ReturnFields:      returnFields,
		RequestBodyFields: bodyFields,
	}
}

func swaggerOperationGroupName(op swaggerOperation) string {
	if len(op.Tags) > 0 && strings.TrimSpace(op.Tags[0]) != "" {
		return strings.TrimSpace(op.Tags[0])
	}
	return "default"
}

func swaggerOperationReturnFields(doc swaggerDoc, op swaggerOperation) (string, []model.ProbeField) {
	if len(op.Responses) == 0 {
		return "", nil
	}
	for _, code := range []string{"200", "201", "default"} {
		if resp, ok := op.Responses[code]; ok && resp.Schema != nil {
			return swaggerSchemaDisplayName(*resp.Schema), schemaToProbeFields(doc, "response", resp.Description, *resp.Schema, false, map[string]bool{})
		}
	}
	codes := make([]string, 0, len(op.Responses))
	for code := range op.Responses {
		codes = append(codes, code)
	}
	sort.Strings(codes)
	for _, code := range codes {
		resp := op.Responses[code]
		if resp.Schema != nil {
			return swaggerSchemaDisplayName(*resp.Schema), schemaToProbeFields(doc, "response", resp.Description, *resp.Schema, false, map[string]bool{})
		}
	}
	return "", nil
}

func schemaToProbeFields(doc swaggerDoc, name string, desc string, schema swaggerSchema, required bool, seen map[string]bool) []model.ProbeField {
	resolved, refName := resolveSwaggerSchema(doc, schema, seen)
	fieldName := firstText(name, refName, resolved.Title)
	fieldDesc := firstText(desc, resolved.Description)
	fieldType := swaggerSchemaType(resolved, refName)
	field := model.ProbeField{
		Name:     fieldName,
		Type:     fieldType,
		Desc:     fieldDesc,
		Required: required,
	}

	if strings.EqualFold(resolved.Type, "array") && resolved.Items != nil {
		itemFields := schemaToProbeFields(doc, "items", "", *resolved.Items, false, copyStringBoolMap(seen))
		if len(itemFields) == 1 && itemFields[0].Name == "items" {
			field.Children = itemFields[0].Children
		} else {
			field.Children = itemFields
		}
		return []model.ProbeField{field}
	}

	requiredSet := make(map[string]bool, len(resolved.Required))
	for _, key := range resolved.Required {
		requiredSet[key] = true
	}
	if len(resolved.Properties) > 0 {
		keys := make([]string, 0, len(resolved.Properties))
		for key := range resolved.Properties {
			keys = append(keys, key)
		}
		sort.Strings(keys)
		for _, key := range keys {
			field.Children = append(field.Children, schemaToProbeFields(doc, key, "", resolved.Properties[key], requiredSet[key], copyStringBoolMap(seen))...)
		}
	}
	return []model.ProbeField{field}
}

func resolveSwaggerSchema(doc swaggerDoc, schema swaggerSchema, seen map[string]bool) (swaggerSchema, string) {
	ref := strings.TrimSpace(schema.Ref)
	if ref == "" {
		return schema, ""
	}
	refName := strings.TrimPrefix(ref, "#/definitions/")
	if refName == ref || refName == "" || seen[refName] {
		return schema, refName
	}
	target, ok := doc.Definitions[refName]
	if !ok {
		return schema, refName
	}
	seen[refName] = true
	if target.Title == "" {
		target.Title = firstText(schema.Title, refName)
	}
	if target.Description == "" {
		target.Description = schema.Description
	}
	return target, refName
}

func swaggerParamType(param swaggerParameter) string {
	if param.Schema != nil {
		return swaggerSchemaDisplayName(*param.Schema)
	}
	return swaggerScalarType(param.Type, param.Format)
}

func swaggerSchemaDisplayName(schema swaggerSchema) string {
	if schema.Ref != "" {
		return strings.TrimPrefix(schema.Ref, "#/definitions/")
	}
	if schema.Type == "array" && schema.Items != nil {
		return "array<" + swaggerSchemaDisplayName(*schema.Items) + ">"
	}
	return swaggerScalarType(schema.Type, schema.Format)
}

func swaggerSchemaType(schema swaggerSchema, refName string) string {
	if schema.Type == "array" && schema.Items != nil {
		return "array<" + swaggerSchemaDisplayName(*schema.Items) + ">"
	}
	return firstText(swaggerScalarType(schema.Type, schema.Format), refName)
}

func swaggerScalarType(typ string, format string) string {
	typ = strings.TrimSpace(typ)
	format = strings.TrimSpace(format)
	if typ == "" {
		return "object"
	}
	if format != "" {
		return typ + "(" + format + ")"
	}
	return typ
}

func swaggerExampleText(values ...interface{}) string {
	for _, value := range values {
		if value == nil {
			continue
		}
		switch v := value.(type) {
		case string:
			return v
		default:
			data, err := json.Marshal(v)
			if err == nil {
				return string(data)
			}
		}
	}
	return ""
}

func normalizeSwaggerBasePath(basePath string) string {
	basePath = strings.TrimSpace(basePath)
	if basePath == "" || basePath == "/" {
		return ""
	}
	if !strings.HasPrefix(basePath, "/") {
		basePath = "/" + basePath
	}
	return strings.TrimRight(basePath, "/")
}

func firstText(values ...string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return strings.TrimSpace(value)
		}
	}
	return ""
}

func copyStringBoolMap(source map[string]bool) map[string]bool {
	result := make(map[string]bool, len(source))
	for key, value := range source {
		result[key] = value
	}
	return result
}

func stripJSONCodeFence(text string) string {
	trimmed := strings.TrimSpace(text)
	if !strings.HasPrefix(trimmed, "```") {
		return trimmed
	}
	lines := strings.Split(trimmed, "\n")
	if len(lines) < 2 {
		return trimmed
	}
	if strings.HasPrefix(strings.TrimSpace(lines[0]), "```") {
		lines = lines[1:]
	}
	if len(lines) > 0 && strings.HasPrefix(strings.TrimSpace(lines[len(lines)-1]), "```") {
		lines = lines[:len(lines)-1]
	}
	return strings.TrimSpace(strings.Join(lines, "\n"))
}

func extractJSONObject(text string) (string, bool) {
	start := strings.Index(text, "{")
	end := strings.LastIndex(text, "}")
	if start < 0 || end <= start {
		return "", false
	}
	candidate := strings.TrimSpace(text[start : end+1])
	if !json.Valid([]byte(candidate)) {
		return "", false
	}
	return candidate, true
}

func truncateForLog(s string, max int) string {
	if len(s) <= max {
		return s
	}
	return s[:max] + "...(truncated)"
}
