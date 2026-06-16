package model

import "time"

type TestUser struct {
	ID          uint      `json:"id" gorm:"primaryKey"`
	ServiceID   uint      `json:"serviceId" gorm:"index;not null"`
	Name        string    `json:"name" gorm:"type:varchar(255);not null"`
	Description string    `json:"description" gorm:"type:text"`
	Headers     string    `json:"headers" gorm:"type:text"`
	Params      string    `json:"params" gorm:"type:text"`
	Created     time.Time `json:"created" gorm:"autoCreateTime"`
	Updated     time.Time `json:"updated" gorm:"autoUpdateTime"`
}

func (TestUser) TableName() string { return "test_user" }

type TestCase struct {
	ID          uint      `json:"id" gorm:"primaryKey"`
	ServiceID   uint      `json:"serviceId" gorm:"index;not null"`
	ApiID       uint      `json:"apiId" gorm:"index;not null"`
	TestUserID  uint      `json:"testUserId" gorm:"index"`
	Name        string    `json:"name" gorm:"type:varchar(255);not null"`
	Description string    `json:"description" gorm:"type:text"`
	ParamValues string    `json:"paramValues" gorm:"type:longtext"`
	Assertions  string    `json:"assertions" gorm:"type:text"`
	Created     time.Time `json:"created" gorm:"autoCreateTime"`
	Updated     time.Time `json:"updated" gorm:"autoUpdateTime"`
}

func (TestCase) TableName() string { return "test_case" }

type TestChain struct {
	ID          uint      `json:"id" gorm:"primaryKey"`
	ServiceID   uint      `json:"serviceId" gorm:"index;not null"`
	Name        string    `json:"name" gorm:"type:varchar(255);not null"`
	Description string    `json:"description" gorm:"type:text"`
	Created     time.Time `json:"created" gorm:"autoCreateTime"`
	Updated     time.Time `json:"updated" gorm:"autoUpdateTime"`
}

func (TestChain) TableName() string { return "test_chain" }

type TestChainStep struct {
	ID          uint   `json:"id" gorm:"primaryKey"`
	ChainID     uint   `json:"chainId" gorm:"index;not null"`
	TestCaseID  uint   `json:"testCaseId" gorm:"not null"`
	StepOrder   int    `json:"stepOrder" gorm:"not null"`
	VarExtract  string `json:"varExtract" gorm:"type:text"`
	VarMapping  string `json:"varMapping" gorm:"type:text"`
	Description string `json:"description" gorm:"type:varchar(500)"`
}

func (TestChainStep) TableName() string { return "test_chain_step" }

type TestExecution struct {
	ID           uint      `json:"id" gorm:"primaryKey"`
	TestCaseID   uint      `json:"testCaseId" gorm:"index"`
	TestChainID  uint      `json:"testChainId" gorm:"index"`
	Status       string    `json:"status" gorm:"type:varchar(50)"`
	RequestData  string    `json:"requestData" gorm:"type:longtext"`
	ResponseData string    `json:"responseData" gorm:"type:longtext"`
	StatusCode   int       `json:"statusCode"`
	Duration     int64     `json:"duration"`
	ErrorMsg     string    `json:"errorMsg" gorm:"type:text"`
	AssertResult string    `json:"assertResult" gorm:"type:text"`
	Created      time.Time `json:"created" gorm:"autoCreateTime"`
}

func (TestExecution) TableName() string { return "test_execution" }

type TestFlow struct {
	ID          uint      `json:"id" gorm:"primaryKey"`
	ServiceID   uint      `json:"serviceId" gorm:"index;not null"`
	FolderID    *uint     `json:"folderId" gorm:"index"`
	Name        string    `json:"name" gorm:"type:varchar(255);not null"`
	Description string    `json:"description" gorm:"type:text"`
	Created     time.Time `json:"created" gorm:"autoCreateTime"`
	Updated     time.Time `json:"updated" gorm:"autoUpdateTime"`
}

func (TestFlow) TableName() string { return "test_flow" }

type TestFlowFolder struct {
	ID        uint      `json:"id" gorm:"primaryKey"`
	ServiceID uint      `json:"serviceId" gorm:"index;not null"`
	ParentID  *uint     `json:"parentId" gorm:"index"`
	Name      string    `json:"name" gorm:"type:varchar(255);not null"`
	SortOrder int       `json:"sortOrder" gorm:"index"`
	Created   time.Time `json:"created" gorm:"autoCreateTime"`
	Updated   time.Time `json:"updated" gorm:"autoUpdateTime"`
}

func (TestFlowFolder) TableName() string { return "test_flow_folder" }

type FlowNode struct {
	ID            uint   `json:"id" gorm:"primaryKey"`
	FlowID        uint   `json:"flowId" gorm:"index:idx_flow_sort;uniqueIndex:idx_flow_nodekey;not null"`
	ServiceID     uint   `json:"serviceId" gorm:"index"`
	NodeKey       string `json:"nodeKey" gorm:"type:varchar(50);uniqueIndex:idx_flow_nodekey;not null"`
	Type          string `json:"type" gorm:"type:varchar(20);not null"`
	SortOrder     int    `json:"sortOrder" gorm:"index:idx_flow_sort;not null"`
	ApiID         *uint  `json:"apiId" gorm:"index"`
	ApiUrl        string `json:"apiUrl" gorm:"type:varchar(500)"`
	HttpMethod    string `json:"httpMethod" gorm:"type:varchar(20)"`
	ParamValues   string `json:"paramValues" gorm:"type:longtext"`
	Assertions    string `json:"assertions" gorm:"type:text"`
	VarExtract    string `json:"varExtract" gorm:"type:text"`
	AutoVarOutput bool   `json:"autoVarOutput" gorm:"default:false"`
	VarMapping    string `json:"varMapping" gorm:"type:text"`
	TestUserID    uint   `json:"testUserId"`
	UserName      string `json:"userName" gorm:"type:varchar(255)"`
	UserAlias     string `json:"userAlias" gorm:"type:varchar(120)"`
	VarGroup      string `json:"varGroup" gorm:"type:varchar(120)"`
	Description   string `json:"description" gorm:"type:varchar(500)"`
	Condition     string `json:"condition" gorm:"type:text"`
	VarCompute    string `json:"varCompute" gorm:"type:longtext"`
	JoinPolicy    string `json:"joinPolicy" gorm:"type:varchar(20);default:'anyParent'"`
	ExecutionMode string `json:"executionMode" gorm:"type:varchar(20);default:'oncePerPath'"`
	PosX          int    `json:"posX"`
	PosY          int    `json:"posY"`
	LastStatus    string `json:"lastStatus" gorm:"type:varchar(20)"`
	LastResult    string `json:"lastResult" gorm:"type:longtext"`
}

func (FlowNode) TableName() string { return "test_flow_node" }

type FlowEdge struct {
	ID        uint   `json:"id" gorm:"primaryKey"`
	FlowID    uint   `json:"flowId" gorm:"index:idx_flow_edge;uniqueIndex:idx_edge_unique;not null"`
	FromKey   string `json:"fromKey" gorm:"type:varchar(50);uniqueIndex:idx_edge_unique;not null"`
	ToKey     string `json:"toKey" gorm:"type:varchar(50);uniqueIndex:idx_edge_unique;not null"`
	EdgeType  string `json:"edgeType" gorm:"type:varchar(20);uniqueIndex:idx_edge_unique;not null"`
	Condition string `json:"condition" gorm:"type:text"`
	Weight    int    `json:"weight" gorm:"default:100"`
}

func (FlowEdge) TableName() string { return "test_flow_edge" }

type LoadTest struct {
	ID          uint       `json:"id" gorm:"primaryKey"`
	ServiceID   uint       `json:"serviceId" gorm:"index;not null"`
	TestCaseID  uint       `json:"testCaseId" gorm:"index"`
	TestChainID uint       `json:"testChainId" gorm:"index"`
	Name        string     `json:"name" gorm:"type:varchar(255);not null"`
	Concurrency int        `json:"concurrency"`
	Duration    int        `json:"duration"`
	TotalReqs   int        `json:"totalReqs"`
	Status      string     `json:"status" gorm:"type:varchar(50)"`
	Created     time.Time  `json:"created" gorm:"autoCreateTime"`
	Started     *time.Time `json:"started"`
	Finished    *time.Time `json:"finished"`
}

func (LoadTest) TableName() string { return "load_task" }

type LoadTestResult struct {
	ID              uint    `json:"id" gorm:"primaryKey"`
	LoadTestID      uint    `json:"loadTestId" gorm:"uniqueIndex;not null"`
	TotalRequests   int     `json:"totalRequests"`
	SuccessRequests int     `json:"successRequests"`
	FailedRequests  int     `json:"failedRequests"`
	AvgDuration     float64 `json:"avgDuration"`
	MinDuration     int64   `json:"minDuration"`
	MaxDuration     int64   `json:"maxDuration"`
	P50Duration     int64   `json:"p50Duration"`
	P90Duration     int64   `json:"p90Duration"`
	P95Duration     int64   `json:"p95Duration"`
	P99Duration     int64   `json:"p99Duration"`
	QPS             float64 `json:"qps"`
	ErrorRate       float64 `json:"errorRate"`
	StatusCodeDist  string  `json:"statusCodeDist" gorm:"type:text"`
}

func (LoadTestResult) TableName() string { return "load_result" }
