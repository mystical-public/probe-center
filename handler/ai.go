package handler

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"

	"probe-center/service"
	"probe-center/store"

	"github.com/gin-gonic/gin"
)

type aiConfigReq struct {
	ID           uint   `json:"id"`
	Name         string `json:"name"`
	Nickname     string `json:"nickname"`
	Remark       string `json:"remark"`
	Provider     string `json:"provider"`
	BaseURL      string `json:"baseUrl"`
	Model        string `json:"model"`
	SystemPrompt string `json:"systemPrompt"`
	APIKey       string `json:"apiKey"`
	ClearAPIKey  bool   `json:"clearApiKey"`
	Enabled      bool   `json:"enabled"`
}

type aiChatReq struct {
	ConversationID string                  `json:"conversationId"`
	Messages       []service.AIChatMessage `json:"messages"`
}

func ListAIConfigs(c *gin.Context) {
	result, err := service.ListAIConfigs(store.DB)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, result)
}

func GetAIConfig(c *gin.Context) {
	result, err := service.GetAIConfig(store.DB)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, result)
}

func SaveAIConfig(c *gin.Context) {
	var req aiConfigReq
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	result, err := service.SaveAIConfig(store.DB, service.AIConfigPayload{
		ID:           req.ID,
		Name:         req.Name,
		Nickname:     req.Nickname,
		Remark:       req.Remark,
		Provider:     req.Provider,
		BaseURL:      req.BaseURL,
		Model:        req.Model,
		SystemPrompt: req.SystemPrompt,
		APIKey:       req.APIKey,
		ClearAPIKey:  req.ClearAPIKey,
		Enabled:      req.Enabled,
	})
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, result)
}

func ToggleAIConfigEnabled(c *gin.Context) {
	var req struct {
		Enabled bool `json:"enabled"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	id, err := parseUintParam(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid AI config id"})
		return
	}
	result, err := service.SetAIConfigEnabled(store.DB, id, req.Enabled)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, result)
}

func parseUintParam(value string) (uint, error) {
	var parsed uint64
	_, err := fmt.Sscanf(value, "%d", &parsed)
	if err != nil {
		return 0, err
	}
	return uint(parsed), nil
}

func ChatWithAI(c *gin.Context) {
	var req aiChatReq
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if len(req.Messages) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "at least one message is required"})
		return
	}

	flusher, ok := c.Writer.(http.Flusher)
	if !ok {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "streaming is not supported"})
		return
	}

	c.Writer.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	c.Writer.Header().Set("Cache-Control", "no-cache, no-transform")
	c.Writer.Header().Set("Connection", "keep-alive")
	c.Writer.Header().Set("X-Accel-Buffering", "no")
	c.Status(http.StatusOK)

	sentAnyChunk := false
	writeEvent := func(event string, payload interface{}) error {
		raw, err := json.Marshal(payload)
		if err != nil {
			return err
		}
		if _, err := fmt.Fprintf(c.Writer, "event: %s\ndata: %s\n\n", event, raw); err != nil {
			return err
		}
		flusher.Flush()
		sentAnyChunk = true
		return nil
	}

	requester := strings.TrimSpace(c.GetHeader("X-User-Name"))
	if requester == "" {
		requester = strings.TrimSpace(c.GetHeader("X-User-ID"))
	}
	if requester == "" {
		requester = c.ClientIP()
	}
	result, err := service.StreamChatWithStoredAIAndRecord(store.DB, service.AIChatRecordContext{
		ConversationID: req.ConversationID,
		Requester:      requester,
		RequestIP:      c.ClientIP(),
	}, req.Messages, func(text string) error {
		return writeEvent("delta", gin.H{"text": text})
	})
	if err != nil {
		if !sentAnyChunk {
			_ = writeEvent("error", gin.H{"error": err.Error()})
			return
		}
		_ = writeEvent("error", gin.H{"error": err.Error()})
		return
	}

	_ = writeEvent("done", gin.H{
		"provider": result.Provider,
		"baseUrl":  result.BaseURL,
		"model":    result.Model,
		"text":     result.Text,
	})
}

func ListAIChatRecords(c *gin.Context) {
	limit := 100
	if raw := strings.TrimSpace(c.Query("limit")); raw != "" {
		_, _ = fmt.Sscanf(raw, "%d", &limit)
	}
	result, err := service.ListAIChatRecords(store.DB, limit, c.Query("conversationId"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, result)
}
