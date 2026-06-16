package handler

import (
	"encoding/json"
	"net/http"
	"testing"

	"probe-center/model"
	"probe-center/store"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
)

func setupDBConnectionHandlerDB(t *testing.T) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.DBConnection{}); err != nil {
		t.Fatal(err)
	}
	store.DB = db
}

func TestBuildDBConnectionFromReqPreservesEnvironment(t *testing.T) {
	conn, err := buildDBConnectionFromReq(dbConnectionReq{
		ServiceID:   1,
		Environment: "test",
		Name:        "sample-db",
		DBType:      "mysql",
		Host:        "127.0.0.1",
		Port:        3306,
	})
	if err != nil {
		t.Fatalf("expected request to be valid, got error: %v", err)
	}
	if conn.Environment != "test" {
		t.Fatalf("environment = %q, want test", conn.Environment)
	}
}

func TestBuildDBConnectionFromReqAllowsRedisSentinelWithoutHostPort(t *testing.T) {
	conn, err := buildDBConnectionFromReq(dbConnectionReq{
		ServiceID:   1,
		Environment: "test",
		Name:        "sample-sentinel",
		DBType:      "redis",
		Mode:        "sentinel",
		Addresses:   "cache-a.example.test:26379,cache-b.example.test:26379",
		MasterName:  "primary",
		Database:    "1",
	})
	if err != nil {
		t.Fatalf("expected sentinel request to be valid, got error: %v", err)
	}
	if conn.Mode != "sentinel" {
		t.Fatalf("mode = %q, want sentinel", conn.Mode)
	}
	if conn.Host != "" || conn.Port != 0 {
		t.Fatalf("expected sentinel connection not to require host/port, got host=%q port=%d", conn.Host, conn.Port)
	}
}

func TestBuildDBConnectionFromReqRejectsRedisSentinelWithoutMasterName(t *testing.T) {
	_, err := buildDBConnectionFromReq(dbConnectionReq{
		ServiceID:   1,
		Environment: "test",
		Name:        "sample-sentinel",
		DBType:      "redis",
		Mode:        "sentinel",
		Addresses:   "cache-a.example.test:26379",
	})
	if err == nil {
		t.Fatal("expected sentinel request without masterName to be invalid")
	}
}

func TestBuildDBConnectionFromReqRejectsRedisClusterWithoutAddresses(t *testing.T) {
	_, err := buildDBConnectionFromReq(dbConnectionReq{
		ServiceID:   1,
		Environment: "test",
		Name:        "sample-cluster",
		DBType:      "redis",
		Mode:        "cluster",
	})
	if err == nil {
		t.Fatal("expected cluster request without addresses to be invalid")
	}
}

func TestBuildDBConnectionFromReqAcceptsRedisSentinelYamlLikeInput(t *testing.T) {
	conn, err := buildDBConnectionFromReq(dbConnectionReq{
		ServiceID:   1,
		Environment: "test",
		Name:        "sample-sentinel",
		DBType:      "redis",
		Mode:        "sentinel",
		MasterName:  "master: primary",
		Addresses:   "nodes: redis-primary.example.test:26379,redis-replica-a.example.test:26379,redis-replica-b.example.test:26379",
	})
	if err != nil {
		t.Fatalf("expected yaml-like sentinel request to be valid, got error: %v", err)
	}
	if conn.MasterName != "primary" {
		t.Fatalf("masterName = %q", conn.MasterName)
	}
	if conn.Addresses != "redis-primary.example.test:26379,redis-replica-a.example.test:26379,redis-replica-b.example.test:26379" {
		t.Fatalf("addresses = %q", conn.Addresses)
	}
}

func TestListDBConnectionsFiltersByEnvironment(t *testing.T) {
	gin.SetMode(gin.TestMode)
	setupDBConnectionHandlerDB(t)
	h := NewDBConnectionHandler(store.DB)
	router := gin.New()
	router.GET("/db-connections", h.List)

	items := []model.DBConnection{
		{ServiceID: 1, Environment: "test", Name: "sample-db", DBType: "mysql", Host: "127.0.0.1", Port: 3306},
		{ServiceID: 1, Environment: "staging", Name: "sample-db", DBType: "mysql", Host: "db.example.test", Port: 3306},
		{ServiceID: 2, Environment: "test", Name: "sample-cache", DBType: "redis", Host: "127.0.0.1", Port: 6379},
	}
	for _, item := range items {
		if err := store.DB.Create(&item).Error; err != nil {
			t.Fatal(err)
		}
	}

	resp := performJSONRequest(router, http.MethodGet, "/db-connections?serviceId=1&environment=test", nil)
	if resp.Code != http.StatusOK {
		t.Fatalf("list status = %d body=%s", resp.Code, resp.Body.String())
	}

	var got []model.DBConnection
	if err := json.Unmarshal(resp.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 {
		t.Fatalf("list count = %d, want 1", len(got))
	}
	if got[0].Environment != "test" || got[0].ServiceID != 1 {
		t.Fatalf("unexpected row: %#v", got[0])
	}
}
