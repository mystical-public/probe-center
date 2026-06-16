package model

import "time"

type AgentInstance struct {
	ID          uint      `json:"id" gorm:"primaryKey"`
	ServiceName string    `json:"serviceName" gorm:"type:varchar(255);index:idx_agent_instance,unique;not null"`
	InstanceID  string    `json:"instanceId" gorm:"type:varchar(500);index:idx_agent_instance,unique;not null"`
	Environment string    `json:"environment" gorm:"type:varchar(100)"`
	HostName    string    `json:"hostName" gorm:"type:varchar(255)"`
	Port        string    `json:"port" gorm:"type:varchar(50)"`
	StartedAt   int64     `json:"startedAt"`
	LastSeenAt  time.Time `json:"lastSeenAt" gorm:"index"`
	Created     time.Time `json:"created" gorm:"autoCreateTime"`
	Updated     time.Time `json:"updated" gorm:"autoUpdateTime"`
}

func (AgentInstance) TableName() string { return "agent_instance" }

type AgentTraceRule struct {
	ID            uint      `json:"id" gorm:"primaryKey"`
	RuleID        string    `json:"ruleId" gorm:"type:varchar(100);uniqueIndex;not null"`
	ServiceName   string    `json:"serviceName" gorm:"type:varchar(255);index;not null"`
	InstanceID    string    `json:"instanceId" gorm:"type:varchar(500);index"`
	UserID        string    `json:"userId" gorm:"type:varchar(255);index"`
	DeviceID      string    `json:"deviceId" gorm:"type:varchar(255);index"`
	MatchLocation string    `json:"matchLocation" gorm:"type:varchar(20);index"`
	MatchName     string    `json:"matchName" gorm:"type:varchar(255);index"`
	MatchValue    string    `json:"matchValue" gorm:"type:text"`
	PathPattern   string    `json:"pathPattern" gorm:"type:varchar(500)"`
	Enabled       bool      `json:"enabled" gorm:"index"`
	ExpiresAt     int64     `json:"expiresAt" gorm:"index"`
	Description   string    `json:"description" gorm:"type:varchar(500)"`
	Created       time.Time `json:"created" gorm:"autoCreateTime"`
	Updated       time.Time `json:"updated" gorm:"autoUpdateTime"`
}

func (AgentTraceRule) TableName() string { return "agent_trace_rule" }

type AgentTraceEvent struct {
	ID              uint      `json:"id" gorm:"primaryKey"`
	TraceID         string    `json:"traceId" gorm:"type:varchar(100);index"`
	RuleID          string    `json:"ruleId" gorm:"type:varchar(100);index"`
	ServiceName     string    `json:"serviceName" gorm:"type:varchar(255);index"`
	InstanceID      string    `json:"instanceId" gorm:"type:varchar(500);index"`
	Environment     string    `json:"environment" gorm:"type:varchar(100)"`
	UserID          string    `json:"userId" gorm:"type:varchar(255);index"`
	DeviceID        string    `json:"deviceId" gorm:"type:varchar(255);index"`
	StartedAt       int64     `json:"startedAt" gorm:"index"`
	DurationMs      int64     `json:"durationMs"`
	Method          string    `json:"method" gorm:"type:varchar(20)"`
	Path            string    `json:"path" gorm:"type:varchar(500);index"`
	Query           string    `json:"query" gorm:"type:text"`
	Status          int       `json:"status" gorm:"index"`
	RequestHeaders  string    `json:"requestHeaders" gorm:"type:longtext"`
	Parameters      string    `json:"parameters" gorm:"type:longtext"`
	RequestBody     string    `json:"requestBody" gorm:"type:longtext"`
	ResponseHeaders string    `json:"responseHeaders" gorm:"type:longtext"`
	ResponseBody    string    `json:"responseBody" gorm:"type:longtext"`
	Spans           string    `json:"spans" gorm:"type:longtext"`
	Created         time.Time `json:"created" gorm:"autoCreateTime;index"`
}

func (AgentTraceEvent) TableName() string { return "agent_trace_event" }
