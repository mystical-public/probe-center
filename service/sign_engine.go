package service

import (
	"bytes"
	"crypto/hmac"
	"crypto/md5"
	"crypto/sha1"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"hash"
	"log"
	"os"
	"os/exec"
	"sort"
	"strings"

	"probe-center/model"
	"probe-center/store"
)

type CompileResult struct {
	PluginPath string
	Output     string
}

var builtInAlgos = map[string]func(params map[string]string, secret string) string{
	"HMAC-MD5":    hmacSignFunc("md5"),
	"HMAC-SHA1":   hmacSignFunc("sha1"),
	"HMAC-SHA256": hmacSignFunc("sha256"),
	"MD5":         plainHashFunc(md5.New),
	"SHA1":        plainHashFunc(sha1.New),
	"SHA256":      plainHashFunc(sha256.New),
	"compat-H5":   compatH5SignFunc(),
	"compat-SDK":  compatSDKSignFunc(),
}

func compatH5SignFunc() func(map[string]string, string) string {
	return func(params map[string]string, secret string) string {
		originStr := ConcatParamsSingleValue(params)
		return CalSignH5(secret, originStr)
	}
}

func compatSDKSignFunc() func(map[string]string, string) string {
	return func(params map[string]string, secret string) string {
		originStr := ConcatParamsSingleValue(params)
		return CalSignSdk(secret, SIGN_IDX, originStr)
	}
}

func hmacSignFunc(algo string) func(map[string]string, string) string {
	return func(params map[string]string, secret string) string {
		var h func() hash.Hash
		switch algo {
		case "md5":
			h = md5.New
		case "sha1":
			h = sha1.New
		case "sha256":
			h = sha256.New
		default:
			h = md5.New
		}
		mac := hmac.New(h, []byte(secret))
		sorted := sortParams(params)
		for _, k := range sorted {
			mac.Write([]byte(k + "=" + params[k]))
		}
		return hex.EncodeToString(mac.Sum(nil))
	}
}

func plainHashFunc(newHash func() hash.Hash) func(map[string]string, string) string {
	return func(params map[string]string, _ string) string {
		h := newHash()
		sorted := sortParams(params)
		for _, k := range sorted {
			h.Write([]byte(k + "=" + params[k]))
		}
		return hex.EncodeToString(h.Sum(nil))
	}
}

func sortParams(params map[string]string) []string {
	keys := make([]string, 0, len(params))
	for k := range params {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

// CompileSignAlgorithm compiles user Go code into a standalone executable.
// This avoids the unsupported plugin mode on Windows.
func CompileSignAlgorithm(algo *model.SignAlgorithm) (*CompileResult, error) {
	return CompileCalculationScript(algo)
}

// ReloadSignPlugin is kept for compatibility. Executable mode does not need preloading.
func ReloadSignPlugin(algoID uint) {
	log.Printf("[SignEngine] 可执行脚本模式，无需预加载 | algoID=%d", algoID)
}

// LoadAllSignPlugins is kept for compatibility. Executable mode does not need preloading.
func LoadAllSignPlugins() {
	log.Printf("[SignEngine] 启动完成 | 脚本运行模式: executable | 内置算法: %s", strings.Join(getBuiltInNames(), ", "))
}

func getBuiltInNames() []string {
	names := make([]string, 0, len(builtInAlgos))
	for k := range builtInAlgos {
		names = append(names, k)
	}
	sort.Strings(names)
	return names
}

func CalculateSignature(algoID *uint, algoName string, params map[string]string, secret string) (string, error) {
	result, _, err := CalculateSignatureWithLogs(algoID, algoName, params, secret)
	return result, err
}

func CalculateSignatureWithLogs(algoID *uint, algoName string, params map[string]string, secret string) (string, string, error) {
	if algoID == nil || *algoID == 0 {
		if fn, ok := builtInAlgos[algoName]; ok {
			result := fn(params, secret)
			log.Printf("[SignEngine] ???????? | algorithm=%s | sign=%s", algoName, result[:min(len(result), 32)])
			return result, "", nil
		}
		return "", "", fmt.Errorf("??????: %s", algoName)
	}

	var algo model.SignAlgorithm
	if err := store.DB.First(&algo, *algoID).Error; err != nil {
		return "", "", fmt.Errorf("????????: %w", err)
	}
	if algo.Status != "compiled" || algo.PluginPath == "" {
		return "", "", fmt.Errorf("????????????(algoID=%d)", *algoID)
	}
	if err := ensureCompiledScriptRunner(&algo); err != nil {
		return "", "", err
	}

	paramsJSON, _ := json.Marshal(map[string]interface{}{
		"params": params,
		"secret": secret,
	})
	result, logs, err := runCompiledScriptWithLogs(algo.PluginPath, string(paramsJSON))
	if err != nil {
		return "", logs, err
	}

	if strings.TrimSpace(logs) != "" {
		log.Printf("[SignEngine] ??????????? | algoID=%d\n%s", *algoID, strings.TrimSpace(logs))
	}
	log.Printf("[SignEngine] ????????? | algoID=%d | sign=%s", *algoID, result[:min(len(result), 32)])
	return result, logs, nil
}

func ExecuteVariableScript(scriptID uint, input map[string]interface{}) (interface{}, error) {
	result, _, err := ExecuteVariableScriptWithLogs(scriptID, input)
	return result, err
}

func ExecuteVariableScriptWithLogs(scriptID uint, input map[string]interface{}) (interface{}, string, error) {
	var script model.SignAlgorithm
	if err := store.DB.First(&script, scriptID).Error; err != nil {
		return nil, "", fmt.Errorf("????????: %w", err)
	}
	if script.Status != "compiled" || script.PluginPath == "" {
		return nil, "", fmt.Errorf("????????????(scriptID=%d)", scriptID)
	}
	if err := ensureCompiledScriptRunner(&script); err != nil {
		return nil, "", err
	}

	inputJSON, _ := json.Marshal(input)
	raw, logs, err := runCompiledScriptWithLogs(script.PluginPath, string(inputJSON))
	if err != nil {
		return nil, logs, err
	}
	if raw == "" {
		return nil, logs, nil
	}
	if strings.TrimSpace(logs) != "" {
		log.Printf("[SignEngine] ???????? | scriptID=%d\n%s", scriptID, strings.TrimSpace(logs))
	}

	var result interface{}
	decoder := json.NewDecoder(bytes.NewReader([]byte(raw)))
	decoder.UseNumber()
	if err := decoder.Decode(&result); err != nil {
		return raw, logs, nil
	}
	return result, logs, nil
}

func ApplySignatureToRequest(api *model.ApiRecord, headers map[string]string, paramValues map[string]map[string]interface{}) error {
	var identity model.ApiIdentity
	if err := store.DB.First(&identity, api.ApiIdentityID).Error; err != nil {
		return fmt.Errorf("查找接口身份失败: %w", err)
	}

	if !identity.SignEnabled {
		return nil
	}

	signParamMap := buildSignParamMap(identity, headers, paramValues)
	if len(signParamMap) == 0 {
		log.Printf("[SignEngine] 无参与签名的参数 | apiIdentityID=%d | skip", identity.ID)
		return nil
	}

	signValue, err := calculateIdentitySignature(&identity, signParamMap)
	if err != nil {
		log.Printf("[SignEngine] 签名计算失败 | apiIdentityID=%d | err=%v", identity.ID, err)
		return fmt.Errorf("签名计算失败: %w", err)
	}

	applySignatureTarget(&identity, headers, paramValues, signValue)
	log.Printf("[SignEngine] 签名已加入 | target=%s | apiIdentityID=%d", getIdentitySignTargetField(identity), identity.ID)
	return nil
}

func findParamValue(paramValues map[string]map[string]interface{}, name string) string {
	for category, params := range paramValues {
		switch category {
		case "query", "header", "path", "cookie":
			if v, ok := params[name]; ok {
				return fmt.Sprintf("%v", v)
			}
		case "body":
			v := findNestedValue(params, name)
			if v != "" {
				return v
			}
		}
	}
	return ""
}

func findNestedValue(m interface{}, key string) string {
	obj, ok := m.(map[string]interface{})
	if !ok {
		return ""
	}
	if v, exists := obj[key]; exists {
		return fmt.Sprintf("%v", v)
	}
	for _, val := range obj {
		if sub, ok := val.(map[string]interface{}); ok {
			if r := findNestedValue(sub, key); r != "" {
				return r
			}
		}
	}
	return ""
}

func calculateIdentitySignature(identity *model.ApiIdentity, signParamMap map[string]string) (string, error) {
	if identity.SignScriptID != nil && *identity.SignScriptID > 0 {
		var script model.SignAlgorithm
		if err := store.DB.First(&script, *identity.SignScriptID).Error; err != nil {
			return "", fmt.Errorf("加载签名脚本失败: %w", err)
		}
		return CalculateSignature(&script.ID, "", signParamMap, "")
	}

	var algoName string
	if identity.SignAlgorithmID != nil {
		var algo model.SignAlgorithm
		store.DB.First(&algo, *identity.SignAlgorithmID)
		algoName = algo.Name
	}
	return CalculateSignature(identity.SignAlgorithmID, algoName, signParamMap, "")
}

func buildSignParamMap(identity model.ApiIdentity, headers map[string]string, paramValues map[string]map[string]interface{}) map[string]string {
	targetField := getIdentitySignTargetField(identity)
	if identity.SignFieldMode == "" || identity.SignFieldMode == "all" {
		return flattenSignInputs(headers, paramValues, identity.SignTargetType, targetField)
	}

	result := make(map[string]string)
	var fields []string
	_ = json.Unmarshal([]byte(identity.SignFieldConfig), &fields)
	for _, field := range fields {
		field = strings.TrimSpace(field)
		if field == "" {
			continue
		}
		if shouldSkipSignField(field, identity.SignTargetType, targetField) {
			continue
		}
		if value := getSignFieldValue(field, headers, paramValues); value != "" {
			result[field] = value
		}
	}

	if len(result) == 0 && identity.SignParams != "" {
		paramNames := strings.Split(identity.SignParams, ",")
		for _, name := range paramNames {
			name = strings.TrimSpace(name)
			if name == "" || shouldSkipSignField(name, identity.SignTargetType, targetField) {
				continue
			}
			val := findParamValue(paramValues, name)
			if val != "" {
				result[name] = val
			} else if v, ok := headers[name]; ok {
				result[name] = v
			}
		}
	}

	return result
}

func flattenSignInputs(headers map[string]string, paramValues map[string]map[string]interface{}, targetType, targetField string) map[string]string {
	result := make(map[string]string)
	for k, v := range headers {
		if shouldSkipSignField("header."+k, targetType, targetField) || shouldSkipSignField(k, targetType, targetField) {
			continue
		}
		result[k] = v
	}
	for category, params := range paramValues {
		flattenSignMap(result, category, params, targetType, targetField)
	}
	return result
}

func flattenSignMap(result map[string]string, category string, value interface{}, targetType, targetField string) {
	switch v := value.(type) {
	case map[string]interface{}:
		for key, item := range v {
			next := key
			if category == "body" {
				next = key
			}
			if shouldSkipSignField(next, targetType, targetField) || shouldSkipSignField(category+"."+next, targetType, targetField) {
				continue
			}
			flattenSignMap(result, category, item, targetType, targetField)
		}
	case []interface{}:
		for _, item := range v {
			flattenSignMap(result, category, item, targetType, targetField)
		}
	default:
		// no-op for primitive root values
	}
	if primitive, ok := value.([]interface{}); ok && len(primitive) == 0 {
		return
	}
	if primitiveMap, ok := value.(map[string]interface{}); ok {
		for key, item := range primitiveMap {
			switch item.(type) {
			case map[string]interface{}, []interface{}:
				continue
			default:
				if shouldSkipSignField(key, targetType, targetField) || shouldSkipSignField(category+"."+key, targetType, targetField) {
					continue
				}
				result[key] = fmt.Sprintf("%v", item)
			}
		}
	}
}

func shouldSkipSignField(field, targetType, targetField string) bool {
	field = strings.TrimSpace(field)
	targetField = strings.TrimSpace(targetField)
	if field == "" || targetField == "" {
		return false
	}
	if field == targetField {
		return true
	}
	if targetType == "" {
		targetType = "header"
	}
	return field == targetType+"."+targetField
}

func getSignFieldValue(field string, headers map[string]string, paramValues map[string]map[string]interface{}) string {
	if strings.HasPrefix(field, "header.") {
		return headers[strings.TrimPrefix(field, "header.")]
	}
	parts := strings.SplitN(field, ".", 2)
	if len(parts) != 2 {
		return ""
	}
	params, ok := paramValues[parts[0]]
	if !ok {
		return ""
	}
	return findNestedValueByPath(params, parts[1])
}

func findNestedValueByPath(value interface{}, path string) string {
	current := value
	for _, part := range strings.Split(path, ".") {
		obj, ok := current.(map[string]interface{})
		if !ok {
			return ""
		}
		current, ok = obj[part]
		if !ok {
			return ""
		}
	}
	return fmt.Sprintf("%v", current)
}

func applySignatureTarget(identity *model.ApiIdentity, headers map[string]string, paramValues map[string]map[string]interface{}, signValue string) {
	targetType := identity.SignTargetType
	if targetType == "" {
		targetType = "header"
	}
	targetField := getIdentitySignTargetField(*identity)

	switch targetType {
	case "query", "path", "cookie":
		if paramValues[targetType] == nil {
			paramValues[targetType] = make(map[string]interface{})
		}
		paramValues[targetType][targetField] = signValue
	case "body":
		if paramValues["body"] == nil {
			paramValues["body"] = make(map[string]interface{})
		}
		setNestedValue(paramValues["body"], targetField, signValue)
	default:
		headers[targetField] = signValue
	}
}

func getIdentitySignTargetField(identity model.ApiIdentity) string {
	if identity.SignTargetField != "" {
		return identity.SignTargetField
	}
	if identity.SignHeaderName != "" {
		return identity.SignHeaderName
	}
	return "X-Sign"
}

func setNestedValue(target map[string]interface{}, path string, value interface{}) {
	if path == "" {
		return
	}
	current := target
	parts := strings.Split(path, ".")
	for idx, part := range parts {
		if idx == len(parts)-1 {
			current[part] = value
			return
		}
		next, ok := current[part].(map[string]interface{})
		if !ok {
			next = make(map[string]interface{})
			current[part] = next
		}
		current = next
	}
}

func stripLeadingScriptComments(code string) string {
	lines := strings.Split(code, "\n")
	start := 0
	for start < len(lines) {
		line := strings.TrimSpace(lines[start])
		if line == "" || strings.HasPrefix(line, "//") {
			start++
			continue
		}
		break
	}
	return strings.Join(lines[start:], "\n")
}

func buildPluginImports(defaultImports []string, userImports string) string {
	seen := make(map[string]struct{})
	lines := make([]string, 0, len(defaultImports)+4)

	appendImport := func(value string) {
		value = strings.TrimSpace(value)
		if value == "" {
			return
		}
		if _, ok := seen[value]; ok {
			return
		}
		seen[value] = struct{}{}
		lines = append(lines, "\t"+value)
	}

	for _, item := range defaultImports {
		appendImport(item)
	}
	for _, line := range strings.Split(userImports, "\n") {
		appendImport(line)
	}

	return strings.Join(lines, "\n")
}

func ensureCompiledScriptRunner(script *model.SignAlgorithm) error {
	if script.PluginPath != "" {
		if _, err := os.Stat(script.PluginPath); err == nil {
			return nil
		} else if !os.IsNotExist(err) {
			return fmt.Errorf("????????????: %w", err)
		}
	}

	result, err := CompileCalculationScript(script)
	if err != nil {
		return err
	}
	script.PluginPath = result.PluginPath
	script.Status = "compiled"
	script.CompileErr = ""
	if err := store.DB.Save(script).Error; err != nil {
		return fmt.Errorf("??????????????: %w", err)
	}
	log.Printf("[SignEngine] runner missing, recompiled script | scriptID=%d | path=%s", script.ID, script.PluginPath)
	return nil
}

func runCompiledScriptWithLogs(binaryPath, input string) (string, string, error) {
	cmd := exec.Command(binaryPath)
	cmd.Stdin = strings.NewReader(input)
	var stdout bytes.Buffer
	var stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		combined := strings.TrimSpace(stdout.String() + "\n" + stderr.String())
		return strings.TrimSpace(stdout.String()), strings.TrimSpace(stderr.String()), fmt.Errorf("??????: %s\n%s", err.Error(), combined)
	}
	return strings.TrimSpace(stdout.String()), strings.TrimSpace(stderr.String()), nil
}

func GetBuiltInAlgosInfo() []map[string]string {
	list := make([]map[string]string, 0, len(builtInAlgos))
	for name := range builtInAlgos {
		list = append(list, map[string]string{
			"id":   "0",
			"name": name,
			"type": "builtin",
		})
	}
	return list
}

func min(a, b int) int {
	if a < b {
		return a
	}
	return b
}
