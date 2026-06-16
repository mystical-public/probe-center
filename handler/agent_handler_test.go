package handler

import (
	"net/http"
	"strconv"
	"strings"
	"testing"
	"time"

	"probe-center/model"
	"probe-center/store"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
)

func setupAgentHandlerDB(t *testing.T) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.AgentInstance{}, &model.AgentTraceRule{}, &model.AgentTraceEvent{}); err != nil {
		t.Fatal(err)
	}
	store.DB = db
}

func TestAgentRegisterCommandsAndEvent(t *testing.T) {
	gin.SetMode(gin.TestMode)
	setupAgentHandlerDB(t)
	h := NewAgentHandler(store.DB)
	router := gin.New()
	router.POST("/agent/register", h.Register)
	router.GET("/agent/commands", h.GetCommands)
	router.POST("/agent/events", h.ReceiveEvent)
	router.PATCH("/agent/rules/:id/enabled", h.ToggleRule)
	router.GET("/agent/events", h.ListEvents)
	router.DELETE("/agent/events", h.ClearEvents)
	router.DELETE("/agent/events/:id", h.DeleteEvent)

	registerResp := performJSONRequest(router, http.MethodPost, "/agent/register", gin.H{
		"serviceName": "user-service",
		"instanceId":  "host:8080:abc",
		"environment": "dev",
		"hostName":    "host",
		"port":        "8080",
		"startedAt":   time.Now().UnixMilli(),
	})
	if registerResp.Code != http.StatusOK {
		t.Fatalf("register status = %d body=%s", registerResp.Code, registerResp.Body.String())
	}

	rule := model.AgentTraceRule{
		RuleID:        "rule-1",
		ServiceName:   "user-service",
		MatchLocation: "header",
		MatchName:     "X-Request-Id",
		MatchValue:    "abc",
		PathPattern:   "/api/**",
		Enabled:       true,
		ExpiresAt:     time.Now().Add(time.Hour).UnixMilli(),
	}
	if err := store.DB.Create(&rule).Error; err != nil {
		t.Fatal(err)
	}

	commandResp := performJSONRequest(router, http.MethodGet, "/agent/commands?serviceName=user-service&instanceId=host:8080:abc", nil)
	if commandResp.Code != http.StatusOK {
		t.Fatalf("commands status = %d body=%s", commandResp.Code, commandResp.Body.String())
	}
	if got := commandResp.Body.String(); !containsAll(got, "rule-1", "/api/**", "header", "X-Request-Id", "abc") {
		t.Fatalf("commands missing rule fields: %s", got)
	}

	toggleResp := performJSONRequest(router, http.MethodPatch, "/agent/rules/"+strconv.Itoa(int(rule.ID))+"/enabled", gin.H{"enabled": false})
	if toggleResp.Code != http.StatusOK {
		t.Fatalf("toggle status = %d body=%s", toggleResp.Code, toggleResp.Body.String())
	}
	disabledCommandResp := performJSONRequest(router, http.MethodGet, "/agent/commands?serviceName=user-service&instanceId=host:8080:abc", nil)
	if strings.Contains(disabledCommandResp.Body.String(), "rule-1") {
		t.Fatalf("disabled rule should not be returned: %s", disabledCommandResp.Body.String())
	}

	eventResp := performJSONRequest(router, http.MethodPost, "/agent/events", gin.H{
		"traceId":     "trace-1",
		"ruleId":      "rule-1",
		"serviceName": "user-service",
		"instanceId":  "host:8080:abc",
		"userId":      "10001",
		"startedAt":   time.Now().UnixMilli(),
		"durationMs":  12,
		"http": gin.H{
			"method":         "GET",
			"path":           "/api/profile",
			"status":         200,
			"requestHeaders": gin.H{"X-User-Id": "10001"},
			"parameters":     gin.H{"userId": []string{"10001"}},
			"responseBody":   `{"code":0}`,
		},
	})
	if eventResp.Code != http.StatusOK {
		t.Fatalf("event status = %d body=%s", eventResp.Code, eventResp.Body.String())
	}
	var count int64
	store.DB.Model(&model.AgentTraceEvent{}).Where("trace_id = ?", "trace-1").Count(&count)
	if count != 1 {
		t.Fatalf("event count = %d, want 1", count)
	}

	traceResp := performJSONRequest(router, http.MethodGet, "/agent/events?traceId=trace-1", nil)
	if traceResp.Code != http.StatusOK {
		t.Fatalf("trace events status = %d body=%s", traceResp.Code, traceResp.Body.String())
	}
	if got := traceResp.Body.String(); !containsAll(got, "trace-1", "/api/profile") {
		t.Fatalf("trace events missing fields: %s", got)
	}
}

func TestAgentDeleteEvents(t *testing.T) {
	gin.SetMode(gin.TestMode)
	setupAgentHandlerDB(t)
	h := NewAgentHandler(store.DB)
	router := gin.New()
	router.DELETE("/agent/events", h.ClearEvents)
	router.DELETE("/agent/events/:id", h.DeleteEvent)

	events := []model.AgentTraceEvent{
		{TraceID: "trace-1", RuleID: "rule-a", ServiceName: "svc", Method: "GET", Path: "/a"},
		{TraceID: "trace-2", RuleID: "rule-a", ServiceName: "svc", Method: "POST", Path: "/b"},
		{TraceID: "trace-3", RuleID: "rule-b", ServiceName: "svc", Method: "GET", Path: "/c"},
	}
	for _, event := range events {
		if err := store.DB.Create(&event).Error; err != nil {
			t.Fatal(err)
		}
	}

	clearResp := performJSONRequest(router, http.MethodDelete, "/agent/events?ruleId=rule-a", nil)
	if clearResp.Code != http.StatusOK {
		t.Fatalf("clear events status = %d body=%s", clearResp.Code, clearResp.Body.String())
	}

	var count int64
	store.DB.Model(&model.AgentTraceEvent{}).Count(&count)
	if count != 1 {
		t.Fatalf("remaining event count = %d, want 1", count)
	}

	var remaining model.AgentTraceEvent
	if err := store.DB.First(&remaining).Error; err != nil {
		t.Fatal(err)
	}
	deleteResp := performJSONRequest(router, http.MethodDelete, "/agent/events/"+strconv.Itoa(int(remaining.ID)), nil)
	if deleteResp.Code != http.StatusOK {
		t.Fatalf("delete event status = %d body=%s", deleteResp.Code, deleteResp.Body.String())
	}

	missingResp := performJSONRequest(router, http.MethodDelete, "/agent/events/"+strconv.Itoa(int(remaining.ID)), nil)
	if missingResp.Code != http.StatusNotFound {
		t.Fatalf("missing event status = %d body=%s", missingResp.Code, missingResp.Body.String())
	}
}

func TestAgentCommandsRefreshLastSeenAt(t *testing.T) {
	gin.SetMode(gin.TestMode)
	setupAgentHandlerDB(t)
	h := NewAgentHandler(store.DB)
	router := gin.New()
	router.GET("/agent/commands", h.GetCommands)

	instance := model.AgentInstance{
		ServiceName: "user-service",
		InstanceID:  "host:8080:abc",
		LastSeenAt:  time.Now().Add(-10 * time.Minute),
	}
	if err := store.DB.Create(&instance).Error; err != nil {
		t.Fatal(err)
	}
	before := instance.LastSeenAt

	resp := performJSONRequest(router, http.MethodGet, "/agent/commands?serviceName=user-service&instanceId=host:8080:abc", nil)
	if resp.Code != http.StatusOK {
		t.Fatalf("commands status = %d body=%s", resp.Code, resp.Body.String())
	}

	var refreshed model.AgentInstance
	if err := store.DB.First(&refreshed, instance.ID).Error; err != nil {
		t.Fatal(err)
	}
	if !refreshed.LastSeenAt.After(before) {
		t.Fatalf("expected lastSeenAt to refresh, before=%v after=%v", before, refreshed.LastSeenAt)
	}
}

func TestAgentDeleteStaleInstances(t *testing.T) {
	setupAgentHandlerDB(t)
	h := NewAgentHandler(store.DB)

	items := []model.AgentInstance{
		{ServiceName: "svc", InstanceID: "old-1", LastSeenAt: time.Now().Add(-11 * time.Minute)},
		{ServiceName: "svc", InstanceID: "old-2", LastSeenAt: time.Now().Add(-6 * time.Minute)},
		{ServiceName: "svc", InstanceID: "fresh-1", LastSeenAt: time.Now().Add(-2 * time.Minute)},
	}
	for _, item := range items {
		if err := store.DB.Create(&item).Error; err != nil {
			t.Fatal(err)
		}
	}

	deleted, err := h.DeleteStaleInstances(5 * time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	if deleted != 2 {
		t.Fatalf("deleted stale instances = %d, want 2", deleted)
	}

	var remaining []model.AgentInstance
	if err := store.DB.Order("instance_id asc").Find(&remaining).Error; err != nil {
		t.Fatal(err)
	}
	if len(remaining) != 1 || remaining[0].InstanceID != "fresh-1" {
		t.Fatalf("unexpected remaining instances: %#v", remaining)
	}
}

func containsAll(text string, values ...string) bool {
	for _, value := range values {
		if !strings.Contains(text, value) {
			return false
		}
	}
	return true
}
