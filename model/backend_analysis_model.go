package model

import "time"

type BackendProject struct {
	ID                uint      `json:"id" gorm:"primaryKey"`
	ServiceID         uint      `json:"serviceId" gorm:"uniqueIndex;not null"`
	Name              string    `json:"name" gorm:"type:varchar(128);index;not null"`
	RepoURL           string    `json:"repoUrl" gorm:"type:varchar(512)"`
	LocalPath         string    `json:"localPath" gorm:"type:varchar(512)"`
	Language          string    `json:"language" gorm:"type:varchar(64)"`
	Framework         string    `json:"framework" gorm:"type:varchar(128)"`
	CurrentSnapshotID uint      `json:"currentSnapshotId" gorm:"index"`
	Description       string    `json:"description" gorm:"type:varchar(1024)"`
	Created           time.Time `json:"created" gorm:"autoCreateTime"`
	Updated           time.Time `json:"updated" gorm:"autoUpdateTime"`
}

func (BackendProject) TableName() string { return "project" }

type ProjectSnapshot struct {
	ID                    uint       `json:"id" gorm:"primaryKey"`
	ProjectID             uint       `json:"projectId" gorm:"index;not null"`
	Name                  string     `json:"name" gorm:"type:varchar(128);not null"`
	VersionNo             int        `json:"versionNo"`
	ParentSnapshotID      uint       `json:"parentSnapshotId" gorm:"index"`
	BranchName            string     `json:"branchName" gorm:"type:varchar(128)"`
	CommitHash            string     `json:"commitHash" gorm:"type:varchar(128)"`
	SourceRoot            string     `json:"sourceRoot" gorm:"type:varchar(512)"`
	Status                string     `json:"status" gorm:"type:varchar(32);index;not null"`
	Locked                bool       `json:"locked"`
	IsCurrent             bool       `json:"isCurrent" gorm:"index"`
	ParserVersion         string     `json:"parserVersion" gorm:"type:varchar(64)"`
	ErrorMessage          string     `json:"errorMessage" gorm:"type:text"`
	FileCount             int        `json:"fileCount"`
	PackageCount          int        `json:"packageCount"`
	ClassCount            int        `json:"classCount"`
	InterfaceCount        int        `json:"interfaceCount"`
	EnumCount             int        `json:"enumCount"`
	MethodCount           int        `json:"methodCount"`
	RelationCount         int        `json:"relationCount"`
	AbnormalRelationCount int        `json:"abnormalRelationCount"`
	AnalyzeStartTime      *time.Time `json:"analyzeStartTime"`
	AnalyzeEndTime        *time.Time `json:"analyzeEndTime"`
	Created               time.Time  `json:"created" gorm:"autoCreateTime"`
	Updated               time.Time  `json:"updated" gorm:"autoUpdateTime"`
}

func (ProjectSnapshot) TableName() string { return "project_snapshot" }

type SourceFile struct {
	ID          uint      `json:"id" gorm:"primaryKey"`
	SnapshotID  uint      `json:"snapshotId" gorm:"uniqueIndex:uk_snapshot_file;index;not null"`
	FilePath    string    `json:"filePath" gorm:"type:varchar(512);uniqueIndex:uk_snapshot_file;not null"`
	FileName    string    `json:"fileName" gorm:"type:varchar(255);not null"`
	FileExt     string    `json:"fileExt" gorm:"type:varchar(32)"`
	PackageName string    `json:"packageName" gorm:"type:varchar(512);index"`
	FileType    string    `json:"fileType" gorm:"type:varchar(64);index"`
	LineCount   int       `json:"lineCount"`
	ContentHash string    `json:"contentHash" gorm:"type:varchar(128)"`
	IsTestFile  bool      `json:"isTestFile"`
	IsGenerated bool      `json:"isGenerated"`
	Metadata    string    `json:"metadataJson" gorm:"type:longtext"`
	Created     time.Time `json:"created" gorm:"autoCreateTime"`
}

func (SourceFile) TableName() string { return "source_file" }

type CodePackage struct {
	ID                uint      `json:"id" gorm:"primaryKey"`
	SnapshotID        uint      `json:"snapshotId" gorm:"uniqueIndex:uk_snapshot_package;index;not null"`
	PackageName       string    `json:"packageName" gorm:"type:varchar(512);uniqueIndex:uk_snapshot_package;not null"`
	ParentPackageName string    `json:"parentPackageName" gorm:"type:varchar(512);index"`
	SimpleName        string    `json:"simpleName" gorm:"type:varchar(128)"`
	Depth             int       `json:"depth"`
	FileCount         int       `json:"fileCount"`
	ClassCount        int       `json:"classCount"`
	MethodCount       int       `json:"methodCount"`
	LayerType         string    `json:"layerType" gorm:"type:varchar(64);index"`
	Description       string    `json:"description" gorm:"type:varchar(1024)"`
	Metadata          string    `json:"metadataJson" gorm:"type:longtext"`
	Created           time.Time `json:"created" gorm:"autoCreateTime"`
}

func (CodePackage) TableName() string { return "code_package" }

type CodeClass struct {
	ID            uint      `json:"id" gorm:"primaryKey"`
	SnapshotID    uint      `json:"snapshotId" gorm:"uniqueIndex:uk_snapshot_class;index;not null"`
	FileID        uint      `json:"fileId" gorm:"index;not null"`
	PackageID     uint      `json:"packageId" gorm:"index"`
	ClassName     string    `json:"className" gorm:"type:varchar(255);index;not null"`
	QualifiedName string    `json:"qualifiedName" gorm:"type:varchar(512);uniqueIndex:uk_snapshot_class;not null"`
	ClassType     string    `json:"classType" gorm:"type:varchar(64);index;not null"`
	LayerType     string    `json:"layerType" gorm:"type:varchar(64);index"`
	StartLine     int       `json:"startLine"`
	EndLine       int       `json:"endLine"`
	MethodCount   int       `json:"methodCount"`
	Metadata      string    `json:"metadataJson" gorm:"type:longtext"`
	Created       time.Time `json:"created" gorm:"autoCreateTime"`
}

func (CodeClass) TableName() string { return "code_class" }

type CodeMethod struct {
	ID             uint      `json:"id" gorm:"primaryKey"`
	SnapshotID     uint      `json:"snapshotId" gorm:"uniqueIndex:uk_snapshot_method_hash;index;not null"`
	FileID         uint      `json:"fileId" gorm:"index;not null"`
	ClassID        uint      `json:"classId" gorm:"index;not null"`
	MethodName     string    `json:"methodName" gorm:"type:varchar(255);index;not null"`
	QualifiedName  string    `json:"qualifiedName" gorm:"type:varchar(768);not null"`
	MethodHash     string    `json:"methodHash" gorm:"type:varchar(64);uniqueIndex:uk_snapshot_method_hash;not null"`
	ReturnType     string    `json:"returnType" gorm:"type:varchar(512)"`
	ParameterTypes string    `json:"parameterTypes" gorm:"type:longtext"`
	StartLine      int       `json:"startLine"`
	EndLine        int       `json:"endLine"`
	CallOutCount   int       `json:"callOutCount"`
	CallInCount    int       `json:"callInCount"`
	LineCount      int       `json:"lineCount"`
	Metadata       string    `json:"metadataJson" gorm:"type:longtext"`
	Created        time.Time `json:"created" gorm:"autoCreateTime"`
}

func (CodeMethod) TableName() string { return "code_method" }

type CodeRelation struct {
	ID              uint      `json:"id" gorm:"primaryKey"`
	SnapshotID      uint      `json:"snapshotId" gorm:"index;not null"`
	RelationLevel   string    `json:"relationLevel" gorm:"type:varchar(32);index;not null"`
	RelationType    string    `json:"relationType" gorm:"type:varchar(64);index;not null"`
	FromType        string    `json:"fromType" gorm:"type:varchar(32);not null"`
	FromID          uint      `json:"fromId" gorm:"index;not null"`
	ToType          string    `json:"toType" gorm:"type:varchar(32);not null"`
	ToID            uint      `json:"toId" gorm:"index;not null"`
	FromName        string    `json:"fromName" gorm:"type:varchar(768)"`
	ToName          string    `json:"toName" gorm:"type:varchar(768)"`
	ForwardCount    int       `json:"forwardCount"`
	ReverseCount    int       `json:"reverseCount"`
	EvidenceCount   int       `json:"evidenceCount"`
	IsBidirectional bool      `json:"isBidirectional"`
	IsAbnormal      bool      `json:"isAbnormal" gorm:"index"`
	AbnormalType    string    `json:"abnormalType" gorm:"type:varchar(128)"`
	Metadata        string    `json:"metadataJson" gorm:"type:longtext"`
	Created         time.Time `json:"created" gorm:"autoCreateTime"`
}

func (CodeRelation) TableName() string { return "code_relation" }

type CodeRelationEvidence struct {
	ID           uint      `json:"id" gorm:"primaryKey"`
	SnapshotID   uint      `json:"snapshotId" gorm:"index;not null"`
	RelationID   uint      `json:"relationId" gorm:"index;not null"`
	FileID       uint      `json:"fileId" gorm:"index"`
	FilePath     string    `json:"filePath" gorm:"type:varchar(512);not null"`
	FromClassID  uint      `json:"fromClassId" gorm:"index"`
	FromMethodID uint      `json:"fromMethodId" gorm:"index"`
	ToClassID    uint      `json:"toClassId" gorm:"index"`
	ToMethodID   uint      `json:"toMethodId" gorm:"index"`
	StartLine    int       `json:"startLine"`
	EndLine      int       `json:"endLine"`
	CodeSnippet  string    `json:"codeSnippet" gorm:"type:text"`
	EvidenceType string    `json:"evidenceType" gorm:"type:varchar(64)"`
	Confidence   float64   `json:"confidence"`
	Metadata     string    `json:"metadataJson" gorm:"type:longtext"`
	Created      time.Time `json:"created" gorm:"autoCreateTime"`
}

func (CodeRelationEvidence) TableName() string { return "code_relation_evidence" }

type VisualEdge struct {
	ID              uint      `json:"id" gorm:"primaryKey"`
	SnapshotID      uint      `json:"snapshotId" gorm:"index;not null"`
	ViewType        string    `json:"viewType" gorm:"type:varchar(64);index;not null"`
	LevelCode       string    `json:"levelCode" gorm:"type:varchar(16);index;not null"`
	FromNodeType    string    `json:"fromNodeType" gorm:"type:varchar(32);not null"`
	FromNodeID      uint      `json:"fromNodeId" gorm:"index;not null"`
	FromNodeName    string    `json:"fromNodeName" gorm:"type:varchar(768)"`
	ToNodeType      string    `json:"toNodeType" gorm:"type:varchar(32);not null"`
	ToNodeID        uint      `json:"toNodeId" gorm:"index;not null"`
	ToNodeName      string    `json:"toNodeName" gorm:"type:varchar(768)"`
	EdgeType        string    `json:"edgeType" gorm:"type:varchar(64);not null"`
	ForwardCount    int       `json:"forwardCount"`
	ReverseCount    int       `json:"reverseCount"`
	TotalCount      int       `json:"totalCount"`
	WeightScore     float64   `json:"weightScore"`
	WeightLevel     string    `json:"weightLevel" gorm:"type:varchar(32)"`
	IsBidirectional bool      `json:"isBidirectional"`
	IsAbnormal      bool      `json:"isAbnormal" gorm:"index"`
	Label           string    `json:"label" gorm:"type:varchar(128)"`
	Created         time.Time `json:"created" gorm:"autoCreateTime"`
	Updated         time.Time `json:"updated" gorm:"autoUpdateTime"`
}

func (VisualEdge) TableName() string { return "visual_edge" }

type ViewLayout struct {
	ID             uint      `json:"id" gorm:"primaryKey"`
	SnapshotID     uint      `json:"snapshotId" gorm:"index;not null"`
	ViewType       string    `json:"viewType" gorm:"type:varchar(64);index;not null"`
	LevelCode      string    `json:"levelCode" gorm:"type:varchar(16)"`
	Name           string    `json:"name" gorm:"type:varchar(128)"`
	LayoutVersion  int       `json:"layoutVersion"`
	ViewportJSON   string    `json:"viewportJson" gorm:"type:longtext"`
	NodeLayoutJSON string    `json:"nodeLayoutJson" gorm:"type:longtext"`
	EdgeLayoutJSON string    `json:"edgeLayoutJson" gorm:"type:longtext"`
	FilterJSON     string    `json:"filterJson" gorm:"type:longtext"`
	IsDefault      bool      `json:"isDefault" gorm:"index"`
	Created        time.Time `json:"created" gorm:"autoCreateTime"`
	Updated        time.Time `json:"updated" gorm:"autoUpdateTime"`
}

func (ViewLayout) TableName() string { return "view_layout" }

type AnalysisTask struct {
	ID           uint       `json:"id" gorm:"primaryKey"`
	ProjectID    uint       `json:"projectId" gorm:"index;not null"`
	SnapshotID   uint       `json:"snapshotId" gorm:"index;not null"`
	TaskType     string     `json:"taskType" gorm:"type:varchar(64);index;not null"`
	Status       string     `json:"status" gorm:"type:varchar(32);index;not null"`
	Progress     int        `json:"progress"`
	ErrorMessage string     `json:"errorMessage" gorm:"type:text"`
	StartTime    *time.Time `json:"startTime"`
	EndTime      *time.Time `json:"endTime"`
	Created      time.Time  `json:"created" gorm:"autoCreateTime"`
}

func (AnalysisTask) TableName() string { return "analysis_task" }
