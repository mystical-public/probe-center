package handler

import (
	"fmt"
	"log"
	"net/http"
	"strconv"
	"strings"

	"probe-center/auth"
	"probe-center/model"
	"probe-center/store"

	"github.com/gin-gonic/gin"
)

func normalizeServiceDocSources(svc *model.Service) {
	svc.Name = strings.TrimSpace(svc.Name)
	svc.BaseURL = strings.TrimSpace(svc.BaseURL)
	svc.SwaggerBaseURL = strings.TrimSpace(svc.SwaggerBaseURL)
}

func validateServiceDocSources(svc model.Service) error {
	if strings.TrimSpace(svc.Name) == "" {
		return fmt.Errorf("服务名称必填")
	}
	if strings.TrimSpace(svc.BaseURL) == "" && strings.TrimSpace(svc.SwaggerBaseURL) == "" {
		return fmt.Errorf("probe-api 和 swagger 文档地址至少填写一个")
	}
	return nil
}

// CreateService 注册服务
func CreateService(c *gin.Context) {
	var svc model.Service
	if err := c.ShouldBindJSON(&svc); err != nil {
		log.Printf("[service] 添加服务参数错误: %v", err)
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	normalizeServiceDocSources(&svc)
	if err := validateServiceDocSources(svc); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	log.Printf("[service] 添加服务 | name: %s | probeUrl: %s | swaggerUrl: %s", svc.Name, svc.BaseURL, svc.SwaggerBaseURL)
	if err := store.DB.Create(&svc).Error; err != nil {
		log.Printf("[service] 添加服务失败: %v", err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	log.Printf("[service] 添加成功 | id: %d", svc.ID)
	c.JSON(http.StatusOK, svc)
}

// ListServices 列出所有服务
func ListServices(c *gin.Context) {
	var list []model.Service
	query := store.DB.Model(&model.Service{})
	if user := auth.CurrentUser(c); user != nil && user.Role != auth.RoleAdmin {
		query = query.Joins("JOIN auth_user_service ON auth_user_service.service_id = svc_service.id").
			Where("auth_user_service.user_id = ?", user.ID)
	}
	query.Order("svc_service.id").Find(&list)
	c.JSON(http.StatusOK, list)
}

// DeleteService 删除服务（级联清理关联数据）
func DeleteService(c *gin.Context) {
	id := serviceIDParam(c)
	idUint, err := strconv.ParseUint(id, 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "无效的ID"})
		return
	}

	log.Printf("[service] 删除服务 | id: %d", idUint)

	tx := store.DB.Begin()

	if err := tx.Where("service_id = ?", idUint).Delete(&model.BaseParam{}).Error; err != nil {
		tx.Rollback()
		c.JSON(http.StatusInternalServerError, gin.H{"error": "删除基础参数失败"})
		return
	}
	if err := tx.Where("service_id = ?", idUint).Delete(&model.TestUser{}).Error; err != nil {
		tx.Rollback()
		c.JSON(http.StatusInternalServerError, gin.H{"error": "删除测试用户失败"})
		return
	}

	if err := tx.Where("service_id = ?", idUint).Delete(&model.DBConnection{}).Error; err != nil {
		tx.Rollback()
		c.JSON(http.StatusInternalServerError, gin.H{"error": "delete db connections failed"})
		return
	}

	var versionIDs []uint
	tx.Model(&model.Version{}).Where("service_id = ?", idUint).Pluck("id", &versionIDs)
	if len(versionIDs) > 0 {
		for _, vid := range versionIDs {
			tx.Where("version_id = ?", vid).Delete(&model.ApiRecord{})
		}
		tx.Where("id IN ?", versionIDs).Delete(&model.Version{})
	}

	tx.Where("service_id = ?", idUint).Delete(&model.ApiIdentity{})
	tx.Where("service_id = ?", idUint).Delete(&model.ServiceGitConfig{})
	tx.Where("service_id = ?", idUint).Delete(&model.UserService{})

	var testCaseIDs []uint
	tx.Model(&model.TestCase{}).Where("service_id = ?", idUint).Pluck("id", &testCaseIDs)
	if len(testCaseIDs) > 0 {
		tx.Where("test_case_id IN ?", testCaseIDs).Delete(&model.TestExecution{})
		tx.Where("id IN ?", testCaseIDs).Delete(&model.TestCase{})
	}

	var chainIDs []uint
	tx.Model(&model.TestChain{}).Where("service_id = ?", idUint).Pluck("id", &chainIDs)
	if len(chainIDs) > 0 {
		tx.Where("chain_id IN ?", chainIDs).Delete(&model.TestChainStep{})
		tx.Where("test_chain_id IN ?", chainIDs).Delete(&model.TestExecution{})
		tx.Where("id IN ?", chainIDs).Delete(&model.TestChain{})
	}

	var loadTestIDs []uint
	tx.Model(&model.LoadTest{}).Where("service_id = ?", idUint).Pluck("id", &loadTestIDs)
	if len(loadTestIDs) > 0 {
		tx.Where("load_test_id IN ?", loadTestIDs).Delete(&model.LoadTestResult{})
		tx.Where("id IN ?", loadTestIDs).Delete(&model.LoadTest{})
	}

	if err := tx.Delete(&model.Service{}, id).Error; err != nil {
		tx.Rollback()
		c.JSON(http.StatusInternalServerError, gin.H{"error": "删除服务失败"})
		return
	}

	tx.Commit()
	log.Printf("[service] 删除完成 | id: %d | 版本:%d 用例:%d 链:%d 压测:%d",
		idUint, len(versionIDs), len(testCaseIDs), len(chainIDs), len(loadTestIDs))
	c.JSON(http.StatusOK, gin.H{"message": "删除成功"})
}

// UpdateService 更新服务（含 testBaseUrl）
func UpdateService(c *gin.Context) {
	id := serviceIDParam(c)
	var svc model.Service
	if err := store.DB.First(&svc, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "服务不存在"})
		return
	}
	if err := c.ShouldBindJSON(&svc); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	normalizeServiceDocSources(&svc)
	if err := validateServiceDocSources(svc); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	store.DB.Save(&svc)
	c.JSON(http.StatusOK, svc)
}

func serviceIDParam(c *gin.Context) string {
	if id := c.Param("serviceId"); id != "" {
		return id
	}
	return c.Param("id")
}

// UpdateApiInfo 更新接口信息（描述和签名配置，操作 ApiIdentity）
func UpdateApiInfo(c *gin.Context) {
	apiID := c.Param("apiId")
	id, err := strconv.ParseUint(apiID, 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "无效的 apiId"})
		return
	}

	var req struct {
		Alias           string `json:"alias"`
		Description     string `json:"description"`
		SignEnabled     bool   `json:"signEnabled"`
		SignAlgorithmID *uint  `json:"signAlgorithmId"`
		SignParams      string `json:"signParams"`
		SignHeaderName  string `json:"signHeaderName"`
		SignSort        bool   `json:"signSort"`
		SignScriptID    *uint  `json:"signScriptId"`
		SignFieldMode   string `json:"signFieldMode"`
		SignFieldConfig string `json:"signFieldConfig"`
		SignTargetType  string `json:"signTargetType"`
		SignTargetField string `json:"signTargetField"`
	}

	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	var apiRecord model.ApiRecord
	if err := store.DB.First(&apiRecord, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "接口不存在"})
		return
	}

	var identity model.ApiIdentity
	if err := store.DB.First(&identity, apiRecord.ApiIdentityID).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "接口身份不存在"})
		return
	}

	identity.Alias = req.Alias
	identity.Description = req.Description
	identity.SignEnabled = req.SignEnabled
	identity.SignAlgorithmID = req.SignAlgorithmID
	identity.SignParams = req.SignParams
	identity.SignHeaderName = req.SignHeaderName
	identity.SignSort = req.SignSort
	identity.SignScriptID = req.SignScriptID
	identity.SignFieldMode = req.SignFieldMode
	identity.SignFieldConfig = req.SignFieldConfig
	identity.SignTargetType = req.SignTargetType
	identity.SignTargetField = req.SignTargetField

	if err := store.DB.Save(&identity).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"id":              apiRecord.ID,
		"apiIdentityId":   identity.ID,
		"alias":           identity.Alias,
		"description":     identity.Description,
		"signEnabled":     identity.SignEnabled,
		"signAlgorithmId": identity.SignAlgorithmID,
		"signParams":      identity.SignParams,
		"signHeaderName":  identity.SignHeaderName,
		"signSort":        identity.SignSort,
		"signScriptId":    identity.SignScriptID,
		"signFieldMode":   identity.SignFieldMode,
		"signFieldConfig": identity.SignFieldConfig,
		"signTargetType":  identity.SignTargetType,
		"signTargetField": identity.SignTargetField,
	})
}

// GetApiIdentity 通过 apiIdentityId 获取接口身份信息
func GetApiIdentity(c *gin.Context) {
	id := c.Param("id")
	idUint, err := strconv.ParseUint(id, 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "无效的 ID"})
		return
	}

	var identity model.ApiIdentity
	if err := store.DB.First(&identity, idUint).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "接口身份不存在"})
		return
	}

	c.JSON(http.StatusOK, identity)
}

// UpdateApiIdentity 直接通过 apiIdentityId 更新接口身份信息
func UpdateApiIdentity(c *gin.Context) {
	id := c.Param("id")
	idUint, err := strconv.ParseUint(id, 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "无效的 ID"})
		return
	}

	var identity model.ApiIdentity
	if err := store.DB.First(&identity, idUint).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "接口身份不存在"})
		return
	}

	var req struct {
		Alias           string `json:"alias"`
		Description     string `json:"description"`
		SignEnabled     bool   `json:"signEnabled"`
		SignAlgorithmID *uint  `json:"signAlgorithmId"`
		SignParams      string `json:"signParams"`
		SignHeaderName  string `json:"signHeaderName"`
		SignSort        bool   `json:"signSort"`
		SignScriptID    *uint  `json:"signScriptId"`
		SignFieldMode   string `json:"signFieldMode"`
		SignFieldConfig string `json:"signFieldConfig"`
		SignTargetType  string `json:"signTargetType"`
		SignTargetField string `json:"signTargetField"`
	}

	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	identity.Alias = req.Alias
	identity.Description = req.Description
	identity.SignEnabled = req.SignEnabled
	identity.SignAlgorithmID = req.SignAlgorithmID
	identity.SignParams = req.SignParams
	identity.SignHeaderName = req.SignHeaderName
	identity.SignSort = req.SignSort
	identity.SignScriptID = req.SignScriptID
	identity.SignFieldMode = req.SignFieldMode
	identity.SignFieldConfig = req.SignFieldConfig
	identity.SignTargetType = req.SignTargetType
	identity.SignTargetField = req.SignTargetField

	if err := store.DB.Save(&identity).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, identity)
}
