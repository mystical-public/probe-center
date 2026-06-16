package model

import "time"

type User struct {
	ID           uint      `json:"id" gorm:"primaryKey"`
	Username     string    `json:"username" gorm:"type:varchar(100);uniqueIndex;not null"`
	PasswordHash string    `json:"-" gorm:"type:varchar(255);not null"`
	Role         string    `json:"role" gorm:"type:varchar(20);index;not null;default:'user'"`
	Enabled      bool      `json:"enabled" gorm:"default:true;index"`
	Created      time.Time `json:"created" gorm:"autoCreateTime"`
	Updated      time.Time `json:"updated" gorm:"autoUpdateTime"`
}

func (User) TableName() string { return "auth_user" }

type UserSession struct {
	ID        uint      `json:"id" gorm:"primaryKey"`
	UserID    uint      `json:"userId" gorm:"index;not null"`
	TokenHash string    `json:"-" gorm:"type:varchar(64);uniqueIndex;not null"`
	ExpiresAt time.Time `json:"expiresAt" gorm:"index;not null"`
	Created   time.Time `json:"created" gorm:"autoCreateTime"`
}

func (UserSession) TableName() string { return "auth_session" }

type UserService struct {
	ID        uint      `json:"id" gorm:"primaryKey"`
	UserID    uint      `json:"userId" gorm:"uniqueIndex:idx_user_service;not null"`
	ServiceID uint      `json:"serviceId" gorm:"uniqueIndex:idx_user_service;not null"`
	Created   time.Time `json:"created" gorm:"autoCreateTime"`
}

func (UserService) TableName() string { return "auth_user_service" }

type ServiceEnvironment struct {
	Name    string `json:"name"`
	BaseURL string `json:"baseUrl"`
}

type Service struct {
	ID             uint                 `json:"id" gorm:"primaryKey"`
	Name           string               `json:"name" gorm:"type:varchar(255);uniqueIndex;not null"`
	BaseURL        string               `json:"baseUrl" gorm:"type:varchar(500)"`
	SwaggerBaseURL string               `json:"swaggerBaseUrl" gorm:"type:varchar(500)"`
	TestBaseURL    string               `json:"testBaseUrl" gorm:"type:varchar(500)"`
	AIPrompt       string               `json:"aiPrompt" gorm:"type:longtext"`
	Environments   []ServiceEnvironment `json:"environments" gorm:"serializer:json;type:longtext"`
	Created        time.Time            `json:"created" gorm:"autoCreateTime"`
}

func (Service) TableName() string { return "svc_service" }

type ServiceGitConfig struct {
	ID                 uint      `json:"id" gorm:"primaryKey"`
	ServiceID          uint      `json:"serviceId" gorm:"uniqueIndex;not null"`
	RepositoryURL      string    `json:"repositoryUrl" gorm:"type:varchar(1000)"`
	Username           string    `json:"username" gorm:"type:varchar(255)"`
	PasswordCiphertext string    `json:"-" gorm:"type:longtext"`
	DefaultBranch      string    `json:"defaultBranch" gorm:"type:varchar(255)"`
	Created            time.Time `json:"created" gorm:"autoCreateTime"`
	Updated            time.Time `json:"updated" gorm:"autoUpdateTime"`
}

func (ServiceGitConfig) TableName() string { return "service_git_config" }

type Version struct {
	ID        uint      `json:"id" gorm:"primaryKey"`
	ServiceID uint      `json:"serviceId" gorm:"index;not null"`
	Tag       string    `json:"tag" gorm:"type:varchar(100)"`
	Snapshot  string    `json:"snapshot" gorm:"type:longtext"`
	ApiCount  int       `json:"apiCount"`
	Created   time.Time `json:"created" gorm:"autoCreateTime"`
}

func (Version) TableName() string { return "svc_version" }

type ApiIdentity struct {
	ID              uint      `json:"id" gorm:"primaryKey"`
	ServiceID       uint      `json:"serviceId" gorm:"uniqueIndex:idx_svc_url_method;not null"`
	URL             string    `json:"url" gorm:"type:varchar(500);uniqueIndex:idx_svc_url_method;not null"`
	HttpMethod      string    `json:"httpMethod" gorm:"type:varchar(20);uniqueIndex:idx_svc_url_method;not null"`
	Alias           string    `json:"alias" gorm:"type:varchar(255)"`
	Description     string    `json:"description" gorm:"type:text"`
	SignEnabled     bool      `json:"signEnabled"`
	SignAlgorithmID *uint     `json:"signAlgorithmId"`
	SignParams      string    `json:"signParams" gorm:"type:text"`
	SignHeaderName  string    `json:"signHeaderName" gorm:"type:varchar(100)"`
	SignSort        bool      `json:"signSort"`
	SignScriptID    *uint     `json:"signScriptId"`
	SignFieldMode   string    `json:"signFieldMode" gorm:"type:varchar(20);default:'all'"`
	SignFieldConfig string    `json:"signFieldConfig" gorm:"type:longtext"`
	SignTargetType  string    `json:"signTargetType" gorm:"type:varchar(20);default:'header'"`
	SignTargetField string    `json:"signTargetField" gorm:"type:varchar(255);default:'X-Sign'"`
	Created         time.Time `json:"created" gorm:"autoCreateTime"`
	Updated         time.Time `json:"updated" gorm:"autoUpdateTime"`
}

func (ApiIdentity) TableName() string { return "api_identity" }

type ApiRecord struct {
	ID            uint   `json:"id" gorm:"primaryKey"`
	VersionID     uint   `json:"versionId" gorm:"index;not null"`
	ApiIdentityID uint   `json:"apiIdentityId" gorm:"index;not null"`
	ServiceID     uint   `json:"serviceId" gorm:"index;not null"`
	URL           string `json:"url" gorm:"type:varchar(500);not null"`
	HttpMethod    string `json:"httpMethod" gorm:"type:varchar(20)"`
	Controller    string `json:"controller" gorm:"type:varchar(255)"`
	MethodName    string `json:"methodName" gorm:"type:varchar(255)"`
	Deprecated    bool   `json:"deprecated"`
	Produces      string `json:"produces" gorm:"type:varchar(255)"`
	Consumes      string `json:"consumes" gorm:"type:varchar(255)"`
	ReturnType    string `json:"returnType" gorm:"type:varchar(255)"`
	ParamsJSON    string `json:"paramsJson" gorm:"type:longtext"`
	ReturnJSON    string `json:"returnJson" gorm:"type:longtext"`
	BodyJSON      string `json:"bodyJson" gorm:"type:longtext"`
}

func (ApiRecord) TableName() string { return "api_record" }

type BaseParam struct {
	ID        uint   `json:"id" gorm:"primaryKey"`
	ServiceID uint   `json:"serviceId" gorm:"index;not null"`
	Name      string `json:"name" gorm:"type:varchar(255);not null"`
	Type      string `json:"type" gorm:"type:varchar(50)"`
	ParamType string `json:"paramType" gorm:"type:varchar(50)"`
	Required  bool   `json:"required"`
	Example   string `json:"example" gorm:"type:varchar(500)"`
	Desc      string `json:"desc" gorm:"type:varchar(500)"`
}

func (BaseParam) TableName() string { return "api_param" }

type DBConnection struct {
	ID          uint      `json:"id" gorm:"primaryKey"`
	ServiceID   uint      `json:"serviceId" gorm:"index;not null"`
	Environment string    `json:"environment" gorm:"type:varchar(100);index"`
	Name        string    `json:"name" gorm:"type:varchar(255);not null"`
	DBType      string    `json:"dbType" gorm:"type:varchar(20);index;not null"`
	Host        string    `json:"host" gorm:"type:varchar(255)"`
	Port        int       `json:"port"`
	Mode        string    `json:"mode" gorm:"type:varchar(50)"`
	Addresses   string    `json:"addresses" gorm:"type:text"`
	MasterName  string    `json:"masterName" gorm:"type:varchar(255)"`
	Database    string    `json:"database" gorm:"type:varchar(255)"`
	Username    string    `json:"username" gorm:"type:varchar(255)"`
	Password    string    `json:"password" gorm:"type:text"`
	Readonly    bool      `json:"readonly" gorm:"default:true"`
	Description string    `json:"description" gorm:"type:varchar(500)"`
	Created     time.Time `json:"created" gorm:"autoCreateTime"`
	Updated     time.Time `json:"updated" gorm:"autoUpdateTime"`
}

func (DBConnection) TableName() string { return "db_connection" }

type AIProviderConfig struct {
	ID               uint      `json:"id" gorm:"primaryKey"`
	Name             string    `json:"name" gorm:"type:varchar(100)"`
	Nickname         string    `json:"nickname" gorm:"type:varchar(100)"`
	Remark           string    `json:"remark" gorm:"type:varchar(500)"`
	Provider         string    `json:"provider" gorm:"type:varchar(50)"`
	BaseURL          string    `json:"baseUrl" gorm:"type:varchar(500)"`
	Model            string    `json:"model" gorm:"type:varchar(100)"`
	SystemPrompt     string    `json:"systemPrompt" gorm:"type:longtext"`
	APIKeyCiphertext string    `json:"-" gorm:"type:longtext"`
	Enabled          bool      `json:"enabled" gorm:"default:false;index"`
	Created          time.Time `json:"created" gorm:"autoCreateTime"`
	Updated          time.Time `json:"updated" gorm:"autoUpdateTime"`
}

func (AIProviderConfig) TableName() string { return "ai_provider_config" }

type AIChatRecord struct {
	ID             uint       `json:"id" gorm:"primaryKey"`
	ConversationID string     `json:"conversationId" gorm:"type:varchar(100);index;not null"`
	Requester      string     `json:"requester" gorm:"type:varchar(255);index"`
	RequestIP      string     `json:"requestIp" gorm:"type:varchar(100);index"`
	AIConfigID     *uint      `json:"aiConfigId" gorm:"index"`
	AIConfigName   string     `json:"aiConfigName" gorm:"type:varchar(100);index"`
	AINickname     string     `json:"aiNickname" gorm:"type:varchar(100)"`
	Provider       string     `json:"provider" gorm:"type:varchar(50);index"`
	Model          string     `json:"model" gorm:"type:varchar(100);index"`
	Question       string     `json:"question" gorm:"type:longtext"`
	Answer         string     `json:"answer" gorm:"type:longtext"`
	MessagesJSON   string     `json:"messagesJson" gorm:"type:longtext"`
	Status         string     `json:"status" gorm:"type:varchar(30);index;not null"`
	ErrorMessage   string     `json:"errorMessage" gorm:"type:text"`
	DurationMS     int64      `json:"durationMs"`
	FinishedAt     *time.Time `json:"finishedAt"`
	Created        time.Time  `json:"created" gorm:"autoCreateTime;index"`
	Updated        time.Time  `json:"updated" gorm:"autoUpdateTime"`
}

func (AIChatRecord) TableName() string { return "ai_chat_record" }

type SignAlgorithm struct {
	ID          uint      `json:"id" gorm:"primaryKey"`
	Name        string    `json:"name" gorm:"type:varchar(255);not null;uniqueIndex"`
	Description string    `json:"description" gorm:"type:text"`
	ScriptType  string    `json:"scriptType" gorm:"type:varchar(20);default:'sign'"`
	GoCode      string    `json:"goCode" gorm:"type:longtext"`
	PluginPath  string    `json:"pluginPath" gorm:"type:varchar(500)"`
	Status      string    `json:"status" gorm:"type:varchar(20);default:'draft'"`
	CompileErr  string    `json:"compileErr" gorm:"type:text"`
	ServiceID   *uint     `json:"serviceId" gorm:"index"`
	Created     time.Time `json:"created" gorm:"autoCreateTime"`
	Updated     time.Time `json:"updated" gorm:"autoUpdateTime"`
}

func (SignAlgorithm) TableName() string { return "sign_algorithm" }
