package service

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"probe-center/model"
	"strings"
	"time"
)

// QuickTestExecutor 快速测试执行器（从参数值直接构建请求）
type QuickTestExecutor struct {
	client *http.Client
}

type PreparedHTTPRequest struct {
	URL     string            `json:"url"`
	Method  string            `json:"method"`
	Headers map[string]string `json:"headers"`
	Body    string            `json:"body"`
}

type PreparedQuickTest struct {
	Execution *model.TestExecution `json:"execution"`
	Request   PreparedHTTPRequest  `json:"request"`
}

func NewQuickTestExecutor() *QuickTestExecutor {
	return &QuickTestExecutor{
		client: &http.Client{
			Timeout: 30 * time.Second,
		},
	}
}

// ExecuteQuickTest 执行快速测试
func (e *QuickTestExecutor) ExecuteQuickTest(api *model.ApiRecord, service *model.Service, environment string, paramValuesJSON string, assertionsJSON string, testUser *model.TestUser) (*model.TestExecution, error) {
	execution := &model.TestExecution{
		Status: "running",
	}

	testUserID := uint(0)
	if testUser != nil {
		testUserID = testUser.ID
	}
	log.Printf("========== [快速测试开始] API=%s %s | ServiceID=%d | TestUserID=%d ==========",
		api.HttpMethod, api.URL, service.ID, testUserID)

	// 解析参数值
	var paramValues map[string]map[string]interface{}
	if err := json.Unmarshal([]byte(paramValuesJSON), &paramValues); err != nil {
		execution.Status = "failed"
		execution.ErrorMsg = "参数格式错误: " + err.Error()
		log.Printf("[快速测试失败] 错误: 参数格式错误 %v", err)
		return execution, err
	}
	for _, params := range paramValues {
		if params == nil {
			continue
		}
		if err := ResolveScriptParamValues(params, map[string]interface{}{
			"source":     "quickTest.paramValues",
			"apiId":      api.ID,
			"apiUrl":     api.URL,
			"httpMethod": api.HttpMethod,
		}); err != nil {
			execution.Status = "failed"
			execution.ErrorMsg = "请求参数脚本计算失败: " + err.Error()
			return execution, err
		}
	}
	paramValues = sanitizeParamValues(paramValues)

	// 获取 headers
	headers := make(map[string]string)
	if headerMap, ok := paramValues["header"]; ok {
		for k, v := range headerMap {
			headers[k] = fmt.Sprintf("%v", v)
		}
	}

	// 合并测试用户参数（始终包含测试用户配置的参数）
	if testUser != nil {
		if testUser.Headers != "" {
			var userHeaders map[string]interface{}
			if err := json.Unmarshal([]byte(testUser.Headers), &userHeaders); err == nil {
				if err := ResolveScriptParamValues(userHeaders, map[string]interface{}{
					"source":       "testUser.headers",
					"testUserId":   testUser.ID,
					"testUserName": testUser.Name,
				}); err != nil {
					return execution, fmt.Errorf("测试用户 Header 脚本计算失败: %w", err)
				}
				for k, v := range userHeaders {
					headers[k] = fmt.Sprintf("%v", v)
				}
			}
		}
		if testUser.Params != "" {
			var userParams map[string]interface{}
			if err := json.Unmarshal([]byte(testUser.Params), &userParams); err == nil {
				if err := ResolveScriptParamValues(userParams, map[string]interface{}{
					"source":       "testUser.params",
					"testUserId":   testUser.ID,
					"testUserName": testUser.Name,
				}); err != nil {
					return execution, fmt.Errorf("测试用户参数脚本计算失败: %w", err)
				}
				if paramValues["query"] == nil {
					paramValues["query"] = make(map[string]interface{})
				}
				for k, v := range userParams {
					paramValues["query"][k] = v
				}
			}
		}
	}

	// 构建请求体
	var bodyReader io.Reader
	if err := ApplySignatureToRequest(api, headers, paramValues); err != nil {
		log.Printf("[签名失败] apiID=%d | error: %v", api.ID, err)
		execution.Status = "failed"
		execution.ErrorMsg = "签名计算失败: " + err.Error()
		return execution, err
	}

	baseURL := ResolveServiceBaseURL(service, environment)
	url := e.buildURL(baseURL, api.URL, paramValues["path"])

	queryParams := make(map[string]interface{})
	if queryMap, ok := paramValues["query"]; ok {
		queryParams = queryMap
	}

	if bodyMap, ok := paramValues["body"]; ok {
		bodyJSON, _ := json.Marshal(bodyMap)
		bodyReader = bytes.NewBuffer(bodyJSON)
	}

	// 创建请求（处理多方法如 "POST, GET"，取第一个）
	method := api.HttpMethod
	if idx := strings.Index(method, ","); idx > 0 {
		method = strings.TrimSpace(method[:idx])
	}
	if method == "" || method == "ALL" {
		method = "GET"
	}
	req, err := http.NewRequest(method, url, bodyReader)
	if err != nil {
		execution.Status = "failed"
		execution.ErrorMsg = err.Error()
		return execution, err
	}

	// 设置 headers
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	if bodyReader != nil {
		req.Header.Set("Content-Type", "application/json")
	}

	// 添加 query 参数
	q := req.URL.Query()
	for k, v := range queryParams {
		q.Add(k, fmt.Sprintf("%v", v))
	}
	req.URL.RawQuery = q.Encode()

	// 记录请求数据
	reqData := map[string]interface{}{
		"url":    req.URL.String(),
		"method": req.Method,
	}
	if len(headers) > 0 {
		reqData["headers"] = headers
	}
	if len(queryParams) > 0 {
		reqData["query"] = queryParams
	}
	if bodyMap, ok := paramValues["body"]; ok && len(bodyMap) > 0 {
		reqData["body"] = bodyMap
	}
	reqJSON, _ := json.Marshal(reqData)
	execution.RequestData = string(reqJSON)

	// ========== 发送请求前打印详细日志 ==========
	log.Printf("[请求发送前] URL: %s", req.URL.String())
	log.Printf("[请求发送前] Method: %s", req.Method)
	log.Printf("[请求发送前] Headers: %s", headersJSON(headers))
	log.Printf("[请求发送前] Query Params: %s", mapJSON(queryParams))
	if bodyMap, ok := paramValues["body"]; ok {
		log.Printf("[请求发送前] Request Body: %s", mapJSON(bodyMap))
	}
	if testUser != nil {
		log.Printf("[请求发送前] TestUser: ID=%d | Name=%s", testUser.ID, testUser.Name)
	}
	log.Printf("[请求发送前] ServiceID=%d | ApiID=%d | ApiURL=%s", service.ID, api.ID, api.URL)
	// ============================================

	// 执行请求
	start := time.Now()
	resp, err := e.client.Do(req)
	duration := time.Since(start).Milliseconds()
	execution.Duration = duration

	if err != nil {
		execution.Status = "failed"
		execution.ErrorMsg = err.Error()
		log.Printf("[快速测试失败] 请求错误: %v", err)
		return execution, err
	}
	defer resp.Body.Close()

	// 读取响应
	respBody, _ := io.ReadAll(resp.Body)
	execution.StatusCode = resp.StatusCode
	execution.ResponseData = string(respBody)

	// ========== 响应后打印详细日志 ==========
	log.Printf("[请求响应后] StatusCode: %d | Duration: %dms", resp.StatusCode, duration)
	if len(respBody) > 0 {
		if len(respBody) > 2000 {
			log.Printf("[请求响应后] Response Body (前2000字节): \n%s", string(respBody[:2000]))
		} else {
			log.Printf("[请求响应后] Response Body: \n%s", string(respBody))
		}
	}
	// ==========================================

	// 解析响应为 JSON
	var respJSON map[string]interface{}
	json.Unmarshal(respBody, &respJSON)

	// 执行断言
	if assertionsJSON != "" {
		assertResult := e.executeAssertions(assertionsJSON, resp.StatusCode, respJSON, reqData)
		assertJSON, _ := json.Marshal(assertResult)
		execution.AssertResult = string(assertJSON)

		// 检查是否所有断言都通过
		allPassed := true
		for _, result := range assertResult {
			if !result["passed"].(bool) {
				allPassed = false
				break
			}
		}

		if allPassed {
			execution.Status = "success"
		} else {
			execution.Status = "failed"
			execution.ErrorMsg = "断言失败"
		}
	} else {
		// 没有断言，只要请求成功就算通过
		if resp.StatusCode >= 200 && resp.StatusCode < 300 {
			execution.Status = "success"
		} else {
			execution.Status = "failed"
			execution.ErrorMsg = fmt.Sprintf("HTTP 状态码: %d", resp.StatusCode)
		}
	}

	log.Printf("========== [快速测试结束] API=%s %s | Status=%s | Duration=%dms ==========",
		api.HttpMethod, api.URL, execution.Status, execution.Duration)

	return execution, nil
}

func (e *QuickTestExecutor) PrepareQuickTest(api *model.ApiRecord, service *model.Service, environment string, paramValuesJSON string, testUser *model.TestUser) (*PreparedQuickTest, error) {
	execution := &model.TestExecution{Status: "running"}

	var paramValues map[string]map[string]interface{}
	if err := json.Unmarshal([]byte(paramValuesJSON), &paramValues); err != nil {
		execution.Status = "failed"
		execution.ErrorMsg = "参数格式错误: " + err.Error()
		return &PreparedQuickTest{Execution: execution}, err
	}
	for _, params := range paramValues {
		if params == nil {
			continue
		}
		if err := ResolveScriptParamValues(params, map[string]interface{}{
			"source":     "quickTest.paramValues",
			"apiId":      api.ID,
			"apiUrl":     api.URL,
			"httpMethod": api.HttpMethod,
		}); err != nil {
			execution.Status = "failed"
			execution.ErrorMsg = "请求参数脚本计算失败: " + err.Error()
			return &PreparedQuickTest{Execution: execution}, err
		}
	}
	paramValues = sanitizeParamValues(paramValues)

	headers := make(map[string]string)
	if headerMap, ok := paramValues["header"]; ok {
		for k, v := range headerMap {
			headers[k] = fmt.Sprintf("%v", v)
		}
	}

	if testUser != nil {
		if testUser.Headers != "" {
			var userHeaders map[string]interface{}
			if err := json.Unmarshal([]byte(testUser.Headers), &userHeaders); err == nil {
				if err := ResolveScriptParamValues(userHeaders, map[string]interface{}{
					"source":       "testUser.headers",
					"testUserId":   testUser.ID,
					"testUserName": testUser.Name,
				}); err != nil {
					execution.Status = "failed"
					execution.ErrorMsg = "测试用户 Header 脚本计算失败: " + err.Error()
					return &PreparedQuickTest{Execution: execution}, err
				}
				for k, v := range userHeaders {
					headers[k] = fmt.Sprintf("%v", v)
				}
			}
		}
		if testUser.Params != "" {
			var userParams map[string]interface{}
			if err := json.Unmarshal([]byte(testUser.Params), &userParams); err == nil {
				if err := ResolveScriptParamValues(userParams, map[string]interface{}{
					"source":       "testUser.params",
					"testUserId":   testUser.ID,
					"testUserName": testUser.Name,
				}); err != nil {
					execution.Status = "failed"
					execution.ErrorMsg = "测试用户参数脚本计算失败: " + err.Error()
					return &PreparedQuickTest{Execution: execution}, err
				}
				if paramValues["query"] == nil {
					paramValues["query"] = make(map[string]interface{})
				}
				for k, v := range userParams {
					paramValues["query"][k] = v
				}
			}
		}
	}

	if err := ApplySignatureToRequest(api, headers, paramValues); err != nil {
		execution.Status = "failed"
		execution.ErrorMsg = "签名计算失败: " + err.Error()
		return &PreparedQuickTest{Execution: execution}, err
	}

	baseURL := ResolveServiceBaseURL(service, environment)
	url := e.buildURL(baseURL, api.URL, paramValues["path"])
	queryParams := make(map[string]interface{})
	if queryMap, ok := paramValues["query"]; ok {
		queryParams = queryMap
	}

	method := api.HttpMethod
	if idx := strings.Index(method, ","); idx > 0 {
		method = strings.TrimSpace(method[:idx])
	}
	if method == "" || method == "ALL" {
		method = "GET"
	}

	var bodyText string
	if bodyMap, ok := paramValues["body"]; ok {
		bodyJSON, _ := json.Marshal(bodyMap)
		bodyText = string(bodyJSON)
		headers["Content-Type"] = "application/json"
	}

	req, err := http.NewRequest(method, url, nil)
	if err != nil {
		execution.Status = "failed"
		execution.ErrorMsg = err.Error()
		return &PreparedQuickTest{Execution: execution}, err
	}
	q := req.URL.Query()
	for k, v := range queryParams {
		q.Add(k, fmt.Sprintf("%v", v))
	}
	req.URL.RawQuery = q.Encode()

	reqData := map[string]interface{}{
		"url":    req.URL.String(),
		"method": method,
	}
	if len(headers) > 0 {
		reqData["headers"] = headers
	}
	if len(queryParams) > 0 {
		reqData["query"] = queryParams
	}
	if bodyMap, ok := paramValues["body"]; ok && len(bodyMap) > 0 {
		reqData["body"] = bodyMap
	}
	reqJSON, _ := json.Marshal(reqData)
	execution.RequestData = string(reqJSON)

	return &PreparedQuickTest{
		Execution: execution,
		Request: PreparedHTTPRequest{
			URL:     req.URL.String(),
			Method:  method,
			Headers: headers,
			Body:    bodyText,
		},
	}, nil
}

func (e *QuickTestExecutor) CompleteQuickTest(execution *model.TestExecution, assertionsJSON string, statusCode int, responseBody string, duration int64, requestError string) (*model.TestExecution, error) {
	execution.Duration = duration
	if requestError != "" {
		execution.Status = "failed"
		execution.ErrorMsg = requestError
		return execution, errors.New(requestError)
	}

	execution.StatusCode = statusCode
	execution.ResponseData = responseBody

	var reqData map[string]interface{}
	json.Unmarshal([]byte(execution.RequestData), &reqData)
	var respJSON map[string]interface{}
	json.Unmarshal([]byte(responseBody), &respJSON)

	if assertionsJSON != "" {
		assertResult := e.executeAssertions(assertionsJSON, statusCode, respJSON, reqData)
		assertJSON, _ := json.Marshal(assertResult)
		execution.AssertResult = string(assertJSON)

		allPassed := true
		for _, result := range assertResult {
			if !result["passed"].(bool) {
				allPassed = false
				break
			}
		}
		if allPassed {
			execution.Status = "success"
		} else {
			execution.Status = "failed"
			execution.ErrorMsg = "断言失败"
		}
	} else if statusCode >= 200 && statusCode < 300 {
		execution.Status = "success"
	} else {
		execution.Status = "failed"
		execution.ErrorMsg = fmt.Sprintf("HTTP 状态码: %d", statusCode)
	}

	return execution, nil
}

// buildURL 构建完整 URL
func (e *QuickTestExecutor) buildURL(baseURL, path string, pathParams map[string]interface{}) string {
	url := strings.TrimRight(baseURL, "/") + "/" + strings.TrimLeft(path, "/")

	// 替换路径参数
	if pathParams != nil {
		for k, v := range pathParams {
			placeholder := "{" + k + "}"
			value := fmt.Sprintf("%v", v)
			url = strings.ReplaceAll(url, placeholder, value)
		}
	}

	return url
}

// executeAssertions 执行断言
func (e *QuickTestExecutor) executeAssertions(assertionsJSON string, statusCode int, respData map[string]interface{}, reqData map[string]interface{}) []map[string]interface{} {
	var assertions []map[string]interface{}
	json.Unmarshal([]byte(assertionsJSON), &assertions)

	results := make([]map[string]interface{}, 0)

	for _, assertion := range assertions {
		result := map[string]interface{}{
			"type":   assertion["type"],
			"field":  assertion["field"],
			"expect": assertion["expect"],
			"passed": false,
			"actual": nil,
		}

		assertType := assertion["type"].(string)
		source, _ := assertion["source"].(string)
		if source == "" {
			source = "response"
		}

		switch assertType {
		case "statusCode":
			expect := int(assertion["expect"].(float64))
			result["actual"] = statusCode
			result["passed"] = statusCode == expect

		case "fieldExists":
			field := assertion["field"].(string)
			value := e.getFieldValueFromSource(source, field, respData, reqData)
			result["actual"] = value != nil
			result["passed"] = value != nil

		case "fieldEquals":
			field := assertion["field"].(string)
			expect := assertion["expect"]
			actual := e.getFieldValueFromSource(source, field, respData, reqData)
			result["actual"] = actual
			result["passed"] = fmt.Sprintf("%v", actual) == fmt.Sprintf("%v", expect)

		case "fieldContains":
			field := assertion["field"].(string)
			expect := assertion["expect"].(string)
			actual := e.getFieldValueFromSource(source, field, respData, reqData)
			if actualStr, ok := actual.(string); ok {
				result["actual"] = actualStr
				result["passed"] = strings.Contains(actualStr, expect)
			}

		case "fieldType":
			field := assertion["field"].(string)
			expectType := assertion["expect"].(string)
			actual := e.getFieldValueFromSource(source, field, respData, reqData)
			actualType := e.getValueType(actual)
			result["actual"] = actualType
			result["passed"] = actualType == expectType
		}

		results = append(results, result)
	}

	return results
}

func (e *QuickTestExecutor) getFieldValueFromSource(source string, field string, respData map[string]interface{}, reqData map[string]interface{}) interface{} {
	switch source {
	case "header":
		if headers, ok := reqData["headers"].(map[string]string); ok {
			return headers[field]
		}
		if headers, ok := reqData["headers"].(map[string]interface{}); ok {
			return headers[field]
		}
		return nil
	case "query":
		if query, ok := reqData["query"].(map[string]interface{}); ok {
			return query[field]
		}
		return nil
	case "body":
		if body, ok := reqData["body"].(map[string]interface{}); ok {
			return e.getFieldValue(body, field)
		}
		return nil
	default:
		return e.getFieldValue(respData, field)
	}
}

// getFieldValue 从响应数据中获取字段值（支持嵌套）
func (e *QuickTestExecutor) getFieldValue(data map[string]interface{}, field string) interface{} {
	parts := strings.Split(field, ".")
	var current interface{} = data

	for _, part := range parts {
		if m, ok := current.(map[string]interface{}); ok {
			current = m[part]
		} else {
			return nil
		}
	}

	return current
}

// getValueType 获取值的类型
func (e *QuickTestExecutor) getValueType(value interface{}) string {
	if value == nil {
		return "null"
	}

	switch value.(type) {
	case string:
		return "string"
	case float64, int, int64:
		return "number"
	case bool:
		return "boolean"
	case []interface{}:
		return "array"
	case map[string]interface{}:
		return "object"
	default:
		return "unknown"
	}
}
