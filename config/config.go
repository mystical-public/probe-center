package config

import (
	"encoding/json"
	"os"
	"time"
)

type Config struct {
	Port  string    `json:"port"`
	DB    DBConf    `json:"db"`
	Auth  AuthConf  `json:"auth"`
	Alert AlertConf `json:"alert"`
	Agent AgentConf `json:"agent"`
	AI    AIConf    `json:"ai"`
	Code  CodeConf  `json:"code"`
}

type AuthConf struct {
	Enabled              bool   `json:"enabled"`
	Token                string `json:"token"`
	DefaultAdminUsername string `json:"defaultAdminUsername"`
	DefaultAdminPassword string `json:"defaultAdminPassword"`
	SessionHours         int    `json:"sessionHours"`
}

type AlertConf struct {
	Enabled    bool   `json:"enabled"`
	WebhookURL string `json:"webhookUrl"`
	TimeoutSec int    `json:"timeoutSec"`
}

type AgentConf struct {
	InstanceTTLSeconds     int `json:"instanceTtlSeconds"`
	CleanupIntervalSeconds int `json:"cleanupIntervalSeconds"`
}

type AIConf struct {
	EncryptionKey string `json:"encryptionKey"`
}

type CodeConf struct {
	WorkspaceRoot string `json:"workspaceRoot"`
}

func (c AgentConf) InstanceTTL() time.Duration {
	seconds := c.InstanceTTLSeconds
	if seconds <= 0 {
		seconds = 300
	}
	return time.Duration(seconds) * time.Second
}

func (c AgentConf) CleanupInterval() time.Duration {
	seconds := c.CleanupIntervalSeconds
	if seconds <= 0 {
		seconds = 60
	}
	return time.Duration(seconds) * time.Second
}

type DBConf struct {
	Driver string `json:"driver"` // sqlite 或 mysql
	DSN    string `json:"dsn"`    // sqlite: 文件路径; mysql: user:pass@tcp(host:port)/dbname?charset=utf8mb4&parseTime=True&loc=Local
}

var C = Config{
	Port: ":8081",
	DB: DBConf{
		Driver: "sqlite",
		DSN:    "data/probe-center.db",
	},
	Auth: AuthConf{
		Enabled:              true,
		Token:                "",
		DefaultAdminUsername: "admin",
		DefaultAdminPassword: "",
		SessionHours:         168,
	},
	Alert: AlertConf{
		Enabled:    false,
		WebhookURL: "",
		TimeoutSec: 3,
	},
	Agent: AgentConf{
		InstanceTTLSeconds:     300,
		CleanupIntervalSeconds: 60,
	},
	AI: AIConf{
		EncryptionKey: "",
	},
	Code: CodeConf{
		WorkspaceRoot: "data/workspaces",
	},
}

func Load(path string) error {
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	return json.NewDecoder(f).Decode(&C)
}
