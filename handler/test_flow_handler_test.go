package handler

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"probe-center/model"
	"probe-center/store"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
)

func setupTestFlowFolderDB(t *testing.T) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.TestFlowFolder{}, &model.TestFlow{}); err != nil {
		t.Fatal(err)
	}
	store.DB = db
}

func setupTestFlowImportSchemaDB(t *testing.T) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.Service{}, &model.ApiRecord{}, &model.SignAlgorithm{}, &model.TestUser{}); err != nil {
		t.Fatal(err)
	}
	store.DB = db
}

func setupTestFlowGraphDB(t *testing.T) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.TestFlow{}, &model.FlowNode{}, &model.FlowEdge{}); err != nil {
		t.Fatal(err)
	}
	store.DB = db
}

func uintPtr(v uint) *uint {
	return &v
}

func performJSONRequest(router *gin.Engine, method, path string, body interface{}) *httptest.ResponseRecorder {
	payload, _ := json.Marshal(body)
	req := httptest.NewRequest(method, path, bytes.NewReader(payload))
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	router.ServeHTTP(w, req)
	return w
}

func TestNormalizeFlowFolderIDTreatsNilAndZeroAsRoot(t *testing.T) {
	if got := normalizeFlowFolderID(nil); got != nil {
		t.Fatalf("expected nil folder id, got %#v", got)
	}
	if got := normalizeFlowFolderID(uintPtr(0)); got != nil {
		t.Fatalf("expected zero folder id to normalize to nil, got %#v", got)
	}
	if got := normalizeFlowFolderID(uintPtr(7)); got == nil || *got != 7 {
		t.Fatalf("expected folder id 7, got %#v", got)
	}
}

func TestValidateFlowFolderParentRejectsCrossServiceParent(t *testing.T) {
	setupTestFlowFolderDB(t)
	parent := model.TestFlowFolder{ServiceID: 2, Name: "other"}
	if err := store.DB.Create(&parent).Error; err != nil {
		t.Fatal(err)
	}

	err := validateFlowFolderParent(1, parent.ID, 0)
	if err == nil || err.Error() != "父目录不属于当前服务" {
		t.Fatalf("expected cross-service parent error, got %v", err)
	}
}

func TestValidateFlowFolderParentRejectsMovingIntoDescendant(t *testing.T) {
	setupTestFlowFolderDB(t)
	root := model.TestFlowFolder{ServiceID: 1, Name: "root"}
	if err := store.DB.Create(&root).Error; err != nil {
		t.Fatal(err)
	}
	child := model.TestFlowFolder{ServiceID: 1, ParentID: &root.ID, Name: "child"}
	if err := store.DB.Create(&child).Error; err != nil {
		t.Fatal(err)
	}

	err := validateFlowFolderParent(1, child.ID, root.ID)
	if err == nil || err.Error() != "不能移动到自己的子目录下" {
		t.Fatalf("expected descendant move error, got %v", err)
	}
}

func TestDeleteTestFlowFolderRejectsNonEmptyFolder(t *testing.T) {
	gin.SetMode(gin.TestMode)
	setupTestFlowFolderDB(t)
	folder := model.TestFlowFolder{ServiceID: 1, Name: "folder"}
	if err := store.DB.Create(&folder).Error; err != nil {
		t.Fatal(err)
	}
	flow := model.TestFlow{ServiceID: 1, FolderID: &folder.ID, Name: "flow"}
	if err := store.DB.Create(&flow).Error; err != nil {
		t.Fatal(err)
	}
	router := gin.New()
	router.DELETE("/test-flow-folders/:id", DeleteTestFlowFolder)

	w := performJSONRequest(router, http.MethodDelete, "/test-flow-folders/1", nil)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected status 400, got %d: %s", w.Code, w.Body.String())
	}
	if !bytes.Contains(w.Body.Bytes(), []byte("目录下还有测试流")) {
		t.Fatalf("expected non-empty folder error, got %s", w.Body.String())
	}
}

func TestNormalizePortableAssertionsRemovesSourceAndFieldFromStatusCode(t *testing.T) {
	input := []interface{}{
		map[string]interface{}{
			"type":   "statusCode",
			"source": "body",
			"field":  "",
			"expect": float64(200),
		},
		map[string]interface{}{
			"type":   "fieldEquals",
			"source": "response",
			"field":  "code",
			"expect": "0",
		},
	}

	got, ok := normalizePortableAssertions(input).([]interface{})
	if !ok || len(got) != 2 {
		t.Fatalf("expected two assertions, got %#v", got)
	}

	status, ok := got[0].(map[string]interface{})
	if !ok {
		t.Fatalf("expected status assertion map, got %#v", got[0])
	}
	if status["type"] != "statusCode" || status["expect"] != float64(200) {
		t.Fatalf("unexpected status assertion: %#v", status)
	}
	if _, exists := status["source"]; exists {
		t.Fatalf("statusCode assertion should not include source: %#v", status)
	}
	if _, exists := status["field"]; exists {
		t.Fatalf("statusCode assertion should not include field: %#v", status)
	}
}

func TestNormalizePortableAssertionsConvertsJSONPathBodyResponseAssertion(t *testing.T) {
	input := []interface{}{
		map[string]interface{}{
			"type":   "fieldEquals",
			"source": "body",
			"field":  "$.code",
			"expect": float64(0),
		},
	}

	got := normalizePortableAssertions(input).([]interface{})
	assertion := got[0].(map[string]interface{})

	if assertion["source"] != "response" {
		t.Fatalf("expected source=response, got %#v", assertion)
	}
	if assertion["field"] != "code" {
		t.Fatalf("expected field=code, got %#v", assertion)
	}
}

func TestNormalizePortableVarExtractConvertsArrayRulesToMapping(t *testing.T) {
	raw := json.RawMessage(`[{"varName":"token","path":"result.token"},{"varName":"userId","path":"result.user.id"}]`)

	got, err := normalizePortableVarExtractField(raw)
	if err != nil {
		t.Fatal(err)
	}
	var parsed map[string]string
	if err := json.Unmarshal([]byte(got), &parsed); err != nil {
		t.Fatal(err)
	}
	if parsed["token"] != "result.token" || parsed["userId"] != "result.user.id" {
		t.Fatalf("unexpected varExtract mapping: %#v", parsed)
	}
}

func TestNormalizePortableJSONFieldConvertsStructuredVariableRefs(t *testing.T) {
	raw := json.RawMessage(`{
		"header":{"Authorization":{"type":"variable","name":"buyer.token"}},
		"body":{"requestId":{"type":"var","varName":"requestId"}},
		"mysql":{"params":[{"type":"flowVar","key":"orderId"}]},
		"script":{"type":"script","scriptId":7}
	}`)

	got, err := normalizePortableJSONField(raw)
	if err != nil {
		t.Fatal(err)
	}
	var parsed map[string]interface{}
	if err := json.Unmarshal([]byte(got), &parsed); err != nil {
		t.Fatal(err)
	}
	header := parsed["header"].(map[string]interface{})
	if header["Authorization"] != "${buyer.token}" {
		t.Fatalf("expected header variable placeholder, got %#v", header["Authorization"])
	}
	body := parsed["body"].(map[string]interface{})
	if body["requestId"] != "${requestId}" {
		t.Fatalf("expected body variable placeholder, got %#v", body["requestId"])
	}
	mysql := parsed["mysql"].(map[string]interface{})
	params := mysql["params"].([]interface{})
	if params[0] != "${orderId}" {
		t.Fatalf("expected mysql param variable placeholder, got %#v", params[0])
	}
	script := parsed["script"].(map[string]interface{})
	if script["type"] != "script" || script["scriptId"] != float64(7) {
		t.Fatalf("script param should remain unchanged, got %#v", script)
	}
}

func TestResolveFlowImportBodyKeepsRawFlowJSON(t *testing.T) {
	body := []byte(`{"schema":"probe-center/test-flow-import@1","version":"1.0","type":"probe-center-test-flow","name":"raw","nodes":[{"nodeKey":"n1","type":"root"}],"edges":[]}`)

	got, err := resolveFlowImportBody(body)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != string(body) {
		t.Fatalf("expected raw body to pass through, got %s", string(got))
	}
}

func TestParsePortableFlowImportAcceptsAIGeneratedKeyAliases(t *testing.T) {
	body := []byte(`{
		"schema":"probe-center/test-flow-import@1",
		"version":"1.0",
		"type":"probe-center-test-flow",
		"name":"alias flow",
		"nodes":[
			{"key":"root","type":"root"},
			{"key":"query_user","type":"mysql"}
		],
		"edges":[
			{"source":"root","target":"query_user","type":"child"}
		]
	}`)

	docs, err := parsePortableFlowImportDocs(body)
	if err != nil {
		t.Fatal(err)
	}
	if len(docs) != 1 {
		t.Fatalf("expected one doc, got %d", len(docs))
	}
	doc := docs[0]
	if doc.Nodes[0].NodeKey != "root" || doc.Nodes[1].NodeKey != "query_user" {
		t.Fatalf("expected key aliases to populate nodeKey, got %#v", doc.Nodes)
	}
	if doc.Edges[0].FromKey != "root" || doc.Edges[0].ToKey != "query_user" || doc.Edges[0].EdgeType != "child" {
		t.Fatalf("expected edge aliases to populate fromKey/toKey/edgeType, got %#v", doc.Edges[0])
	}
	if doc.Nodes[1].SortOrder == 0 || doc.Nodes[1].PosX == 0 || doc.Nodes[1].PosY == 0 {
		t.Fatalf("expected default layout fields, got %#v", doc.Nodes[1])
	}
}

func TestSaveFlowNodesAndEdgesPersistsVarGroup(t *testing.T) {
	setupTestFlowGraphDB(t)

	if err := saveFlowNodesAndEdges(1, []flowNodeReq{
		{
			NodeKey:   "n1",
			Type:      "root",
			SortOrder: 0,
			VarGroup:  "buyer",
		},
		{
			NodeKey:     "n2",
			Type:        "api",
			SortOrder:   1,
			HttpMethod:  "POST",
			UserAlias:   "buyer_user",
			VarGroup:    "buyer",
			ParamValues: "{}",
		},
	}, []flowEdgeReq{
		{FromKey: "n1", ToKey: "n2", EdgeType: "child"},
	}); err != nil {
		t.Fatalf("saveFlowNodesAndEdges error: %v", err)
	}

	var nodes []model.FlowNode
	if err := store.DB.Order("sort_order asc").Find(&nodes).Error; err != nil {
		t.Fatal(err)
	}
	if len(nodes) != 2 {
		t.Fatalf("expected 2 nodes, got %d", len(nodes))
	}
	if nodes[0].VarGroup != "buyer" || nodes[1].VarGroup != "buyer" {
		t.Fatalf("expected varGroup to persist, got %#v", nodes)
	}
}

func TestHydrateFlowNodeServiceIDsBackfillsLegacyNodes(t *testing.T) {
	setupTestFlowGraphDB(t)
	if err := store.DB.AutoMigrate(&model.ApiRecord{}); err != nil {
		t.Fatal(err)
	}

	flow := model.TestFlow{ServiceID: 1, Name: "legacy-flow"}
	if err := store.DB.Create(&flow).Error; err != nil {
		t.Fatal(err)
	}
	api := model.ApiRecord{ServiceID: 2, URL: "/cross/project/api", HttpMethod: "GET"}
	if err := store.DB.Create(&api).Error; err != nil {
		t.Fatal(err)
	}
	apiNode := model.FlowNode{
		FlowID:    flow.ID,
		ServiceID: 0,
		NodeKey:   "n2",
		Type:      "api",
		SortOrder: 1,
		ApiID:     &api.ID,
		ApiUrl:    api.URL,
	}
	rootNode := model.FlowNode{
		FlowID:    flow.ID,
		ServiceID: 0,
		NodeKey:   "n1",
		Type:      "root",
		SortOrder: 0,
	}
	if err := store.DB.Create(&rootNode).Error; err != nil {
		t.Fatal(err)
	}
	if err := store.DB.Create(&apiNode).Error; err != nil {
		t.Fatal(err)
	}

	nodes := []model.FlowNode{rootNode, apiNode}
	if err := hydrateFlowNodeServiceIDs(&flow, nodes); err != nil {
		t.Fatalf("hydrateFlowNodeServiceIDs error: %v", err)
	}
	if nodes[0].ServiceID != 1 {
		t.Fatalf("root node serviceId = %d, want 1", nodes[0].ServiceID)
	}
	if nodes[1].ServiceID != 2 {
		t.Fatalf("api node serviceId = %d, want 2", nodes[1].ServiceID)
	}

	var stored []model.FlowNode
	if err := store.DB.Order("sort_order asc").Find(&stored).Error; err != nil {
		t.Fatal(err)
	}
	if stored[0].ServiceID != 1 || stored[1].ServiceID != 2 {
		t.Fatalf("expected persisted service ids [1 2], got %#v", stored)
	}
}

func TestParsePortableFlowImportDefaultLayoutUsesGraphLayers(t *testing.T) {
	body := []byte(`{
		"schema":"probe-center/test-flow-import@1",
		"version":"1.0",
		"type":"probe-center-test-flow",
		"name":"branch flow",
		"nodes":[
			{"nodeKey":"root","type":"root"},
			{"nodeKey":"setup","type":"api"},
			{"nodeKey":"profile_check","type":"api"},
			{"nodeKey":"db_check","type":"mysql"},
			{"nodeKey":"summary","type":"api","joinPolicy":"allParents"}
		],
		"edges":[
			{"fromKey":"root","toKey":"setup","edgeType":"child"},
			{"fromKey":"setup","toKey":"profile_check","edgeType":"child"},
			{"fromKey":"setup","toKey":"db_check","edgeType":"branch"},
			{"fromKey":"profile_check","toKey":"summary","edgeType":"child"},
			{"fromKey":"db_check","toKey":"summary","edgeType":"branch"}
		]
	}`)

	docs, err := parsePortableFlowImportDocs(body)
	if err != nil {
		t.Fatal(err)
	}
	nodes := make(map[string]portableFlowNodePayload)
	for _, node := range docs[0].Nodes {
		nodes[node.NodeKey] = node
	}
	if nodes["setup"].PosY <= nodes["root"].PosY {
		t.Fatalf("expected setup below root, got root=%#v setup=%#v", nodes["root"], nodes["setup"])
	}
	if nodes["profile_check"].PosY != nodes["db_check"].PosY {
		t.Fatalf("expected branch siblings on same layer, got profile=%#v db=%#v", nodes["profile_check"], nodes["db_check"])
	}
	if nodes["profile_check"].PosX == nodes["db_check"].PosX {
		t.Fatalf("expected branch siblings on different lanes, got profile=%#v db=%#v", nodes["profile_check"], nodes["db_check"])
	}
	if nodes["summary"].PosY <= nodes["profile_check"].PosY {
		t.Fatalf("expected join node below branch siblings, got summary=%#v profile=%#v", nodes["summary"], nodes["profile_check"])
	}
}

func TestBuildFlowImportSchemaIncludesAvailableAPIs(t *testing.T) {
	gin.SetMode(gin.TestMode)
	setupTestFlowImportSchemaDB(t)
	if err := store.DB.Create(&model.ApiRecord{
		ServiceID:  2,
		URL:        "/private/server/push/v1/config",
		HttpMethod: "GET",
		Controller: "PushController",
		MethodName: "config",
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := store.DB.Create(&model.ApiRecord{
		ServiceID:  3,
		URL:        "/other",
		HttpMethod: "POST",
	}).Error; err != nil {
		t.Fatal(err)
	}

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/test-flows/import-schema?serviceId=2", nil)

	schema := buildFlowImportSchemaResponseV2(c)
	apis, ok := schema["availableApis"].([]gin.H)
	if !ok || len(apis) != 1 {
		t.Fatalf("expected one available api, got %#v", schema["availableApis"])
	}
	if apis[0]["apiUrl"] != "/private/server/push/v1/config" || apis[0]["httpMethod"] != "GET" {
		t.Fatalf("unexpected api ref: %#v", apis[0])
	}
}

func TestBuildFlowImportSchemasIncludeProjectPrompt(t *testing.T) {
	gin.SetMode(gin.TestMode)
	setupTestFlowImportSchemaDB(t)
	svc := model.Service{
		Name:     "world-service",
		BaseURL:  "http://example.test/openapi.json",
		AIPrompt: "优先生成登录后的核心业务链路，变量使用 requestId 和 orderNo。",
	}
	if err := store.DB.Create(&svc).Error; err != nil {
		t.Fatal(err)
	}

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/test-flows/import-schema?serviceId=1", nil)

	full := buildFlowImportSchemaResponseV2(c)
	fullPrompt, ok := full["projectPrompt"].(gin.H)
	if !ok || fullPrompt["enabled"] != true || fullPrompt["prompt"] != svc.AIPrompt || fullPrompt["serviceName"] != "world-service" {
		t.Fatalf("unexpected full schema project prompt: %#v", full["projectPrompt"])
	}
	if prompt, ok := full["aiPromptTemplate"].(string); !ok || !strings.Contains(prompt, "projectPrompt") {
		t.Fatalf("expected full ai prompt to mention projectPrompt, got %#v", full["aiPromptTemplate"])
	}

	lite := buildFlowImportLiteSchemaResponse(c)
	litePrompt, ok := lite["projectPrompt"].(gin.H)
	if !ok || litePrompt["enabled"] != true || litePrompt["prompt"] != svc.AIPrompt {
		t.Fatalf("unexpected lite schema project prompt: %#v", lite["projectPrompt"])
	}
}

func TestBuildFlowImportLiteSchemaFocusesOnLocalAIUsage(t *testing.T) {
	gin.SetMode(gin.TestMode)
	setupTestFlowImportSchemaDB(t)
	if err := store.DB.Create(&model.ApiRecord{
		ServiceID:  2,
		URL:        "/private/server/push/v1/config",
		HttpMethod: "GET",
	}).Error; err != nil {
		t.Fatal(err)
	}

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/test-flows/import-schema?serviceId=2&view=lite", nil)

	schema := buildFlowImportLiteSchemaResponse(c)
	if schema["view"] != "lite" {
		t.Fatalf("expected lite view, got %#v", schema["view"])
	}
	if schema["schemaName"] != "probe-center-test-flow-import-lite" {
		t.Fatalf("unexpected schemaName: %#v", schema["schemaName"])
	}
	if _, exists := schema["availableApis"]; exists {
		t.Fatalf("lite schema should not expose full availableApis: %#v", schema["availableApis"])
	}
	sample, ok := schema["availableApisSample"].([]gin.H)
	if !ok || len(sample) != 1 {
		t.Fatalf("expected sampled apis, got %#v", schema["availableApisSample"])
	}
	usageMode, ok := schema["usageMode"].(gin.H)
	if !ok || usageMode["intendedFor"] != "Local AI with codebase access" {
		t.Fatalf("unexpected usage mode: %#v", schema["usageMode"])
	}
	prompt, ok := schema["aiPromptTemplate"].(string)
	if !ok || !strings.Contains(prompt, "business DAG") || !strings.Contains(prompt, "serial chain") {
		t.Fatalf("expected lite prompt to discourage serial workflows, got %q", prompt)
	}
	designRules, ok := schema["diagramDesignRules"].(gin.H)
	if !ok || !strings.Contains(designRules["antiPattern"].(string), "conveyor") {
		t.Fatalf("expected diagram design rules, got %#v", schema["diagramDesignRules"])
	}
}

func TestBuildFlowImportGenericSchemaExcludesProjectRefs(t *testing.T) {
	gin.SetMode(gin.TestMode)
	setupTestFlowImportSchemaDB(t)
	serviceID := uint(2)
	if err := store.DB.Create(&model.ApiRecord{
		ServiceID:  serviceID,
		URL:        "/private/server/push/v1/config",
		HttpMethod: "GET",
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := store.DB.Create(&model.SignAlgorithm{
		Name:       "private-script",
		ScriptType: "variable",
		Status:     "compiled",
		ServiceID:  &serviceID,
	}).Error; err != nil {
		t.Fatal(err)
	}

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/test-flows/import-schema", nil)

	schema := buildFlowImportSchemaResponseV2(c)
	if apis, ok := schema["availableApis"].([]gin.H); !ok || len(apis) != 0 {
		t.Fatalf("expected generic schema to omit available apis, got %#v", schema["availableApis"])
	}
	if scripts, ok := schema["availableScripts"].([]gin.H); !ok || len(scripts) != 0 {
		t.Fatalf("expected generic schema to omit available scripts, got %#v", schema["availableScripts"])
	}
	if users, ok := schema["availableTestUsers"].([]gin.H); !ok || len(users) != 0 {
		t.Fatalf("expected generic schema to omit available test users, got %#v", schema["availableTestUsers"])
	}
}

func TestBuildFlowImportCustomSchemaIncludesReusableIds(t *testing.T) {
	gin.SetMode(gin.TestMode)
	setupTestFlowImportSchemaDB(t)
	serviceID := uint(2)
	globalScript := model.SignAlgorithm{
		Name:       "global-sign",
		ScriptType: "sign",
		Status:     "compiled",
	}
	variableScript := model.SignAlgorithm{
		Name:       "service-variable",
		ScriptType: "variable",
		Status:     "compiled",
		ServiceID:  &serviceID,
	}
	draftScript := model.SignAlgorithm{
		Name:       "draft-variable",
		ScriptType: "variable",
		Status:     "draft",
		ServiceID:  &serviceID,
	}
	if err := store.DB.Create(&globalScript).Error; err != nil {
		t.Fatal(err)
	}
	if err := store.DB.Create(&variableScript).Error; err != nil {
		t.Fatal(err)
	}
	if err := store.DB.Create(&draftScript).Error; err != nil {
		t.Fatal(err)
	}
	user := model.TestUser{
		ServiceID: serviceID,
		Name:      "buyer",
		Headers:   `{"Authorization":"secret"}`,
		Params:    `{"mobile":"secret"}`,
	}
	if err := store.DB.Create(&user).Error; err != nil {
		t.Fatal(err)
	}

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/test-flows/import-schema?serviceId=2", nil)

	schema := buildFlowImportSchemaResponseV2(c)
	signIDs, ok := schema["availableSignScriptIds"].([]uint)
	if !ok || len(signIDs) != 1 || signIDs[0] != globalScript.ID {
		t.Fatalf("unexpected sign script ids: %#v", schema["availableSignScriptIds"])
	}
	variableIDs, ok := schema["availableVariableScriptIds"].([]uint)
	if !ok || len(variableIDs) != 1 || variableIDs[0] != variableScript.ID {
		t.Fatalf("unexpected variable script ids: %#v", schema["availableVariableScriptIds"])
	}
	users, ok := schema["availableTestUsers"].([]gin.H)
	if !ok || len(users) != 1 || users[0]["testUserId"] != user.ID || users[0]["name"] != "buyer" {
		t.Fatalf("unexpected test users: %#v", schema["availableTestUsers"])
	}
	if _, ok := users[0]["headers"]; ok {
		t.Fatalf("test user headers should not be exposed: %#v", users[0])
	}
	if _, ok := users[0]["params"]; ok {
		t.Fatalf("test user params should not be exposed: %#v", users[0])
	}
}

func TestBuildFlowImportAPIBindErrorIsAIRepairable(t *testing.T) {
	setupTestFlowImportSchemaDB(t)
	if err := store.DB.Create(&model.ApiRecord{
		ServiceID:  2,
		URL:        "/private/server/push/v1/config",
		HttpMethod: "GET",
	}).Error; err != nil {
		t.Fatal(err)
	}

	err := buildFlowImportAPIBindError(2, "n2", "/private/server/push/v1/event_configs", "get")
	if err.NodeKey != "n2" || err.HttpMethod != "GET" || err.SchemaPath != "/test-flows/import-schema?serviceId=2" {
		t.Fatalf("unexpected bind error: %#v", err)
	}
	if err.AIPrompt == "" || len(err.Candidates) == 0 {
		t.Fatalf("expected ai prompt and candidates, got %#v", err)
	}
}

func TestFindAPIRecordIDNormalizesURLFormatting(t *testing.T) {
	setupTestFlowImportSchemaDB(t)
	record := model.ApiRecord{
		ServiceID:  2,
		URL:        "/public/client/world/v1/get_checkpoint",
		HttpMethod: "GET",
	}
	if err := store.DB.Create(&record).Error; err != nil {
		t.Fatal(err)
	}

	got, method, err := findAPIRecordID(2, "https://example.test//public/client/world/v1/get_checkpoint/?target=1", "get")
	if err != nil {
		t.Fatal(err)
	}
	if got != record.ID {
		t.Fatalf("api id = %d, want %d", got, record.ID)
	}
	if method != "GET" {
		t.Fatalf("method = %s, want GET", method)
	}
}

func TestFindAPIRecordIDAllowsMultiMethodRecord(t *testing.T) {
	setupTestFlowImportSchemaDB(t)
	record := model.ApiRecord{
		ServiceID:  2,
		URL:        "/public/client/v1/get_user_info",
		HttpMethod: "POST, GET",
	}
	if err := store.DB.Create(&record).Error; err != nil {
		t.Fatal(err)
	}

	got, method, err := findAPIRecordID(2, "/public/client/v1/get_user_info", "POST")
	if err != nil {
		t.Fatal(err)
	}
	if got != record.ID {
		t.Fatalf("api id = %d, want %d", got, record.ID)
	}
	if method != "POST" {
		t.Fatalf("method = %s, want POST", method)
	}

	got, method, err = findAPIRecordID(2, "/public/client/v1/get_user_info", "GET")
	if err != nil {
		t.Fatal(err)
	}
	if got != record.ID {
		t.Fatalf("api id = %d, want %d", got, record.ID)
	}
	if method != "GET" {
		t.Fatalf("method = %s, want GET", method)
	}
}

func TestFindAPIRecordIDMatchesURLAndFallsBackToFirstAllowedMethod(t *testing.T) {
	setupTestFlowImportSchemaDB(t)
	record := model.ApiRecord{
		ServiceID:  2,
		URL:        "/public/client/v1/get_ahaid",
		HttpMethod: "POST, GET",
	}
	if err := store.DB.Create(&record).Error; err != nil {
		t.Fatal(err)
	}

	got, method, err := findAPIRecordID(2, "/public/client/v1/get_ahaid", "DELETE")
	if err != nil {
		t.Fatal(err)
	}
	if got != record.ID {
		t.Fatalf("api id = %d, want %d", got, record.ID)
	}
	if method != "POST" {
		t.Fatalf("method = %s, want POST", method)
	}
}

func TestApplyAPIHTTPMethodOverrideChoosesFirstRequestedAllowedMethod(t *testing.T) {
	api := model.ApiRecord{
		ID:         1906,
		URL:        "/public/client/v1/get_ahaid",
		HttpMethod: "POST, GET",
	}

	if err := applyAPIHTTPMethodOverride(&api, "POST, GET"); err != nil {
		t.Fatal(err)
	}
	if api.HttpMethod != "POST" {
		t.Fatalf("method = %s, want POST", api.HttpMethod)
	}
}

func TestApplyAPIHTTPMethodOverrideDefaultsToFirstAllowedMethod(t *testing.T) {
	api := model.ApiRecord{
		ID:         1906,
		URL:        "/public/client/v1/get_ahaid",
		HttpMethod: "POST, GET",
	}

	if err := applyAPIHTTPMethodOverride(&api, ""); err != nil {
		t.Fatal(err)
	}
	if api.HttpMethod != "POST" {
		t.Fatalf("method = %s, want POST", api.HttpMethod)
	}
}

func TestBuildFlowImportAPICandidatesRanksSimilarDedupedAPIs(t *testing.T) {
	setupTestFlowImportSchemaDB(t)
	records := []model.ApiRecord{
		{ServiceID: 2, URL: "/health", HttpMethod: "GET"},
		{ServiceID: 2, URL: "/health", HttpMethod: "GET"},
		{ServiceID: 2, URL: "/private/client/world/v1/checkpoint", HttpMethod: "POST, GET", Controller: "WorldController", MethodName: "checkpoint"},
		{ServiceID: 2, URL: "/private/client/referral/record/query_by_invitee", HttpMethod: "GET"},
	}
	for _, record := range records {
		if err := store.DB.Create(&record).Error; err != nil {
			t.Fatal(err)
		}
	}

	candidates := buildFlowImportAPICandidates(2, "/public/client/world/v1/get_checkpoint", "POST", 10)
	if len(candidates) == 0 {
		t.Fatal("expected candidates")
	}
	if candidates[0]["apiUrl"] != "/private/client/world/v1/checkpoint" {
		t.Fatalf("top candidate = %#v", candidates[0])
	}
	if candidates[0]["httpMethod"] != "POST" {
		t.Fatalf("top candidate method = %#v, want POST", candidates[0]["httpMethod"])
	}
	healthCount := 0
	for _, candidate := range candidates {
		if candidate["apiUrl"] == "/health" {
			healthCount++
		}
	}
	if healthCount > 1 {
		t.Fatalf("expected deduped health candidate, got %d", healthCount)
	}
}

func TestBuildFlowImportSchemaSplitsMultiMethodAPI(t *testing.T) {
	gin.SetMode(gin.TestMode)
	setupTestFlowImportSchemaDB(t)
	if err := store.DB.Create(&model.ApiRecord{
		ServiceID:  2,
		URL:        "/public/client/v1/get_user_info",
		HttpMethod: "POST, GET",
	}).Error; err != nil {
		t.Fatal(err)
	}

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/test-flows/import-schema?serviceId=2&apiSearch=user", nil)

	schema := buildFlowImportSchemaResponseV2(c)
	apis, ok := schema["availableApis"].([]gin.H)
	if !ok || len(apis) != 2 {
		t.Fatalf("expected two method-specific api refs, got %#v", schema["availableApis"])
	}
	methods := map[string]bool{}
	for _, api := range apis {
		methods[api["httpMethod"].(string)] = true
		if api["apiUrl"] != "/public/client/v1/get_user_info" {
			t.Fatalf("unexpected api url: %#v", api)
		}
	}
	if !methods["POST"] || !methods["GET"] {
		t.Fatalf("expected POST and GET refs, got %#v", methods)
	}
}

func TestBuildFlowImportSchemaSupportsAPISearch(t *testing.T) {
	gin.SetMode(gin.TestMode)
	setupTestFlowImportSchemaDB(t)
	records := []model.ApiRecord{
		{ServiceID: 2, URL: "/private/client/world/v1/checkpoint", HttpMethod: "GET"},
		{ServiceID: 2, URL: "/private/client/referral/record/query_by_invitee", HttpMethod: "GET"},
	}
	for _, record := range records {
		if err := store.DB.Create(&record).Error; err != nil {
			t.Fatal(err)
		}
	}

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/test-flows/import-schema?serviceId=2&apiSearch=world", nil)

	schema := buildFlowImportSchemaResponseV2(c)
	apis, ok := schema["availableApis"].([]gin.H)
	if !ok || len(apis) != 1 {
		t.Fatalf("expected one searched api, got %#v", schema["availableApis"])
	}
	if apis[0]["apiUrl"] != "/private/client/world/v1/checkpoint" {
		t.Fatalf("unexpected searched api: %#v", apis[0])
	}
}
