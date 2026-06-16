package handler

import (
	"fmt"
	"net/http"

	"probe-center/model"
	"probe-center/service"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type SignHandler struct {
	db *gorm.DB
}

func NewSignHandler(db *gorm.DB) *SignHandler {
	return &SignHandler{db: db}
}

func (h *SignHandler) CreateSignAlgorithm(c *gin.Context) {
	var algo model.SignAlgorithm
	if err := c.ShouldBindJSON(&algo); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if algo.ScriptType == "" {
		algo.ScriptType = "sign"
	}
	algo.Status = "draft"
	if err := h.db.Create(&algo).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, algo)
}

func (h *SignHandler) ListSignAlgorithms(c *gin.Context) {
	var algos []model.SignAlgorithm
	query := h.db.Order("id desc")
	if svcID := c.Query("serviceId"); svcID != "" {
		query = query.Where("service_id IS NULL OR service_id = ?", svcID)
	}
	if scriptType := c.Query("scriptType"); scriptType != "" {
		query = query.Where("script_type = ?", scriptType)
	}
	query.Find(&algos)
	c.JSON(http.StatusOK, algos)
}

func (h *SignHandler) GetSignAlgorithm(c *gin.Context) {
	var algo model.SignAlgorithm
	if err := h.db.First(&algo, c.Param("id")).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "script not found"})
		return
	}
	c.JSON(http.StatusOK, algo)
}

func (h *SignHandler) UpdateSignAlgorithm(c *gin.Context) {
	var algo model.SignAlgorithm
	if err := h.db.First(&algo, c.Param("id")).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "script not found"})
		return
	}

	var input map[string]interface{}
	if err := c.ShouldBindJSON(&input); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	if name, ok := input["name"].(string); ok {
		algo.Name = name
	}
	if desc, ok := input["description"].(string); ok {
		algo.Description = desc
	}
	if scriptType, ok := input["scriptType"].(string); ok && scriptType != "" {
		if algo.ScriptType != scriptType {
			algo.ScriptType = scriptType
			algo.Status = "draft"
		}
	}
	if goCode, ok := input["goCode"].(string); ok {
		if algo.GoCode != goCode {
			algo.GoCode = goCode
			algo.Status = "draft"
		}
	}

	if err := h.db.Save(&algo).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, algo)
}

func (h *SignHandler) DeleteSignAlgorithm(c *gin.Context) {
	if err := h.db.Delete(&model.SignAlgorithm{}, c.Param("id")).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "ok"})
}

func (h *SignHandler) CompileSignAlgorithm(c *gin.Context) {
	var algo model.SignAlgorithm
	if err := h.db.First(&algo, c.Param("id")).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "script not found"})
		return
	}

	result, err := service.CompileCalculationScript(&algo)
	if err != nil {
		algo.Status = "error"
		algo.CompileErr = err.Error()
		_ = h.db.Save(&algo).Error
		c.JSON(http.StatusOK, gin.H{
			"status":     "error",
			"compileErr": err.Error(),
			"script":     algo,
		})
		return
	}

	algo.PluginPath = result.PluginPath
	algo.Status = "compiled"
	algo.CompileErr = ""
	if err := h.db.Save(&algo).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	_ = h.db.First(&algo, algo.ID).Error
	service.ReloadSignPlugin(algo.ID)

	c.JSON(http.StatusOK, gin.H{
		"status":     "compiled",
		"pluginPath": result.PluginPath,
		"output":     result.Output,
		"script":     algo,
	})
}

func (h *SignHandler) RunScript(c *gin.Context) {
	var algo model.SignAlgorithm
	if err := h.db.First(&algo, c.Param("id")).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "script not found"})
		return
	}
	if algo.Status != "compiled" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "script not compiled"})
		return
	}

	var req struct {
		Input map[string]interface{} `json:"input"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	switch algo.ScriptType {
	case "variable":
		result, logs, err := service.ExecuteVariableScriptWithLogs(algo.ID, req.Input)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error(), "logs": logs})
			return
		}
		c.JSON(http.StatusOK, gin.H{"result": result, "logs": logs})
	default:
		params := make(map[string]string)
		for k, v := range req.Input {
			params[k] = stringifyScriptValue(v)
		}
		result, logs, err := service.CalculateSignatureWithLogs(&algo.ID, "", params, "")
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error(), "logs": logs})
			return
		}
		c.JSON(http.StatusOK, gin.H{"result": result, "logs": logs})
	}
}

func (h *SignHandler) GetBuiltInAlgos(c *gin.Context) {
	c.JSON(http.StatusOK, service.GetBuiltInAlgosInfo())
}

func (h *SignHandler) UpdateApiSignConfig(c *gin.Context) {
	apiID := c.Param("apiId")
	var apiRecord model.ApiRecord
	if err := h.db.First(&apiRecord, apiID).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "api not found"})
		return
	}

	var identity model.ApiIdentity
	if err := h.db.First(&identity, apiRecord.ApiIdentityID).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "api identity not found"})
		return
	}

	var input struct {
		Alias           string `json:"alias"`
		Description     string `json:"description"`
		SignEnabled     bool   `json:"signEnabled"`
		SignScriptID    *uint  `json:"signScriptId"`
		SignFieldMode   string `json:"signFieldMode"`
		SignFieldConfig string `json:"signFieldConfig"`
		SignTargetType  string `json:"signTargetType"`
		SignTargetField string `json:"signTargetField"`
	}
	if err := c.ShouldBindJSON(&input); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	identity.Alias = input.Alias
	identity.Description = input.Description
	identity.SignEnabled = input.SignEnabled
	identity.SignScriptID = input.SignScriptID
	identity.SignFieldMode = input.SignFieldMode
	identity.SignFieldConfig = input.SignFieldConfig
	identity.SignTargetType = input.SignTargetType
	identity.SignTargetField = input.SignTargetField

	if err := h.db.Save(&identity).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, identity)
}

func stringifyScriptValue(v interface{}) string {
	return fmt.Sprintf("%v", v)
}
