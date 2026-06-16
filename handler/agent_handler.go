package handler

import (
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"

	"probe-center/model"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type AgentHandler struct {
	db *gorm.DB
}

func NewAgentHandler(db *gorm.DB) *AgentHandler {
	return &AgentHandler{db: db}
}

type agentRegisterReq struct {
	ServiceName string `json:"serviceName"`
	InstanceID  string `json:"instanceId"`
	Environment string `json:"environment"`
	HostName    string `json:"hostName"`
	Port        string `json:"port"`
	StartedAt   int64  `json:"startedAt"`
}

type agentTraceEventReq struct {
	TraceID     string                   `json:"traceId"`
	RuleID      string                   `json:"ruleId"`
	ServiceName string                   `json:"serviceName"`
	InstanceID  string                   `json:"instanceId"`
	Environment string                   `json:"environment"`
	UserID      string                   `json:"userId"`
	DeviceID    string                   `json:"deviceId"`
	StartedAt   int64                    `json:"startedAt"`
	DurationMs  int64                    `json:"durationMs"`
	HTTP        agentHTTPExchangeReq     `json:"http"`
	Spans       []map[string]interface{} `json:"spans"`
}

type agentHTTPExchangeReq struct {
	Method          string              `json:"method"`
	Path            string              `json:"path"`
	Query           string              `json:"query"`
	Status          int                 `json:"status"`
	RequestHeaders  map[string]string   `json:"requestHeaders"`
	Parameters      map[string][]string `json:"parameters"`
	RequestBody     string              `json:"requestBody"`
	ResponseHeaders map[string]string   `json:"responseHeaders"`
	ResponseBody    string              `json:"responseBody"`
}

type agentTraceRuleReq struct {
	RuleID        string `json:"ruleId"`
	ServiceName   string `json:"serviceName"`
	InstanceID    string `json:"instanceId"`
	UserID        string `json:"userId"`
	DeviceID      string `json:"deviceId"`
	MatchLocation string `json:"matchLocation"`
	MatchName     string `json:"matchName"`
	MatchValue    string `json:"matchValue"`
	PathPattern   string `json:"pathPattern"`
	Enabled       bool   `json:"enabled"`
	ExpiresAt     int64  `json:"expiresAt"`
	TTLMinutes    int64  `json:"ttlMinutes"`
	Description   string `json:"description"`
}

func (h *AgentHandler) Register(c *gin.Context) {
	var req agentRegisterReq
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	req.ServiceName = strings.TrimSpace(req.ServiceName)
	req.InstanceID = strings.TrimSpace(req.InstanceID)
	if req.ServiceName == "" || req.InstanceID == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "serviceName and instanceId required"})
		return
	}

	var instance model.AgentInstance
	now := time.Now()
	err := h.db.Where("service_name = ? AND instance_id = ?", req.ServiceName, req.InstanceID).First(&instance).Error
	if err != nil && err != gorm.ErrRecordNotFound {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	instance.ServiceName = req.ServiceName
	instance.InstanceID = req.InstanceID
	instance.Environment = strings.TrimSpace(req.Environment)
	instance.HostName = strings.TrimSpace(req.HostName)
	instance.Port = strings.TrimSpace(req.Port)
	instance.StartedAt = req.StartedAt
	instance.LastSeenAt = now
	if instance.ID == 0 {
		if err := h.db.Create(&instance).Error; err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
			return
		}
	} else if err := h.db.Save(&instance).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"msg": "ok", "instance": instance})
}

func (h *AgentHandler) GetCommands(c *gin.Context) {
	serviceName := strings.TrimSpace(c.Query("serviceName"))
	instanceID := strings.TrimSpace(c.Query("instanceId"))
	h.touchInstance(serviceName, instanceID)
	now := time.Now().UnixMilli()

	var rules []model.AgentTraceRule
	if serviceName == "" {
		c.JSON(http.StatusOK, gin.H{"rules": []gin.H{}})
		return
	}
	if err := h.db.Where("service_name = ?", serviceName).Order("id desc").Find(&rules).Error; err != nil {
		log.Printf("[agent] get commands failed serviceName=%s instanceId=%s err=%v", serviceName, instanceID, err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	items := make([]gin.H, 0, len(rules))
	for _, rule := range rules {
		if !rule.Enabled {
			continue
		}
		if rule.ExpiresAt > 0 && rule.ExpiresAt < now {
			continue
		}
		ruleInstanceID := strings.TrimSpace(rule.InstanceID)
		if instanceID != "" && ruleInstanceID != "" && ruleInstanceID != instanceID {
			continue
		}
		items = append(items, gin.H{
			"ruleId":        rule.RuleID,
			"enabled":       rule.Enabled,
			"userId":        rule.UserID,
			"deviceId":      rule.DeviceID,
			"matchLocation": rule.MatchLocation,
			"matchName":     rule.MatchName,
			"matchValue":    rule.MatchValue,
			"pathPattern":   rule.PathPattern,
			"expiresAt":     rule.ExpiresAt,
		})
	}
	log.Printf("[agent] commands serviceName=%s instanceId=%s totalRules=%d returnedRules=%d", serviceName, instanceID, len(rules), len(items))
	c.JSON(http.StatusOK, gin.H{"rules": items})
}

func (h *AgentHandler) ReceiveEvent(c *gin.Context) {
	var req agentTraceEventReq
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	h.touchInstance(strings.TrimSpace(req.ServiceName), strings.TrimSpace(req.InstanceID))
	event := model.AgentTraceEvent{
		TraceID:         req.TraceID,
		RuleID:          req.RuleID,
		ServiceName:     req.ServiceName,
		InstanceID:      req.InstanceID,
		Environment:     req.Environment,
		UserID:          req.UserID,
		DeviceID:        req.DeviceID,
		StartedAt:       req.StartedAt,
		DurationMs:      req.DurationMs,
		Method:          req.HTTP.Method,
		Path:            req.HTTP.Path,
		Query:           req.HTTP.Query,
		Status:          req.HTTP.Status,
		RequestBody:     req.HTTP.RequestBody,
		ResponseBody:    req.HTTP.ResponseBody,
		RequestHeaders:  mustJSON(req.HTTP.RequestHeaders),
		Parameters:      mustJSON(req.HTTP.Parameters),
		ResponseHeaders: mustJSON(req.HTTP.ResponseHeaders),
		Spans:           mustJSON(req.Spans),
	}
	if err := h.db.Create(&event).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"msg": "ok"})
}

func (h *AgentHandler) touchInstance(serviceName string, instanceID string) {
	serviceName = strings.TrimSpace(serviceName)
	instanceID = strings.TrimSpace(instanceID)
	if serviceName == "" || instanceID == "" {
		return
	}
	if err := h.db.Model(&model.AgentInstance{}).
		Where("service_name = ? AND instance_id = ?", serviceName, instanceID).
		Update("last_seen_at", time.Now()).Error; err != nil {
		log.Printf("[agent] touch instance failed serviceName=%s instanceId=%s err=%v", serviceName, instanceID, err)
	}
}

func (h *AgentHandler) DeleteStaleInstances(ttl time.Duration) (int64, error) {
	if ttl <= 0 {
		ttl = 5 * time.Minute
	}
	expireBefore := time.Now().Add(-ttl)
	result := h.db.Where("last_seen_at < ?", expireBefore).Delete(&model.AgentInstance{})
	return result.RowsAffected, result.Error
}

func (h *AgentHandler) StartInstanceCleanup(interval time.Duration, ttl time.Duration) {
	if interval <= 0 {
		interval = time.Minute
	}
	if ttl <= 0 {
		ttl = 5 * time.Minute
	}
	ticker := time.NewTicker(interval)
	go func() {
		for range ticker.C {
			deleted, err := h.DeleteStaleInstances(ttl)
			if err != nil {
				log.Printf("[agent] cleanup stale instances failed ttl=%s err=%v", ttl, err)
				continue
			}
			if deleted > 0 {
				log.Printf("[agent] cleaned stale instances ttl=%s deleted=%d", ttl, deleted)
			}
		}
	}()
}

func (h *AgentHandler) ListInstances(c *gin.Context) {
	var items []model.AgentInstance
	query := h.db.Model(&model.AgentInstance{})
	if serviceName := strings.TrimSpace(c.Query("serviceName")); serviceName != "" {
		query = query.Where("service_name LIKE ?", "%"+serviceName+"%")
	}
	query.Order("last_seen_at desc").Limit(queryLimit(c, 200)).Find(&items)
	c.JSON(http.StatusOK, items)
}

func (h *AgentHandler) DeleteInstance(c *gin.Context) {
	if err := h.db.Delete(&model.AgentInstance{}, c.Param("id")).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"msg": "ok"})
}

func (h *AgentHandler) ClearInstances(c *gin.Context) {
	serviceName := strings.TrimSpace(c.Query("serviceName"))
	query := h.db.Model(&model.AgentInstance{})
	if serviceName != "" {
		query = query.Where("service_name = ?", serviceName)
	} else {
		query = query.Session(&gorm.Session{AllowGlobalUpdate: true})
	}

	result := query.Delete(&model.AgentInstance{})
	if result.Error != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": result.Error.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"msg":         "ok",
		"serviceName": serviceName,
		"deleted":     result.RowsAffected,
	})
}

func (h *AgentHandler) ListRules(c *gin.Context) {
	var items []model.AgentTraceRule
	query := h.db.Model(&model.AgentTraceRule{})
	if serviceName := strings.TrimSpace(c.Query("serviceName")); serviceName != "" {
		query = query.Where("service_name = ?", serviceName)
	}
	query.Order("updated desc, id desc").Find(&items)
	c.JSON(http.StatusOK, items)
}

func (h *AgentHandler) CreateRule(c *gin.Context) {
	var req agentTraceRuleReq
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	req.ServiceName = strings.TrimSpace(req.ServiceName)
	if req.ServiceName == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "serviceName required"})
		return
	}
	if strings.TrimSpace(req.RuleID) == "" {
		req.RuleID = fmt.Sprintf("rule-%d", time.Now().UnixNano())
	}
	req.InstanceID = strings.TrimSpace(req.InstanceID)
	req.UserID = strings.TrimSpace(req.UserID)
	req.DeviceID = strings.TrimSpace(req.DeviceID)
	req.MatchLocation = normalizeMatchLocation(req.MatchLocation, req.MatchName)
	req.MatchName = strings.TrimSpace(req.MatchName)
	req.MatchValue = strings.TrimSpace(req.MatchValue)
	req.PathPattern = strings.TrimSpace(req.PathPattern)
	req.Description = strings.TrimSpace(req.Description)
	if req.PathPattern == "" {
		req.PathPattern = "/**"
	}
	rule := model.AgentTraceRule{
		RuleID:        strings.TrimSpace(req.RuleID),
		ServiceName:   req.ServiceName,
		InstanceID:    strings.TrimSpace(req.InstanceID),
		UserID:        strings.TrimSpace(req.UserID),
		DeviceID:      strings.TrimSpace(req.DeviceID),
		MatchLocation: req.MatchLocation,
		MatchName:     req.MatchName,
		MatchValue:    req.MatchValue,
		PathPattern:   strings.TrimSpace(req.PathPattern),
		Enabled:       true,
		ExpiresAt:     resolveRuleExpiresAt(req.TTLMinutes, req.ExpiresAt),
		Description:   strings.TrimSpace(req.Description),
	}
	if err := h.db.Create(&rule).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, rule)
}

func (h *AgentHandler) UpdateRule(c *gin.Context) {
	var rule model.AgentTraceRule
	if err := h.db.First(&rule, c.Param("id")).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "rule not found"})
		return
	}
	var req agentTraceRuleReq
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	rule.ServiceName = strings.TrimSpace(req.ServiceName)
	rule.InstanceID = strings.TrimSpace(req.InstanceID)
	rule.UserID = strings.TrimSpace(req.UserID)
	rule.DeviceID = strings.TrimSpace(req.DeviceID)
	rule.MatchLocation = normalizeMatchLocation(req.MatchLocation, req.MatchName)
	rule.MatchName = strings.TrimSpace(req.MatchName)
	rule.MatchValue = strings.TrimSpace(req.MatchValue)
	rule.PathPattern = strings.TrimSpace(req.PathPattern)
	rule.Enabled = req.Enabled
	rule.ExpiresAt = resolveRuleExpiresAt(req.TTLMinutes, req.ExpiresAt)
	rule.Description = strings.TrimSpace(req.Description)
	if rule.PathPattern == "" {
		rule.PathPattern = "/**"
	}
	if err := h.db.Save(&rule).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, rule)
}

func resolveRuleExpiresAt(ttlMinutes int64, expiresAt int64) int64 {
	if ttlMinutes > 0 {
		return time.Now().Add(time.Duration(ttlMinutes) * time.Minute).UnixMilli()
	}
	if expiresAt > 0 && expiresAt <= time.Now().UnixMilli() {
		return time.Now().Add(30 * time.Minute).UnixMilli()
	}
	return expiresAt
}

func (h *AgentHandler) ToggleRule(c *gin.Context) {
	var rule model.AgentTraceRule
	if err := h.db.First(&rule, c.Param("id")).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "rule not found"})
		return
	}
	var req struct {
		Enabled bool `json:"enabled"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	rule.Enabled = req.Enabled
	if err := h.db.Save(&rule).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, rule)
}

func (h *AgentHandler) DeleteRule(c *gin.Context) {
	if err := h.db.Delete(&model.AgentTraceRule{}, c.Param("id")).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"msg": "ok"})
}

func (h *AgentHandler) ClearEvents(c *gin.Context) {
	serviceName := strings.TrimSpace(c.Query("serviceName"))
	ruleID := strings.TrimSpace(c.Query("ruleId"))
	traceID := strings.TrimSpace(c.Query("traceId"))

	query := h.db.Model(&model.AgentTraceEvent{})
	hasFilter := false
	if serviceName != "" {
		query = query.Where("service_name = ?", serviceName)
		hasFilter = true
	}
	if ruleID != "" {
		query = query.Where("rule_id = ?", ruleID)
		hasFilter = true
	}
	if traceID != "" {
		query = query.Where("trace_id = ?", traceID)
		hasFilter = true
	}
	if !hasFilter {
		query = query.Session(&gorm.Session{AllowGlobalUpdate: true})
	}

	result := query.Delete(&model.AgentTraceEvent{})
	if result.Error != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": result.Error.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"msg":         "ok",
		"serviceName": serviceName,
		"ruleId":      ruleID,
		"traceId":     traceID,
		"deleted":     result.RowsAffected,
	})
}

func (h *AgentHandler) ListEvents(c *gin.Context) {
	var items []model.AgentTraceEvent
	query := h.db.Model(&model.AgentTraceEvent{})
	if serviceName := strings.TrimSpace(c.Query("serviceName")); serviceName != "" {
		query = query.Where("service_name = ?", serviceName)
	}
	if ruleID := strings.TrimSpace(c.Query("ruleId")); ruleID != "" {
		query = query.Where("rule_id = ?", ruleID)
	}
	if traceID := strings.TrimSpace(c.Query("traceId")); traceID != "" {
		query = query.Where("trace_id = ?", traceID)
	}
	query.Order("created desc").Limit(queryLimit(c, 100)).Find(&items)
	c.JSON(http.StatusOK, items)
}

func (h *AgentHandler) GetEvent(c *gin.Context) {
	var event model.AgentTraceEvent
	if err := h.db.First(&event, c.Param("id")).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "event not found"})
		return
	}
	c.JSON(http.StatusOK, event)
}

func (h *AgentHandler) DeleteEvent(c *gin.Context) {
	result := h.db.Delete(&model.AgentTraceEvent{}, c.Param("id"))
	if result.Error != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": result.Error.Error()})
		return
	}
	if result.RowsAffected == 0 {
		c.JSON(http.StatusNotFound, gin.H{"error": "event not found"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"msg": "ok", "deleted": result.RowsAffected})
}

func mustJSON(value interface{}) string {
	bytes, err := json.Marshal(value)
	if err != nil {
		return "null"
	}
	return string(bytes)
}

func normalizeMatchLocation(location string, matchName string) string {
	location = strings.ToLower(strings.TrimSpace(location))
	if location == "" && strings.TrimSpace(matchName) != "" {
		return "query"
	}
	switch location {
	case "header", "query", "body":
		return location
	default:
		return ""
	}
}

func queryLimit(c *gin.Context, fallback int) int {
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", strconv.Itoa(fallback)))
	if limit <= 0 {
		return fallback
	}
	if limit > 1000 {
		return 1000
	}
	return limit
}
