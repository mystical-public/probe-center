package handler

import (
	"net/http"
	"strings"
	"testing"

	"probe-center/model"
	"probe-center/store"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
)

func setupAIHandlerDB(t *testing.T) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.AIProviderConfig{}, &model.AIChatRecord{}); err != nil {
		t.Fatal(err)
	}
	store.DB = db
}

func TestChatWithAIRequiresStoredKey(t *testing.T) {
	gin.SetMode(gin.TestMode)
	setupAIHandlerDB(t)
	router := gin.New()
	router.POST("/ai/chat", ChatWithAI)

	resp := performJSONRequest(router, http.MethodPost, "/ai/chat", gin.H{
		"messages": []gin.H{
			{"role": "user", "content": "hello"},
		},
	})
	if resp.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", resp.Code, resp.Body.String())
	}
	if !strings.Contains(resp.Body.String(), "AI API Key is not configured") {
		t.Fatalf("unexpected body: %s", resp.Body.String())
	}
}

func TestChatWithAIRequiresMessages(t *testing.T) {
	gin.SetMode(gin.TestMode)
	setupAIHandlerDB(t)
	router := gin.New()
	router.POST("/ai/chat", ChatWithAI)

	resp := performJSONRequest(router, http.MethodPost, "/ai/chat", gin.H{})
	if resp.Code != http.StatusBadRequest {
		t.Fatalf("status = %d body=%s", resp.Code, resp.Body.String())
	}
	if !strings.Contains(resp.Body.String(), "at least one message is required") {
		t.Fatalf("unexpected body: %s", resp.Body.String())
	}
}
