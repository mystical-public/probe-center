package service

import (
	"bytes"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"

	"probe-center/model"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
)

func TestChatWithAIParsesResponsesOutputText(t *testing.T) {
	oldClient := aiHTTPClient
	defer func() {
		aiHTTPClient = oldClient
	}()

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/responses" {
			t.Fatalf("path = %s, want /responses", r.URL.Path)
		}
		if got := r.Header.Get("Authorization"); got != "Bearer sk-test" {
			t.Fatalf("authorization = %s", got)
		}
		body, _ := io.ReadAll(r.Body)
		if !strings.Contains(string(body), `"model":"gpt-5-codex"`) {
			t.Fatalf("request body missing model: %s", string(body))
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"output": [
				{
					"type": "message",
					"content": [
						{"type":"output_text","text":"first line"},
						{"type":"output_text","text":"second line"}
					]
				}
			]
		}`))
	}))
	defer server.Close()

	aiHTTPClient = server.Client()

	resp, err := ChatWithAI(AIChatRequest{
		Provider: "openai",
		APIKey:   "sk-test",
		BaseURL:  server.URL,
		Model:    "gpt-5-codex",
		Messages: []AIChatMessage{
			{Role: "user", Content: "analyze this project"},
		},
	})
	if err != nil {
		t.Fatalf("ChatWithAI returned error: %v", err)
	}
	if resp.Model != "gpt-5-codex" {
		t.Fatalf("model = %s", resp.Model)
	}
	if resp.Provider != "openai" {
		t.Fatalf("provider = %s", resp.Provider)
	}
	if resp.Text != "first line\nsecond line" {
		t.Fatalf("text = %q", resp.Text)
	}
}

func TestChatWithAIParsesZhipuChatCompletions(t *testing.T) {
	oldClient := aiHTTPClient
	defer func() {
		aiHTTPClient = oldClient
	}()

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/chat/completions" {
			t.Fatalf("path = %s, want /chat/completions", r.URL.Path)
		}
		if got := r.Header.Get("Authorization"); got != "Bearer zhipu-test" {
			t.Fatalf("authorization = %s", got)
		}
		body, _ := io.ReadAll(r.Body)
		if !strings.Contains(string(body), `"model":"glm-4.5-air"`) {
			t.Fatalf("request body missing model: %s", string(body))
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"choices": [
				{
					"message": {
						"content": "zhipu answer"
					}
				}
			]
		}`))
	}))
	defer server.Close()

	aiHTTPClient = server.Client()

	resp, err := ChatWithAI(AIChatRequest{
		Provider: "zhipu",
		APIKey:   "zhipu-test",
		BaseURL:  server.URL,
		Model:    "glm-4.5-air",
		Messages: []AIChatMessage{
			{Role: "user", Content: "hello"},
		},
	})
	if err != nil {
		t.Fatalf("ChatWithAI returned error: %v", err)
	}
	if resp.Provider != "zhipu" {
		t.Fatalf("provider = %s", resp.Provider)
	}
	if resp.Text != "zhipu answer" {
		t.Fatalf("text = %q", resp.Text)
	}
}

func TestChatWithAIAcceptsFullZhipuEndpointURL(t *testing.T) {
	oldClient := aiHTTPClient
	defer func() {
		aiHTTPClient = oldClient
	}()

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/chat/completions" {
			t.Fatalf("path = %s, want /chat/completions", r.URL.Path)
		}
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"ok"}}]}`))
	}))
	defer server.Close()

	aiHTTPClient = server.Client()
	_, err := ChatWithAI(AIChatRequest{
		Provider: "zhipu",
		APIKey:   "zhipu-test",
		BaseURL:  server.URL + "/chat/completions",
		Model:    "glm-4.5-air",
		Messages: []AIChatMessage{{Role: "user", Content: "hello"}},
	})
	if err != nil {
		t.Fatalf("ChatWithAI returned error: %v", err)
	}
}

func TestStreamChatWithAIParsesOpenAIEventStream(t *testing.T) {
	oldClient := aiHTTPClient
	defer func() {
		aiHTTPClient = oldClient
	}()

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/responses" {
			t.Fatalf("path = %s, want /responses", r.URL.Path)
		}
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, "event: response.output_text.delta\n")
		_, _ = io.WriteString(w, "data: {\"type\":\"response.output_text.delta\",\"delta\":\"hello\"}\n\n")
		_, _ = io.WriteString(w, "data: [DONE]\n\n")
	}))
	defer server.Close()

	aiHTTPClient = server.Client()
	var chunks bytes.Buffer
	resp, err := StreamChatWithAI(AIChatRequest{
		Provider: "openai",
		APIKey:   "sk-test",
		BaseURL:  server.URL,
		Model:    "gpt-5-codex",
		Messages: []AIChatMessage{{Role: "user", Content: "hello"}},
	}, func(text string) error {
		chunks.WriteString(text)
		return nil
	})
	if err != nil {
		t.Fatalf("StreamChatWithAI returned error: %v", err)
	}
	if resp.Text != "hello" {
		t.Fatalf("text = %q", resp.Text)
	}
	if chunks.String() != "hello" {
		t.Fatalf("chunks = %q", chunks.String())
	}
}

func TestBuildEffectiveAISystemPromptIncludesUsageDigest(t *testing.T) {
	resetAIUsageDigestCacheForTest(t)

	prompt := buildEffectiveAISystemPrompt("Custom system prompt.")
	if !strings.Contains(prompt, "Custom system prompt.") {
		t.Fatalf("prompt missing custom system prompt: %q", prompt)
	}
	if !strings.Contains(prompt, "Product usage reference for Probe Center:") {
		t.Fatalf("prompt missing usage reference header: %q", prompt)
	}
	if !strings.Contains(prompt, "Recommended onboarding flow") {
		t.Fatalf("prompt missing digest content: %q", prompt)
	}
}

func TestLoadAIUsageDigestFallsBackWhenFileMissing(t *testing.T) {
	resetAIUsageDigestCacheForTest(t)

	loaded := loadAIUsageDigest()
	if strings.TrimSpace(loaded) == "" {
		t.Fatal("expected non-empty usage digest")
	}

	// Force fallback path by temporarily renaming the file.
	_, currentFile, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("runtime.Caller failed")
	}
	digestPath := filepath.Join(filepath.Dir(currentFile), "..", "docs", "ai-usage-digest.md")
	backupPath := digestPath + ".bak-test"
	if err := os.Rename(digestPath, backupPath); err != nil {
		t.Fatalf("rename digest file: %v", err)
	}
	defer func() {
		_ = os.Rename(backupPath, digestPath)
	}()

	aiUsageDigestOnce = sync.Once{}
	aiUsageDigestText = ""
	if got := loadAIUsageDigest(); got != defaultAIUsageDigest {
		t.Fatalf("loadAIUsageDigest fallback = %q", got)
	}
}

func resetAIUsageDigestCacheForTest(t *testing.T) {
	t.Helper()
	aiUsageDigestOnce = sync.Once{}
	aiUsageDigestText = ""
}

func TestExtractGenericAIErrorIncludesCodeAndMessage(t *testing.T) {
	got := extractGenericAIError([]byte(`{"error":{"code":"1002","message":"invalid token"}}`), http.StatusUnauthorized)
	if got != "[1002] invalid token" {
		t.Fatalf("error = %q", got)
	}

	got = extractGenericAIError([]byte(`{"code":1211,"msg":"model not found"}`), http.StatusBadRequest)
	if got != "[1211] model not found" {
		t.Fatalf("error = %q", got)
	}
}

func TestEncryptAISecretRoundTrip(t *testing.T) {
	ciphertext, err := encryptAISecret("sk-test-secret")
	if err != nil {
		t.Fatalf("encryptAISecret error: %v", err)
	}
	plainText, err := decryptAISecret(ciphertext)
	if err != nil {
		t.Fatalf("decryptAISecret error: %v", err)
	}
	if plainText != "sk-test-secret" {
		t.Fatalf("plainText = %q", plainText)
	}
}

func TestSaveAIConfigEncryptsAPIKey(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.AIProviderConfig{}); err != nil {
		t.Fatal(err)
	}

	view, err := SaveAIConfig(db, AIConfigPayload{
		Provider:     "openai",
		BaseURL:      "https://api.openai.com/v1",
		Model:        "gpt-5-codex",
		SystemPrompt: "test prompt",
		APIKey:       "sk-test-secret",
	})
	if err != nil {
		t.Fatalf("SaveAIConfig error: %v", err)
	}
	if !view.HasAPIKey {
		t.Fatal("expected saved config to report hasApiKey")
	}
	if view.Provider != "openai" {
		t.Fatalf("provider = %q", view.Provider)
	}

	var stored model.AIProviderConfig
	if err := db.Where("name = ?", defaultAIConfigName).First(&stored).Error; err != nil {
		t.Fatalf("load stored config error: %v", err)
	}
	if strings.Contains(stored.APIKeyCiphertext, "sk-test-secret") {
		t.Fatalf("ciphertext should not contain plain API key: %s", stored.APIKeyCiphertext)
	}
	plainText, err := decryptAISecret(stored.APIKeyCiphertext)
	if err != nil {
		t.Fatalf("decrypt stored key error: %v", err)
	}
	if plainText != "sk-test-secret" {
		t.Fatalf("plainText = %q", plainText)
	}
}

func TestAIConfigEnableSwitchKeepsSingleActiveConfig(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.AIProviderConfig{}); err != nil {
		t.Fatal(err)
	}

	first, err := SaveAIConfig(db, AIConfigPayload{
		Name:     "OpenAI",
		Provider: "openai",
		BaseURL:  "https://api.openai.com/v1",
		Model:    "gpt-5-codex",
		Enabled:  true,
	})
	if err != nil {
		t.Fatalf("SaveAIConfig first error: %v", err)
	}
	second, err := SaveAIConfig(db, AIConfigPayload{
		Name:     "Zhipu",
		Provider: "zhipu",
		BaseURL:  "https://open.bigmodel.cn/api/paas/v4",
		Model:    "glm-4.5-air",
		Enabled:  true,
	})
	if err != nil {
		t.Fatalf("SaveAIConfig second error: %v", err)
	}
	if !second.Enabled {
		t.Fatal("expected second config enabled")
	}

	var configs []model.AIProviderConfig
	if err := db.Order("id asc").Find(&configs).Error; err != nil {
		t.Fatalf("load configs error: %v", err)
	}
	if len(configs) != 2 {
		t.Fatalf("configs len = %d", len(configs))
	}
	if configs[0].Enabled {
		t.Fatal("expected first config to be disabled after enabling second")
	}
	if !configs[1].Enabled {
		t.Fatal("expected second config to remain enabled")
	}

	view, err := GetAIConfig(db)
	if err != nil {
		t.Fatalf("GetAIConfig error: %v", err)
	}
	if view.ID != second.ID {
		t.Fatalf("active config id = %d, want %d", view.ID, second.ID)
	}

	_, err = SetAIConfigEnabled(db, first.ID, true)
	if err != nil {
		t.Fatalf("SetAIConfigEnabled error: %v", err)
	}
	configs = nil
	if err := db.Order("id asc").Find(&configs).Error; err != nil {
		t.Fatalf("reload configs error: %v", err)
	}
	if !configs[0].Enabled {
		t.Fatal("expected first config enabled after toggle")
	}
	if configs[1].Enabled {
		t.Fatal("expected second config disabled after toggling first on")
	}
}

func TestStreamChatWithStoredAIAndRecordPersistsAudit(t *testing.T) {
	oldClient := aiHTTPClient
	defer func() { aiHTTPClient = oldClient }()

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, "data: {\"choices\":[{\"delta\":{\"content\":\"hello back\"}}]}\n\n")
		_, _ = io.WriteString(w, "data: [DONE]\n\n")
	}))
	defer server.Close()
	aiHTTPClient = server.Client()

	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.AIProviderConfig{}, &model.AIChatRecord{}); err != nil {
		t.Fatal(err)
	}
	key, err := encryptAISecret("test-key")
	if err != nil {
		t.Fatal(err)
	}
	configRecord := model.AIProviderConfig{
		Name:             "test-ai",
		Nickname:         "助手",
		Provider:         "zhipu",
		BaseURL:          server.URL,
		Model:            "test-model",
		APIKeyCiphertext: key,
		Enabled:          true,
	}
	if err := db.Create(&configRecord).Error; err != nil {
		t.Fatal(err)
	}

	result, err := StreamChatWithStoredAIAndRecord(db, AIChatRecordContext{
		ConversationID: "general",
		Requester:      "tester",
		RequestIP:      "127.0.0.1",
	}, []AIChatMessage{{Role: "user", Content: "hello"}}, func(string) error { return nil })
	if err != nil {
		t.Fatalf("StreamChatWithStoredAIAndRecord error: %v", err)
	}
	if result.Text != "hello back" {
		t.Fatalf("result text = %q", result.Text)
	}
	var audit model.AIChatRecord
	if err := db.First(&audit).Error; err != nil {
		t.Fatal(err)
	}
	if audit.Status != "success" || audit.Question != "hello" || audit.Answer != "hello back" {
		t.Fatalf("unexpected audit: %#v", audit)
	}
	if audit.AIConfigID == nil || *audit.AIConfigID != configRecord.ID {
		t.Fatalf("audit config id = %#v, want %d", audit.AIConfigID, configRecord.ID)
	}
}

func TestStreamChatWithStoredAIAndRecordPersistsFailure(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.AIProviderConfig{}, &model.AIChatRecord{}); err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.AIProviderConfig{Name: "missing-key", Provider: "openai", Enabled: true}).Error; err != nil {
		t.Fatal(err)
	}

	_, err = StreamChatWithStoredAIAndRecord(db, AIChatRecordContext{Requester: "tester"}, []AIChatMessage{
		{Role: "user", Content: "why failed"},
	}, func(string) error { return nil })
	if err == nil {
		t.Fatal("expected missing key error")
	}
	var audit model.AIChatRecord
	if err := db.First(&audit).Error; err != nil {
		t.Fatal(err)
	}
	if audit.Status != "failed" || !strings.Contains(audit.ErrorMessage, "API Key") {
		t.Fatalf("unexpected failure audit: %#v", audit)
	}
}

func TestListAIChatRecordsFiltersConversation(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.AIChatRecord{}); err != nil {
		t.Fatal(err)
	}
	records := []model.AIChatRecord{
		{ConversationID: "project-review-1", Status: "success"},
		{ConversationID: "project-review-2", Status: "success"},
	}
	if err := db.Create(&records).Error; err != nil {
		t.Fatal(err)
	}
	result, err := ListAIChatRecords(db, 10, "project-review-2")
	if err != nil {
		t.Fatal(err)
	}
	if len(result) != 1 || result[0].ConversationID != "project-review-2" {
		t.Fatalf("unexpected filtered records: %#v", result)
	}
}
