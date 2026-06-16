package service

import (
	"bufio"
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"probe-center/config"
	"probe-center/model"

	"gorm.io/gorm"
)

const (
	defaultAIConfigName   = "default"
	defaultAIProvider     = "openai"
	defaultAIModel        = "gpt-5-codex"
	defaultZhipuModel     = "glm-4.5-air"
	defaultAISystemPrompt = "You are an AI engineering assistant inside Probe Center. Help the user analyze code, explain architecture, and plan safe engineering work. Be concrete, concise, and engineering-focused."
	defaultAIUsageDigest  = "Probe Center usage reference: service is the top-level container. Recommended onboarding flow: create service, add environments, configure probe-api or swagger doc source, import or sync APIs, add test users and base parameters, verify requests in quick test, then save test cases or build test flows. Key modules: service management, API import and sync, API browsing, base parameters, test users, quick test, Go scripts and signatures, test cases, load tests, test flows, AI workspace. For usage questions, answer from workflow perspective first, explain dependencies between modules, and give concrete operating steps."
	openAIBaseURL         = "https://api.openai.com/v1"
	zhipuBaseURL          = "https://open.bigmodel.cn/api/paas/v4"
)

var aiHTTPClient = &http.Client{
	Timeout: 180 * time.Second,
}

var (
	aiUsageDigestOnce sync.Once
	aiUsageDigestText string
)

type AIChatMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type AIChatRequest struct {
	Provider     string          `json:"provider"`
	APIKey       string          `json:"apiKey"`
	BaseURL      string          `json:"baseUrl"`
	Model        string          `json:"model"`
	SystemPrompt string          `json:"systemPrompt"`
	Messages     []AIChatMessage `json:"messages"`
}

type AIChatResponse struct {
	Provider string `json:"provider"`
	BaseURL  string `json:"baseUrl"`
	Model    string `json:"model"`
	Text     string `json:"text"`
}

type AIConfigPayload struct {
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

type AIConfigView struct {
	ID           uint   `json:"id"`
	Name         string `json:"name"`
	Nickname     string `json:"nickname"`
	Remark       string `json:"remark"`
	Provider     string `json:"provider"`
	BaseURL      string `json:"baseUrl"`
	Model        string `json:"model"`
	SystemPrompt string `json:"systemPrompt"`
	Enabled      bool   `json:"enabled"`
	HasAPIKey    bool   `json:"hasApiKey"`
	MaskedAPIKey string `json:"maskedApiKey"`
}

type AIChatRecordContext struct {
	ConversationID string
	Requester      string
	RequestIP      string
}

type openAIResponsesRequest struct {
	Model  string                   `json:"model"`
	Input  []openAIResponsesMessage `json:"input"`
	Stream bool                     `json:"stream,omitempty"`
}

type openAIResponsesMessage struct {
	Role    string                       `json:"role"`
	Content []openAIResponsesContentItem `json:"content"`
}

type openAIResponsesContentItem struct {
	Type string `json:"type"`
	Text string `json:"text"`
}

type zhipuChatRequest struct {
	Model       string          `json:"model"`
	Messages    []AIChatMessage `json:"messages"`
	Temperature float64         `json:"temperature"`
	Stream      bool            `json:"stream"`
}

type AIStreamEmitter func(string) error

func ChatWithAI(req AIChatRequest) (AIChatResponse, error) {
	apiKey := strings.TrimSpace(req.APIKey)
	if apiKey == "" {
		return AIChatResponse{}, fmt.Errorf("AI API Key is required")
	}
	provider := normalizeAIProvider(req.Provider)
	if len(req.Messages) == 0 {
		return AIChatResponse{}, fmt.Errorf("at least one message is required")
	}
	switch provider {
	case "zhipu":
		return chatWithZhipu(provider, apiKey, req)
	default:
		return chatWithOpenAI(provider, apiKey, req)
	}
}

func StreamChatWithAI(req AIChatRequest, emit AIStreamEmitter) (AIChatResponse, error) {
	apiKey := strings.TrimSpace(req.APIKey)
	if apiKey == "" {
		return AIChatResponse{}, fmt.Errorf("AI API Key is required")
	}
	provider := normalizeAIProvider(req.Provider)
	if len(req.Messages) == 0 {
		return AIChatResponse{}, fmt.Errorf("at least one message is required")
	}
	switch provider {
	case "zhipu":
		return streamChatWithZhipu(provider, apiKey, req, emit)
	default:
		return streamChatWithOpenAI(provider, apiKey, req, emit)
	}
}

func chatWithOpenAI(provider string, apiKey string, req AIChatRequest) (AIChatResponse, error) {
	modelName := strings.TrimSpace(req.Model)
	if modelName == "" {
		modelName = defaultAIModel
	}
	baseURL := normalizeAIBaseURL(provider, req.BaseURL)
	input := buildOpenAIResponseInput(req.SystemPrompt, req.Messages)
	payload := openAIResponsesRequest{
		Model: modelName,
		Input: input,
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return AIChatResponse{}, err
	}
	httpReq, err := http.NewRequest(http.MethodPost, buildAIEndpoint(baseURL, "/responses"), bytes.NewReader(body))
	if err != nil {
		return AIChatResponse{}, err
	}
	httpReq.Header.Set("Content-Type", "application/json")
	httpReq.Header.Set("Authorization", "Bearer "+apiKey)
	respBody, err := doAIRequest(httpReq)
	if err != nil {
		log.Printf("[AI] request failed | provider=%s model=%s url=%s error=%v", provider, modelName, httpReq.URL.Redacted(), err)
		return AIChatResponse{}, err
	}
	text := extractOpenAIOutputText(respBody)
	if strings.TrimSpace(text) == "" {
		return AIChatResponse{}, fmt.Errorf("AI provider returned empty output")
	}
	return AIChatResponse{Provider: provider, BaseURL: baseURL, Model: modelName, Text: text}, nil
}

func streamChatWithOpenAI(provider string, apiKey string, req AIChatRequest, emit AIStreamEmitter) (AIChatResponse, error) {
	modelName := strings.TrimSpace(req.Model)
	if modelName == "" {
		modelName = defaultAIModel
	}
	baseURL := normalizeAIBaseURL(provider, req.BaseURL)
	input := buildOpenAIResponseInput(req.SystemPrompt, req.Messages)
	payload := openAIResponsesRequest{
		Model:  modelName,
		Input:  input,
		Stream: true,
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return AIChatResponse{}, err
	}
	httpReq, err := http.NewRequest(http.MethodPost, buildAIEndpoint(baseURL, "/responses"), bytes.NewReader(body))
	if err != nil {
		return AIChatResponse{}, err
	}
	httpReq.Header.Set("Content-Type", "application/json")
	httpReq.Header.Set("Accept", "text/event-stream")
	httpReq.Header.Set("Authorization", "Bearer "+apiKey)
	respText, err := doAIStreamingRequest(httpReq, emit, extractOpenAIOutputText, extractOpenAIStreamChunk)
	if err != nil {
		log.Printf("[AI] stream request failed | provider=%s model=%s url=%s error=%v", provider, modelName, httpReq.URL.Redacted(), err)
		return AIChatResponse{}, err
	}
	if strings.TrimSpace(respText) == "" {
		return AIChatResponse{}, fmt.Errorf("AI provider returned empty output")
	}
	return AIChatResponse{Provider: provider, BaseURL: baseURL, Model: modelName, Text: respText}, nil
}

func chatWithZhipu(provider string, apiKey string, req AIChatRequest) (AIChatResponse, error) {
	modelName := strings.TrimSpace(req.Model)
	if modelName == "" {
		modelName = defaultZhipuModel
	}
	baseURL := normalizeAIBaseURL(provider, req.BaseURL)
	messages := buildZhipuMessages(req.SystemPrompt, req.Messages)
	payload := zhipuChatRequest{
		Model:       modelName,
		Messages:    messages,
		Temperature: 0.7,
		Stream:      false,
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return AIChatResponse{}, err
	}
	httpReq, err := http.NewRequest(http.MethodPost, buildAIEndpoint(baseURL, "/chat/completions"), bytes.NewReader(body))
	if err != nil {
		return AIChatResponse{}, err
	}
	httpReq.Header.Set("Content-Type", "application/json")
	httpReq.Header.Set("Authorization", "Bearer "+apiKey)
	respBody, err := doAIRequest(httpReq)
	if err != nil {
		log.Printf("[AI] request failed | provider=%s model=%s url=%s error=%v", provider, modelName, httpReq.URL.Redacted(), err)
		return AIChatResponse{}, err
	}
	text := extractZhipuOutputText(respBody)
	if strings.TrimSpace(text) == "" {
		return AIChatResponse{}, fmt.Errorf("AI provider returned empty output")
	}
	return AIChatResponse{Provider: provider, BaseURL: baseURL, Model: modelName, Text: text}, nil
}

func streamChatWithZhipu(provider string, apiKey string, req AIChatRequest, emit AIStreamEmitter) (AIChatResponse, error) {
	modelName := strings.TrimSpace(req.Model)
	if modelName == "" {
		modelName = defaultZhipuModel
	}
	baseURL := normalizeAIBaseURL(provider, req.BaseURL)
	messages := buildZhipuMessages(req.SystemPrompt, req.Messages)
	payload := zhipuChatRequest{
		Model:       modelName,
		Messages:    messages,
		Temperature: 0.7,
		Stream:      true,
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return AIChatResponse{}, err
	}
	httpReq, err := http.NewRequest(http.MethodPost, buildAIEndpoint(baseURL, "/chat/completions"), bytes.NewReader(body))
	if err != nil {
		return AIChatResponse{}, err
	}
	httpReq.Header.Set("Content-Type", "application/json")
	httpReq.Header.Set("Accept", "text/event-stream")
	httpReq.Header.Set("Authorization", "Bearer "+apiKey)
	respText, err := doAIStreamingRequest(httpReq, emit, extractZhipuOutputText, extractZhipuStreamChunk)
	if err != nil {
		log.Printf("[AI] stream request failed | provider=%s model=%s url=%s error=%v", provider, modelName, httpReq.URL.Redacted(), err)
		return AIChatResponse{}, err
	}
	if strings.TrimSpace(respText) == "" {
		return AIChatResponse{}, fmt.Errorf("AI provider returned empty output")
	}
	return AIChatResponse{Provider: provider, BaseURL: baseURL, Model: modelName, Text: respText}, nil
}

func doAIStreamingRequest(httpReq *http.Request, emit AIStreamEmitter, extractFinal func([]byte) string, extractChunk func([]byte) string) (string, error) {
	resp, err := aiHTTPClient.Do(httpReq)
	if err != nil {
		return "", fmt.Errorf("request AI failed: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		respBody, err := io.ReadAll(io.LimitReader(resp.Body, 10<<20))
		if err != nil {
			return "", fmt.Errorf("read AI response failed: %w", err)
		}
		return "", fmt.Errorf("AI provider returned HTTP %d: %s", resp.StatusCode, extractGenericAIError(respBody, resp.StatusCode))
	}
	if looksLikeSSE(resp.Header.Get("Content-Type"), nil) {
		return parseAIEventStream(resp.Body, emit, extractChunk)
	}
	respBody, err := io.ReadAll(io.LimitReader(resp.Body, 10<<20))
	if err != nil {
		return "", fmt.Errorf("read AI response failed: %w", err)
	}
	text := strings.TrimSpace(extractFinal(respBody))
	if text == "" {
		return "", fmt.Errorf("AI provider returned empty output")
	}
	if emit != nil {
		if err := emit(text); err != nil {
			return "", err
		}
	}
	return text, nil
}

func doAIRequest(httpReq *http.Request) ([]byte, error) {
	resp, err := aiHTTPClient.Do(httpReq)
	if err != nil {
		return nil, fmt.Errorf("request AI failed: %w", err)
	}
	defer resp.Body.Close()
	respBody, err := io.ReadAll(io.LimitReader(resp.Body, 10<<20))
	if err != nil {
		return nil, fmt.Errorf("read AI response failed: %w", err)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("AI provider returned HTTP %d: %s", resp.StatusCode, extractGenericAIError(respBody, resp.StatusCode))
	}
	return respBody, nil
}

func looksLikeSSE(contentType string, body []byte) bool {
	ct := strings.ToLower(strings.TrimSpace(contentType))
	if strings.Contains(ct, "text/event-stream") {
		return true
	}
	if len(body) == 0 {
		return false
	}
	sample := strings.TrimSpace(string(body))
	return strings.HasPrefix(sample, "event:") || strings.HasPrefix(sample, "data:")
}

func parseAIEventStream(body io.Reader, emit AIStreamEmitter, extractChunk func([]byte) string) (string, error) {
	reader := bufio.NewReader(body)
	var full strings.Builder
	var eventName string
	var dataLines []string
	flush := func() error {
		if len(dataLines) == 0 {
			eventName = ""
			return nil
		}
		data := strings.Join(dataLines, "\n")
		dataLines = dataLines[:0]
		name := strings.ToLower(strings.TrimSpace(eventName))
		eventName = ""
		if strings.EqualFold(strings.TrimSpace(data), "[done]") {
			return nil
		}
		if name == "error" {
			return fmt.Errorf(strings.TrimSpace(data))
		}
		chunk := strings.TrimSpace(extractChunk([]byte(data)))
		if chunk == "" {
			return nil
		}
		full.WriteString(chunk)
		if emit != nil {
			if err := emit(chunk); err != nil {
				return err
			}
		}
		return nil
	}
	for {
		line, err := reader.ReadString('\n')
		if err != nil && err != io.EOF {
			return "", err
		}
		line = strings.TrimRight(line, "\r\n")
		switch {
		case strings.HasPrefix(line, "event:"):
			eventName = strings.TrimSpace(strings.TrimPrefix(line, "event:"))
		case strings.HasPrefix(line, "data:"):
			dataLines = append(dataLines, strings.TrimSpace(strings.TrimPrefix(line, "data:")))
		case line == "":
			if err := flush(); err != nil {
				return "", err
			}
		}
		if err == io.EOF {
			if len(dataLines) > 0 {
				if err := flush(); err != nil {
					return "", err
				}
			}
			break
		}
	}
	return strings.TrimSpace(full.String()), nil
}

func ListAIConfigs(db *gorm.DB) ([]AIConfigView, error) {
	var records []model.AIProviderConfig
	if err := db.Order("enabled desc, updated desc, id asc").Find(&records).Error; err != nil {
		return nil, err
	}
	views := make([]AIConfigView, 0, len(records))
	for _, record := range records {
		views = append(views, buildAIConfigView(normalizeAIConfigRecord(record)))
	}
	return views, nil
}

func GetAIConfig(db *gorm.DB) (AIConfigView, error) {
	record, err := loadAIConfigRecord(db)
	if err != nil {
		return AIConfigView{}, err
	}
	return buildAIConfigView(record), nil
}

func SaveAIConfig(db *gorm.DB, payload AIConfigPayload) (AIConfigView, error) {
	record, err := loadAIConfigRecordByID(db, payload.ID)
	if err != nil {
		return AIConfigView{}, err
	}
	record.Name = strings.TrimSpace(payload.Name)
	if record.Name == "" {
		record.Name = defaultAIConfigName
	}
	record.Nickname = strings.TrimSpace(payload.Nickname)
	record.Remark = strings.TrimSpace(payload.Remark)
	record.Provider = normalizeAIProvider(payload.Provider)
	record.BaseURL = normalizeAIBaseURL(record.Provider, payload.BaseURL)
	record.Model = strings.TrimSpace(payload.Model)
	if record.Model == "" {
		record.Model = defaultAIModelForProvider(record.Provider)
	}
	record.SystemPrompt = strings.TrimSpace(payload.SystemPrompt)
	if record.SystemPrompt == "" {
		record.SystemPrompt = defaultAISystemPrompt
	}
	if payload.ClearAPIKey {
		record.APIKeyCiphertext = ""
	}
	if strings.TrimSpace(payload.APIKey) != "" {
		ciphertext, err := encryptAISecret(payload.APIKey)
		if err != nil {
			return AIConfigView{}, err
		}
		record.APIKeyCiphertext = ciphertext
	}
	record.Enabled = payload.Enabled
	if err := saveAIConfigRecord(db, &record); err != nil {
		return AIConfigView{}, err
	}
	return buildAIConfigView(record), nil
}

func SetAIConfigEnabled(db *gorm.DB, id uint, enabled bool) (AIConfigView, error) {
	var record model.AIProviderConfig
	if err := db.First(&record, id).Error; err != nil {
		return AIConfigView{}, err
	}
	if err := db.Transaction(func(tx *gorm.DB) error {
		if enabled {
			if err := tx.Model(&model.AIProviderConfig{}).Where("id <> ?", id).Update("enabled", false).Error; err != nil {
				return err
			}
		}
		return tx.Model(&model.AIProviderConfig{}).Where("id = ?", id).Update("enabled", enabled).Error
	}); err != nil {
		return AIConfigView{}, err
	}
	if err := db.First(&record, id).Error; err != nil {
		return AIConfigView{}, err
	}
	return buildAIConfigView(normalizeAIConfigRecord(record)), nil
}

func ChatWithStoredAI(db *gorm.DB, messages []AIChatMessage) (AIChatResponse, error) {
	record, err := loadAIConfigRecord(db)
	if err != nil {
		return AIChatResponse{}, err
	}
	if len(messages) == 0 {
		return AIChatResponse{}, fmt.Errorf("at least one message is required")
	}
	apiKey, err := decryptAISecret(record.APIKeyCiphertext)
	if err != nil {
		return AIChatResponse{}, err
	}
	if strings.TrimSpace(apiKey) == "" {
		return AIChatResponse{}, fmt.Errorf("AI API Key is not configured")
	}
	return ChatWithAI(AIChatRequest{
		Provider:     record.Provider,
		APIKey:       apiKey,
		BaseURL:      record.BaseURL,
		Model:        record.Model,
		SystemPrompt: record.SystemPrompt,
		Messages:     messages,
	})
}

func StreamChatWithStoredAI(db *gorm.DB, messages []AIChatMessage, emit AIStreamEmitter) (AIChatResponse, error) {
	record, err := loadAIConfigRecord(db)
	if err != nil {
		return AIChatResponse{}, err
	}
	if len(messages) == 0 {
		return AIChatResponse{}, fmt.Errorf("at least one message is required")
	}
	apiKey, err := decryptAISecret(record.APIKeyCiphertext)
	if err != nil {
		return AIChatResponse{}, err
	}
	if strings.TrimSpace(apiKey) == "" {
		return AIChatResponse{}, fmt.Errorf("AI API Key is not configured")
	}
	return StreamChatWithAI(AIChatRequest{
		Provider:     record.Provider,
		APIKey:       apiKey,
		BaseURL:      record.BaseURL,
		Model:        record.Model,
		SystemPrompt: record.SystemPrompt,
		Messages:     messages,
	}, emit)
}

func StreamChatWithStoredAIAndRecord(db *gorm.DB, context AIChatRecordContext, messages []AIChatMessage, emit AIStreamEmitter) (AIChatResponse, error) {
	record, err := loadAIConfigRecord(db)
	if err != nil {
		return AIChatResponse{}, err
	}
	chatRecord, err := createAIChatRecord(db, context, record, messages)
	if err != nil {
		return AIChatResponse{}, err
	}

	startedAt := time.Now()
	log.Printf("[AI] request started | record_id=%d conversation_id=%s requester=%s provider=%s model=%s messages=%d",
		chatRecord.ID, chatRecord.ConversationID, chatRecord.Requester, record.Provider, record.Model, len(messages))
	result, chatErr := streamChatWithStoredAIRecord(record, messages, emit)
	status := "success"
	errorMessage := ""
	if chatErr != nil {
		status = "failed"
		errorMessage = chatErr.Error()
	}
	if err := finishAIChatRecord(db, chatRecord.ID, status, result.Text, errorMessage, time.Since(startedAt)); err != nil && chatErr == nil {
		log.Printf("[AI] audit save failed | record_id=%d duration_ms=%d error=%v", chatRecord.ID, time.Since(startedAt).Milliseconds(), err)
		return result, err
	}
	log.Printf("[AI] request completed | record_id=%d conversation_id=%s requester=%s provider=%s model=%s status=%s duration_ms=%d response_chars=%d error=%q",
		chatRecord.ID, chatRecord.ConversationID, chatRecord.Requester, record.Provider, record.Model, status, time.Since(startedAt).Milliseconds(), len(result.Text), errorMessage)
	return result, chatErr
}

func ListAIChatRecords(db *gorm.DB, limit int, conversationID string) ([]model.AIChatRecord, error) {
	if limit <= 0 {
		limit = 100
	}
	if limit > 500 {
		limit = 500
	}
	var records []model.AIChatRecord
	query := db
	if strings.TrimSpace(conversationID) != "" {
		query = query.Where("conversation_id = ?", strings.TrimSpace(conversationID))
	}
	if err := query.Order("created desc, id desc").Limit(limit).Find(&records).Error; err != nil {
		return nil, err
	}
	return records, nil
}

func streamChatWithStoredAIRecord(record model.AIProviderConfig, messages []AIChatMessage, emit AIStreamEmitter) (AIChatResponse, error) {
	if len(messages) == 0 {
		return AIChatResponse{}, fmt.Errorf("at least one message is required")
	}
	apiKey, err := decryptAISecret(record.APIKeyCiphertext)
	if err != nil {
		return AIChatResponse{}, err
	}
	if strings.TrimSpace(apiKey) == "" {
		return AIChatResponse{}, fmt.Errorf("AI API Key is not configured")
	}
	return StreamChatWithAI(AIChatRequest{
		Provider:     record.Provider,
		APIKey:       apiKey,
		BaseURL:      record.BaseURL,
		Model:        record.Model,
		SystemPrompt: record.SystemPrompt,
		Messages:     messages,
	}, emit)
}

func createAIChatRecord(db *gorm.DB, context AIChatRecordContext, configRecord model.AIProviderConfig, messages []AIChatMessage) (model.AIChatRecord, error) {
	rawMessages, err := json.Marshal(messages)
	if err != nil {
		return model.AIChatRecord{}, err
	}
	conversationID := strings.TrimSpace(context.ConversationID)
	if conversationID == "" {
		conversationID = fmt.Sprintf("chat-%d", time.Now().UnixNano())
	}
	var configID *uint
	if configRecord.ID > 0 {
		id := configRecord.ID
		configID = &id
	}
	record := model.AIChatRecord{
		ConversationID: conversationID,
		Requester:      strings.TrimSpace(context.Requester),
		RequestIP:      strings.TrimSpace(context.RequestIP),
		AIConfigID:     configID,
		AIConfigName:   configRecord.Name,
		AINickname:     configRecord.Nickname,
		Provider:       configRecord.Provider,
		Model:          configRecord.Model,
		Question:       lastAIUserMessage(messages),
		MessagesJSON:   string(rawMessages),
		Status:         "running",
	}
	if err := db.Create(&record).Error; err != nil {
		return model.AIChatRecord{}, err
	}
	return record, nil
}

func finishAIChatRecord(db *gorm.DB, id uint, status, answer, errorMessage string, duration time.Duration) error {
	finishedAt := time.Now()
	return db.Model(&model.AIChatRecord{}).Where("id = ?", id).Updates(map[string]interface{}{
		"status":        status,
		"answer":        answer,
		"error_message": errorMessage,
		"duration_ms":   duration.Milliseconds(),
		"finished_at":   &finishedAt,
	}).Error
}

func lastAIUserMessage(messages []AIChatMessage) string {
	for index := len(messages) - 1; index >= 0; index-- {
		if normalizeAIMessageRole(messages[index].Role) == "user" {
			return strings.TrimSpace(messages[index].Content)
		}
	}
	return ""
}

func loadAIConfigRecord(db *gorm.DB) (model.AIProviderConfig, error) {
	var record model.AIProviderConfig
	if err := db.Where("enabled = ?", true).Order("updated desc, id asc").First(&record).Error; err == nil {
		return normalizeAIConfigRecord(record), nil
	} else if err != nil && err != gorm.ErrRecordNotFound {
		return model.AIProviderConfig{}, err
	}
	if err := db.Order("id asc").First(&record).Error; err == nil {
		return normalizeAIConfigRecord(record), nil
	} else if err != nil && err != gorm.ErrRecordNotFound {
		return model.AIProviderConfig{}, err
	}
	return normalizeAIConfigRecord(model.AIProviderConfig{
		Name:     defaultAIConfigName,
		Provider: defaultAIProvider,
		Enabled:  true,
	}), nil
}

func loadAIConfigRecordByID(db *gorm.DB, id uint) (model.AIProviderConfig, error) {
	if id == 0 {
		return normalizeAIConfigRecord(model.AIProviderConfig{}), nil
	}
	var record model.AIProviderConfig
	if err := db.First(&record, id).Error; err != nil {
		return model.AIProviderConfig{}, err
	}
	return normalizeAIConfigRecord(record), nil
}

func saveAIConfigRecord(db *gorm.DB, record *model.AIProviderConfig) error {
	if record == nil {
		return fmt.Errorf("AI config is required")
	}
	return db.Transaction(func(tx *gorm.DB) error {
		if record.Enabled {
			if err := tx.Model(&model.AIProviderConfig{}).Where("id <> ?", record.ID).Update("enabled", false).Error; err != nil {
				return err
			}
		}
		if record.ID == 0 {
			return tx.Create(record).Error
		}
		return tx.Save(record).Error
	})
}

func normalizeAIConfigRecord(record model.AIProviderConfig) model.AIProviderConfig {
	if strings.TrimSpace(record.Name) == "" {
		record.Name = defaultAIConfigName
	}
	if strings.TrimSpace(record.Nickname) == "" {
		record.Nickname = record.Name
	}
	record.Provider = normalizeAIProvider(record.Provider)
	record.BaseURL = normalizeAIBaseURL(record.Provider, record.BaseURL)
	if strings.TrimSpace(record.Model) == "" {
		record.Model = defaultAIModelForProvider(record.Provider)
	}
	if strings.TrimSpace(record.SystemPrompt) == "" {
		record.SystemPrompt = defaultAISystemPrompt
	}
	return record
}

func buildAIConfigView(record model.AIProviderConfig) AIConfigView {
	hasAPIKey := strings.TrimSpace(record.APIKeyCiphertext) != ""
	return AIConfigView{
		ID:           record.ID,
		Name:         record.Name,
		Nickname:     record.Nickname,
		Remark:       record.Remark,
		Provider:     normalizeAIProvider(record.Provider),
		BaseURL:      normalizeAIBaseURL(record.Provider, record.BaseURL),
		Model:        record.Model,
		SystemPrompt: record.SystemPrompt,
		Enabled:      record.Enabled,
		HasAPIKey:    hasAPIKey,
		MaskedAPIKey: maskAISecret(hasAPIKey),
	}
}

func normalizeAIProvider(provider string) string {
	switch strings.ToLower(strings.TrimSpace(provider)) {
	case "zhipu", "bigmodel", "glm":
		return "zhipu"
	default:
		return "openai"
	}
}

func defaultAIModelForProvider(provider string) string {
	if normalizeAIProvider(provider) == "zhipu" {
		return defaultZhipuModel
	}
	return defaultAIModel
}

func normalizeAIBaseURL(provider string, baseURL string) string {
	text := strings.TrimSpace(baseURL)
	if text == "" {
		if normalizeAIProvider(provider) == "zhipu" {
			return zhipuBaseURL
		}
		return openAIBaseURL
	}
	return strings.TrimRight(text, "/")
}

func buildAIEndpoint(baseURL string, endpointPath string) string {
	base := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	path := "/" + strings.TrimLeft(endpointPath, "/")
	if strings.HasSuffix(strings.ToLower(base), strings.ToLower(path)) {
		return base
	}
	return base + path
}

func maskAISecret(hasSecret bool) string {
	if !hasSecret {
		return ""
	}
	return "********"
}

func encryptAISecret(plainText string) (string, error) {
	secretKey := deriveAIEncryptionKey()
	block, err := aes.NewCipher(secretKey)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return "", err
	}
	ciphertext := gcm.Seal(nil, nonce, []byte(strings.TrimSpace(plainText)), nil)
	buf := append(nonce, ciphertext...)
	return base64.StdEncoding.EncodeToString(buf), nil
}

func decryptAISecret(cipherText string) (string, error) {
	text := strings.TrimSpace(cipherText)
	if text == "" {
		return "", nil
	}
	raw, err := base64.StdEncoding.DecodeString(text)
	if err != nil {
		return "", fmt.Errorf("decode AI API key failed: %w", err)
	}
	secretKey := deriveAIEncryptionKey()
	block, err := aes.NewCipher(secretKey)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	if len(raw) < gcm.NonceSize() {
		return "", fmt.Errorf("invalid AI API key ciphertext")
	}
	nonce := raw[:gcm.NonceSize()]
	data := raw[gcm.NonceSize():]
	plainText, err := gcm.Open(nil, nonce, data, nil)
	if err != nil {
		return "", fmt.Errorf("decrypt AI API key failed: %w", err)
	}
	return string(plainText), nil
}

func deriveAIEncryptionKey() []byte {
	material := strings.TrimSpace(config.C.AI.EncryptionKey)
	if material == "" {
		material = strings.Join([]string{
			"probe-center-ai",
			strings.TrimSpace(config.C.Auth.Token),
			strings.TrimSpace(config.C.DB.DSN),
			strings.TrimSpace(config.C.Port),
		}, "|")
	}
	sum := sha256.Sum256([]byte(material))
	return sum[:]
}

func buildEffectiveAISystemPrompt(systemPrompt string) string {
	basePrompt := strings.TrimSpace(systemPrompt)
	if basePrompt == "" {
		basePrompt = defaultAISystemPrompt
	}
	digest := strings.TrimSpace(loadAIUsageDigest())
	if digest == "" {
		return basePrompt
	}
	return basePrompt + "\n\nProduct usage reference for Probe Center:\n" + digest
}

func loadAIUsageDigest() string {
	aiUsageDigestOnce.Do(func() {
		aiUsageDigestText = strings.TrimSpace(readAIUsageDigestFile())
		if aiUsageDigestText == "" {
			aiUsageDigestText = defaultAIUsageDigest
		}
	})
	return aiUsageDigestText
}

func readAIUsageDigestFile() string {
	_, currentFile, _, ok := runtime.Caller(0)
	if !ok {
		return ""
	}
	digestPath := filepath.Join(filepath.Dir(currentFile), "..", "docs", "ai-usage-digest.md")
	data, err := os.ReadFile(digestPath)
	if err != nil {
		return ""
	}
	return string(data)
}

func buildOpenAIResponseInput(systemPrompt string, messages []AIChatMessage) []openAIResponsesMessage {
	result := make([]openAIResponsesMessage, 0, len(messages)+1)
	prompt := buildEffectiveAISystemPrompt(systemPrompt)
	result = append(result, openAIResponsesMessage{
		Role: "system",
		Content: []openAIResponsesContentItem{{
			Type: "input_text",
			Text: prompt,
		}},
	})
	for _, message := range messages {
		role := normalizeAIMessageRole(message.Role)
		content := strings.TrimSpace(message.Content)
		if content == "" {
			continue
		}
		result = append(result, openAIResponsesMessage{
			Role: role,
			Content: []openAIResponsesContentItem{{
				Type: "input_text",
				Text: content,
			}},
		})
	}
	return result
}

func buildZhipuMessages(systemPrompt string, messages []AIChatMessage) []AIChatMessage {
	result := make([]AIChatMessage, 0, len(messages)+1)
	prompt := buildEffectiveAISystemPrompt(systemPrompt)
	result = append(result, AIChatMessage{Role: "system", Content: prompt})
	for _, message := range messages {
		role := normalizeAIMessageRole(message.Role)
		content := strings.TrimSpace(message.Content)
		if content == "" {
			continue
		}
		result = append(result, AIChatMessage{Role: role, Content: content})
	}
	return result
}

func normalizeAIMessageRole(role string) string {
	switch strings.ToLower(strings.TrimSpace(role)) {
	case "assistant":
		return "assistant"
	case "system":
		return "system"
	default:
		return "user"
	}
}

func extractGenericAIError(body []byte, statusCode int) string {
	var payload map[string]interface{}
	if err := json.Unmarshal(body, &payload); err == nil {
		if text := formatAIErrorValue(payload["error"]); text != "" {
			return text
		}
		if text := formatAIErrorValue(payload); text != "" {
			return text
		}
	}
	text := strings.TrimSpace(string(body))
	if text == "" {
		return fmt.Sprintf("HTTP %d", statusCode)
	}
	return text
}

func formatAIErrorValue(value interface{}) string {
	switch v := value.(type) {
	case string:
		return strings.TrimSpace(v)
	case map[string]interface{}:
		message := firstNonEmptyAIErrorField(v, "message", "msg", "detail")
		code := firstNonEmptyAIErrorField(v, "code", "error_code")
		if code != "" && message != "" {
			return fmt.Sprintf("[%s] %s", code, message)
		}
		if message != "" {
			return message
		}
		if code != "" {
			return code
		}
	}
	return ""
}

func firstNonEmptyAIErrorField(value map[string]interface{}, keys ...string) string {
	for _, key := range keys {
		field, ok := value[key]
		if !ok || field == nil {
			continue
		}
		text := strings.TrimSpace(fmt.Sprint(field))
		if text != "" {
			return text
		}
	}
	return ""
}

func extractOpenAIOutputText(body []byte) string {
	var payload map[string]interface{}
	if err := json.Unmarshal(body, &payload); err != nil {
		return ""
	}
	var parts []string
	collectOpenAIOutputText(payload, &parts)
	return strings.TrimSpace(strings.Join(parts, "\n"))
}

func collectOpenAIOutputText(value interface{}, parts *[]string) {
	switch node := value.(type) {
	case map[string]interface{}:
		nodeType, _ := node["type"].(string)
		if nodeType == "output_text" {
			if text, ok := node["text"].(string); ok && strings.TrimSpace(text) != "" {
				*parts = append(*parts, text)
			}
		}
		for _, child := range node {
			collectOpenAIOutputText(child, parts)
		}
	case []interface{}:
		for _, child := range node {
			collectOpenAIOutputText(child, parts)
		}
	}
}

func extractZhipuOutputText(body []byte) string {
	var payload struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return ""
	}
	if len(payload.Choices) == 0 {
		return ""
	}
	return strings.TrimSpace(payload.Choices[0].Message.Content)
}

func extractOpenAIStreamChunk(body []byte) string {
	var payload map[string]interface{}
	if err := json.Unmarshal(body, &payload); err != nil {
		return ""
	}
	switch strings.ToLower(strings.TrimSpace(fmt.Sprint(payload["type"]))) {
	case "response.output_text.delta":
		if text := firstNonEmptyStreamString(payload, "delta", "text"); text != "" {
			return text
		}
	case "response.output_text.done", "response.completed", "response.output_text.annotations.added":
		return ""
	}
	if text := firstNonEmptyStreamString(payload, "delta", "text"); text != "" {
		return text
	}
	if output, ok := payload["output"].([]interface{}); ok {
		var parts []string
		for _, item := range output {
			if text := extractOpenAIStreamText(item); text != "" {
				parts = append(parts, text)
			}
		}
		return strings.TrimSpace(strings.Join(parts, ""))
	}
	return ""
}

func extractZhipuStreamChunk(body []byte) string {
	var payload map[string]interface{}
	if err := json.Unmarshal(body, &payload); err != nil {
		return ""
	}
	if choices, ok := payload["choices"].([]interface{}); ok {
		for _, choice := range choices {
			if choiceMap, ok := choice.(map[string]interface{}); ok {
				if delta, ok := choiceMap["delta"].(map[string]interface{}); ok {
					if text := firstNonEmptyStreamString(delta, "content", "text"); text != "" {
						return text
					}
					if content, ok := delta["content"].([]interface{}); ok {
						var parts []string
						for _, item := range content {
							if text := extractAIStreamText(item); text != "" {
								parts = append(parts, text)
							}
						}
						return strings.TrimSpace(strings.Join(parts, ""))
					}
				}
			}
		}
	}
	return ""
}

func extractOpenAIStreamText(value interface{}) string {
	switch node := value.(type) {
	case map[string]interface{}:
		if text := firstNonEmptyStreamString(node, "delta", "text", "content"); text != "" {
			return text
		}
		if content, ok := node["content"].([]interface{}); ok {
			var parts []string
			for _, child := range content {
				if text := extractAIStreamText(child); text != "" {
					parts = append(parts, text)
				}
			}
			return strings.TrimSpace(strings.Join(parts, ""))
		}
	case []interface{}:
		var parts []string
		for _, child := range node {
			if text := extractAIStreamText(child); text != "" {
				parts = append(parts, text)
			}
		}
		return strings.TrimSpace(strings.Join(parts, ""))
	case string:
		if strings.TrimSpace(node) != "" {
			return node
		}
	}
	return ""
}

func extractAIStreamText(value interface{}) string {
	switch node := value.(type) {
	case map[string]interface{}:
		if text := firstNonEmptyStreamString(node, "delta", "text", "content"); text != "" {
			return text
		}
		if content, ok := node["content"].([]interface{}); ok {
			var parts []string
			for _, child := range content {
				if text := extractAIStreamText(child); text != "" {
					parts = append(parts, text)
				}
			}
			return strings.TrimSpace(strings.Join(parts, ""))
		}
	case []interface{}:
		var parts []string
		for _, child := range node {
			if text := extractAIStreamText(child); text != "" {
				parts = append(parts, text)
			}
		}
		return strings.TrimSpace(strings.Join(parts, ""))
	case string:
		if strings.TrimSpace(node) != "" {
			return node
		}
	}
	return ""
}

func firstNonEmptyStreamString(node map[string]interface{}, keys ...string) string {
	for _, key := range keys {
		if field, ok := node[key]; ok {
			switch v := field.(type) {
			case string:
				if text := strings.TrimSpace(v); text != "" {
					return text
				}
			case []interface{}:
				var parts []string
				for _, child := range v {
					if text := extractAIStreamText(child); text != "" {
						parts = append(parts, text)
					}
				}
				if text := strings.TrimSpace(strings.Join(parts, "")); text != "" {
					return text
				}
			case map[string]interface{}:
				if text := extractAIStreamText(v); text != "" {
					return text
				}
			}
		}
	}
	return ""
}
