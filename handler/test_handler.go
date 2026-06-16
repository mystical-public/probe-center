package handler

import (
	"log"
	"net/http"
	"probe-center/model"
	"probe-center/observability"
	"probe-center/service"
	"strconv"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type TestHandler struct {
	db            *gorm.DB
	executor      *service.TestExecutor
	chainExecutor *service.ChainExecutor
	loadTester    *service.LoadTester
}

func NewTestHandler(db *gorm.DB) *TestHandler {
	return &TestHandler{
		db:            db,
		executor:      service.NewTestExecutor(),
		chainExecutor: service.NewChainExecutor(db),
		loadTester:    service.NewLoadTester(db),
	}
}

// ========== 娴嬭瘯鐢ㄤ緥绠＄悊 ==========

// CreateTestCase 鍒涘缓娴嬭瘯鐢ㄤ緥
func (h *TestHandler) CreateTestCase(c *gin.Context) {
	var req model.TestCase
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	if err := h.db.Create(&req).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, req)
}

// GetTestCases 鑾峰彇娴嬭瘯鐢ㄤ緥鍒楄〃
func (h *TestHandler) GetTestCases(c *gin.Context) {
	apiID := c.Query("apiId")
	serviceID := c.Query("serviceId")

	var testCases []model.TestCase
	query := h.db.Model(&model.TestCase{})

	if apiID != "" {
		query = query.Where("api_id = ?", apiID)
	}
	if serviceID != "" {
		query = query.Where("service_id = ?", serviceID)
	}

	query.Order("created desc").Find(&testCases)
	c.JSON(http.StatusOK, testCases)
}

// GetTestCase 鑾峰彇鍗曚釜娴嬭瘯鐢ㄤ緥
func (h *TestHandler) GetTestCase(c *gin.Context) {
	id := c.Param("id")
	var testCase model.TestCase

	if err := h.db.First(&testCase, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "test case not found"})
		return
	}

	c.JSON(http.StatusOK, testCase)
}

// UpdateTestCase 鏇存柊娴嬭瘯鐢ㄤ緥
func (h *TestHandler) UpdateTestCase(c *gin.Context) {
	id := c.Param("id")
	var testCase model.TestCase

	if err := h.db.First(&testCase, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "test case not found"})
		return
	}

	if err := c.ShouldBindJSON(&testCase); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	h.db.Save(&testCase)
	c.JSON(http.StatusOK, testCase)
}

// DeleteTestCase 鍒犻櫎娴嬭瘯鐢ㄤ緥
func (h *TestHandler) DeleteTestCase(c *gin.Context) {
	id := c.Param("id")
	h.db.Delete(&model.TestCase{}, id)
	c.JSON(http.StatusOK, gin.H{"message": "鍒犻櫎鎴愬姛"})
}

// ExecuteTestCase 鎵ц娴嬭瘯鐢ㄤ緥
func (h *TestHandler) ExecuteTestCase(c *gin.Context) {
	id := c.Param("id")
	idInt, _ := strconv.Atoi(id)

	var testCase model.TestCase
	if err := h.db.First(&testCase, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "test case not found"})
		return
	}

	var apiRecord model.ApiRecord
	var svc model.Service
	h.db.First(&apiRecord, testCase.ApiID)
	h.db.First(&svc, testCase.ServiceID)

	var testUser *model.TestUser
	if testCase.TestUserID > 0 {
		var tu model.TestUser
		if err := h.db.First(&tu, testCase.TestUserID).Error; err == nil {
			testUser = &tu
		}
	}

	execution, _, err := h.executor.ExecuteTestCase(&testCase, &apiRecord, &svc, "", nil, testUser)
	execution.TestCaseID = uint(idInt)

	// 淇濆瓨鎵ц璁板綍
	if errCreate := h.db.Create(execution).Error; errCreate != nil {
		log.Printf("[TestHandler] save test execution failed | testCaseId=%d err=%v", idInt, errCreate)
		observability.NotifyError("test_execution_save_failed", errCreate, map[string]interface{}{
			"testCaseId": idInt,
		})
	}

	if err != nil {
		c.JSON(http.StatusOK, gin.H{
			"execution": execution,
			"error":     err.Error(),
		})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"execution": execution,
	})
}

// GetTestExecutions 鑾峰彇娴嬭瘯鎵ц璁板綍锛堟敮鎸佸垎椤碉級
func (h *TestHandler) GetTestExecutions(c *gin.Context) {
	testCaseID := c.Query("testCaseId")
	testChainID := c.Query("testChainId")

	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("pageSize", "20"))
	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 100 {
		pageSize = 20
	}

	var executions []model.TestExecution
	query := h.db.Model(&model.TestExecution{})

	if testCaseID != "" {
		query = query.Where("test_case_id = ?", testCaseID)
	}
	if testChainID != "" {
		query = query.Where("test_chain_id = ?", testChainID)
	}

	var total int64
	query.Count(&total)

	offset := (page - 1) * pageSize
	query.Order("created desc").Limit(pageSize).Offset(offset).Find(&executions)

	c.JSON(http.StatusOK, gin.H{
		"list":      executions,
		"total":     total,
		"page":      page,
		"pageSize":  pageSize,
		"totalPage": (total + int64(pageSize) - 1) / int64(pageSize),
	})
}

// ========== 娴嬭瘯閾剧鐞?==========

// CreateTestChain 鍒涘缓娴嬭瘯閾?
func (h *TestHandler) CreateTestChain(c *gin.Context) {
	var req model.TestChain
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	if err := h.db.Create(&req).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, req)
}

// GetTestChains 鑾峰彇娴嬭瘯閾惧垪琛?
func (h *TestHandler) GetTestChains(c *gin.Context) {
	serviceID := c.Query("serviceId")

	var chains []model.TestChain
	query := h.db.Model(&model.TestChain{})

	if serviceID != "" {
		query = query.Where("service_id = ?", serviceID)
	}

	query.Order("created desc").Find(&chains)
	c.JSON(http.StatusOK, chains)
}

// AddChainStep 娣诲姞娴嬭瘯閾炬楠?
func (h *TestHandler) AddChainStep(c *gin.Context) {
	var req model.TestChainStep
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	if err := h.db.Create(&req).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, req)
}

// GetChainSteps 鑾峰彇娴嬭瘯閾炬楠?
func (h *TestHandler) GetChainSteps(c *gin.Context) {
	chainID := c.Param("chainId")

	var steps []model.TestChainStep
	h.db.Where("chain_id = ?", chainID).Order("step_order").Find(&steps)

	c.JSON(http.StatusOK, steps)
}

// ExecuteTestChain 鎵ц娴嬭瘯閾?
func (h *TestHandler) ExecuteTestChain(c *gin.Context) {
	chainID := c.Param("chainId")
	id, _ := strconv.Atoi(chainID)

	// 寮傛鎵ц
	go func() {
		if err := h.chainExecutor.ExecuteChain(uint(id)); err != nil {
			log.Printf("[TestHandler] 娴嬭瘯閾炬墽琛屽け璐?| chainID=%d | error: %v", id, err)
		}
	}()

	c.JSON(http.StatusOK, gin.H{"message": "test chain started"})
}

// ========== 鍘嬫祴绠＄悊 ==========

// CreateLoadTest 鍒涘缓鍘嬫祴浠诲姟
func (h *TestHandler) CreateLoadTest(c *gin.Context) {
	var req model.LoadTest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	req.Status = "pending"
	if err := h.db.Create(&req).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, req)
}

// GetLoadTests 鑾峰彇鍘嬫祴浠诲姟鍒楄〃
func (h *TestHandler) GetLoadTests(c *gin.Context) {
	serviceID := c.Query("serviceId")

	var loadTests []model.LoadTest
	query := h.db.Model(&model.LoadTest{})

	if serviceID != "" {
		query = query.Where("service_id = ?", serviceID)
	}

	query.Order("created desc").Find(&loadTests)
	c.JSON(http.StatusOK, loadTests)
}

// StartLoadTest 鍚姩鍘嬫祴
func (h *TestHandler) StartLoadTest(c *gin.Context) {
	id := c.Param("id")
	idInt, _ := strconv.Atoi(id)

	// 寮傛鎵ц鍘嬫祴
	go func() {
		if err := h.loadTester.ExecuteLoadTest(uint(idInt)); err != nil {
			log.Printf("[TestHandler] 鍘嬫祴鎵ц澶辫触 | loadTestID=%d | error: %v", idInt, err)
			h.db.Model(&model.LoadTest{}).Where("id = ?", idInt).Updates(map[string]interface{}{"status": "failed"})
		}
	}()

	c.JSON(http.StatusOK, gin.H{"message": "load test started"})
}

// GetLoadTestResult 鑾峰彇鍘嬫祴缁撴灉
func (h *TestHandler) GetLoadTestResult(c *gin.Context) {
	loadTestID := c.Param("id")

	var result model.LoadTestResult
	if err := h.db.Where("load_test_id = ?", loadTestID).First(&result).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "load test result not found"})
		return
	}

	c.JSON(http.StatusOK, result)
}

// ExecuteQuickTest 鎵ц蹇€熸祴璇曪紙涓嶄繚瀛樻祴璇曠敤渚嬶級
func (h *TestHandler) ExecuteQuickTest(c *gin.Context) {
	var req struct {
		ApiID       uint   `json:"apiId"`
		ServiceID   uint   `json:"serviceId"`
		HttpMethod  string `json:"httpMethod"`
		TestUserID  uint   `json:"testUserId"`
		Environment string `json:"environment"`
		ParamValues string `json:"paramValues"`
		Assertions  string `json:"assertions"`
	}

	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	var apiRecord model.ApiRecord
	var svc model.Service
	h.db.First(&apiRecord, req.ApiID)
	h.db.First(&svc, req.ServiceID)
	if err := applyAPIHTTPMethodOverride(&apiRecord, req.HttpMethod); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	var testUser *model.TestUser
	if req.TestUserID > 0 {
		var tu model.TestUser
		if err := h.db.First(&tu, req.TestUserID).Error; err == nil {
			testUser = &tu
		}
	}

	quickExecutor := service.NewQuickTestExecutor()
	execution, err := quickExecutor.ExecuteQuickTest(&apiRecord, &svc, req.Environment, req.ParamValues, req.Assertions, testUser)

	// 淇濆瓨鎵ц璁板綍
	if errCreate := h.db.Create(execution).Error; errCreate != nil {
		log.Printf("[TestHandler] save quick test execution failed | apiId=%d serviceId=%d err=%v", req.ApiID, req.ServiceID, errCreate)
		observability.NotifyError("quick_test_execution_save_failed", errCreate, map[string]interface{}{
			"apiId":     req.ApiID,
			"serviceId": req.ServiceID,
		})
	}

	if err != nil {
		c.JSON(http.StatusOK, gin.H{
			"execution": execution,
			"error":     err.Error(),
		})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"execution": execution,
	})
}

// PrepareQuickTest 由后端完成参数脚本、测试用户、签名等计算，返回给浏览器实际发送
func (h *TestHandler) PrepareQuickTest(c *gin.Context) {
	var req struct {
		ApiID       uint   `json:"apiId"`
		ServiceID   uint   `json:"serviceId"`
		HttpMethod  string `json:"httpMethod"`
		TestUserID  uint   `json:"testUserId"`
		Environment string `json:"environment"`
		ParamValues string `json:"paramValues"`
	}

	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	var apiRecord model.ApiRecord
	var svc model.Service
	h.db.First(&apiRecord, req.ApiID)
	h.db.First(&svc, req.ServiceID)
	if err := applyAPIHTTPMethodOverride(&apiRecord, req.HttpMethod); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	var testUser *model.TestUser
	if req.TestUserID > 0 {
		var tu model.TestUser
		if err := h.db.First(&tu, req.TestUserID).Error; err == nil {
			testUser = &tu
		}
	}

	quickExecutor := service.NewQuickTestExecutor()
	prepared, err := quickExecutor.PrepareQuickTest(&apiRecord, &svc, req.Environment, req.ParamValues, testUser)
	if err != nil {
		var execution *model.TestExecution
		if prepared != nil && prepared.Execution != nil {
			execution = prepared.Execution
			if errCreate := h.db.Create(prepared.Execution).Error; errCreate != nil {
				log.Printf("[TestHandler] save browser quick test prepare failed execution failed | err=%v", errCreate)
			}
		}
		c.JSON(http.StatusOK, gin.H{
			"execution": execution,
			"error":     err.Error(),
		})
		return
	}

	c.JSON(http.StatusOK, prepared)
}

// CompleteQuickTest 接收浏览器发送请求后的响应，回到后端保存记录并执行断言
func (h *TestHandler) CompleteQuickTest(c *gin.Context) {
	var req struct {
		Execution    model.TestExecution `json:"execution"`
		Assertions   string              `json:"assertions"`
		StatusCode   int                 `json:"statusCode"`
		ResponseData string              `json:"responseData"`
		Duration     int64               `json:"duration"`
		Error        string              `json:"error"`
	}

	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	quickExecutor := service.NewQuickTestExecutor()
	execution, err := quickExecutor.CompleteQuickTest(&req.Execution, req.Assertions, req.StatusCode, req.ResponseData, req.Duration, req.Error)

	if errCreate := h.db.Create(execution).Error; errCreate != nil {
		log.Printf("[TestHandler] save browser quick test execution failed | err=%v", errCreate)
		observability.NotifyError("browser_quick_test_execution_save_failed", errCreate, map[string]interface{}{})
	}

	if err != nil {
		c.JSON(http.StatusOK, gin.H{
			"execution": execution,
			"error":     err.Error(),
		})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"execution": execution,
	})
}
