package store

import (
	"fmt"
	"log"
	"strings"

	"probe-center/config"
	"probe-center/model"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

var DB *gorm.DB

func Init() error {
	driver := config.C.DB.Driver
	if driver == "" {
		driver = "sqlite"
	}

	var dialector gorm.Dialector
	switch driver {
	case "sqlite":
		dsn := config.C.DB.DSN
		if dsn != "" && dsn[len(dsn)-1] != '?' {
			dsn += "?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)"
		}
		dialector = sqlite.Open(dsn)
		log.Printf("[DB] 使用 SQLite，文件: %s", config.C.DB.DSN)
	case "mysql":
		dialector = mysqlOpen(config.C.DB.DSN)
		log.Printf("[DB] 使用 MySQL，DSN: %s", maskMySQLDSN(config.C.DB.DSN))
	default:
		return fmt.Errorf("不支持的数据库驱动: %s", driver)
	}

	var err error
	DB, err = gorm.Open(dialector, &gorm.Config{
		Logger: logger.Default.LogMode(logger.Warn),
	})
	if err != nil {
		return fmt.Errorf("数据库连接失败[%s]: %w", driver, err)
	}

	log.Printf("[DB] 连接成功，开始 AutoMigrate...")
	err = DB.AutoMigrate(
		&model.User{},
		&model.UserSession{},
		&model.UserService{},
		&model.Service{},
		&model.ServiceGitConfig{},
		&model.Version{},
		&model.ApiIdentity{},
		&model.ApiRecord{},
		&model.BaseParam{},
		&model.DBConnection{},
		&model.TestCase{},
		&model.TestChain{},
		&model.TestChainStep{},
		&model.TestExecution{},
		&model.LoadTest{},
		&model.LoadTestResult{},
		&model.TestUser{},
		&model.TestFlowFolder{},
		&model.TestFlow{},
		&model.FlowNode{},
		&model.FlowEdge{},
		&model.AIProviderConfig{},
		&model.AIChatRecord{},
		&model.BackendProject{},
		&model.ProjectSnapshot{},
		&model.SourceFile{},
		&model.CodePackage{},
		&model.CodeClass{},
		&model.CodeMethod{},
		&model.CodeRelation{},
		&model.CodeRelationEvidence{},
		&model.VisualEdge{},
		&model.ViewLayout{},
		&model.AnalysisTask{},
		&model.SignAlgorithm{},
		&model.AgentInstance{},
		&model.AgentTraceRule{},
		&model.AgentTraceEvent{},
	)
	if err != nil {
		return fmt.Errorf("AutoMigrate 失败: %w", err)
	}

	if driver == "mysql" {
		if err := migrateFlowIndexes(); err != nil {
			return err
		}
	}
	if err := backfillFlowNodeServiceIDs(); err != nil {
		return err
	}

	log.Printf("[DB] 初始化完成")
	return nil
}

func maskMySQLDSN(dsn string) string {
	at := strings.Index(dsn, "@")
	if at <= 0 {
		return dsn
	}
	credentials := dsn[:at]
	colon := strings.LastIndex(credentials, ":")
	if colon < 0 {
		return "***" + dsn[at:]
	}
	return credentials[:colon+1] + "***" + dsn[at:]
}

type mysqlIndexRow struct {
	KeyName    string
	NonUnique  int
	ColumnName string
	SeqInIndex int
}

func migrateFlowIndexes() error {
	if err := ensureCompositeUniqueIndex(
		"test_flow_node",
		"idx_flow_nodekey",
		[]string{"flow_id", "node_key"},
	); err != nil {
		return err
	}

	if err := ensureCompositeUniqueIndex(
		"test_flow_edge",
		"idx_edge_unique",
		[]string{"flow_id", "from_key", "to_key", "edge_type"},
	); err != nil {
		return err
	}

	return nil
}

func ensureCompositeUniqueIndex(table, indexName string, expectedColumns []string) error {
	var rows []mysqlIndexRow
	if err := DB.Raw(
		"SHOW INDEX FROM "+table+" WHERE Key_name = ?",
		indexName,
	).Scan(&rows).Error; err != nil {
		return fmt.Errorf("检查 %s.%s 索引失败: %w", table, indexName, err)
	}

	if matchesCompositeUniqueIndex(rows, expectedColumns) {
		return nil
	}

	if len(rows) > 0 {
		if err := DB.Exec(
			"ALTER TABLE " + table + " DROP INDEX " + indexName,
		).Error; err != nil {
			return fmt.Errorf("删除旧索引 %s.%s 失败: %w", table, indexName, err)
		}
	}

	if err := DB.Exec(
		fmt.Sprintf(
			"CREATE UNIQUE INDEX %s ON %s (%s)",
			indexName,
			table,
			strings.Join(expectedColumns, ", "),
		),
	).Error; err != nil {
		return fmt.Errorf("创建索引 %s.%s 失败: %w", table, indexName, err)
	}

	return nil
}

func matchesCompositeUniqueIndex(rows []mysqlIndexRow, expectedColumns []string) bool {
	if len(rows) != len(expectedColumns) {
		return false
	}

	for _, row := range rows {
		if row.NonUnique != 0 {
			return false
		}
		if row.SeqInIndex <= 0 || row.SeqInIndex > len(expectedColumns) {
			return false
		}
		if !strings.EqualFold(row.ColumnName, expectedColumns[row.SeqInIndex-1]) {
			return false
		}
	}

	return true
}

func backfillFlowNodeServiceIDs() error {
	var nodes []model.FlowNode
	if err := DB.Where("service_id = 0").Find(&nodes).Error; err != nil {
		return fmt.Errorf("query legacy flow nodes failed: %w", err)
	}
	if len(nodes) == 0 {
		return nil
	}

	flowIDSet := make(map[uint]struct{}, len(nodes))
	apiIDSet := make(map[uint]struct{}, len(nodes))
	for _, node := range nodes {
		if node.FlowID > 0 {
			flowIDSet[node.FlowID] = struct{}{}
		}
		if node.ApiID != nil && *node.ApiID > 0 {
			apiIDSet[*node.ApiID] = struct{}{}
		}
	}

	flowIDs := make([]uint, 0, len(flowIDSet))
	for id := range flowIDSet {
		flowIDs = append(flowIDs, id)
	}
	apiIDs := make([]uint, 0, len(apiIDSet))
	for id := range apiIDSet {
		apiIDs = append(apiIDs, id)
	}

	flowServiceByFlowID := map[uint]uint{}
	if len(flowIDs) > 0 {
		var flows []model.TestFlow
		if err := DB.Where("id IN ?", flowIDs).Find(&flows).Error; err != nil {
			return fmt.Errorf("query flow service ids failed: %w", err)
		}
		for _, flow := range flows {
			flowServiceByFlowID[flow.ID] = flow.ServiceID
		}
	}

	apiServiceByAPIID := map[uint]uint{}
	if len(apiIDs) > 0 {
		var apis []model.ApiRecord
		if err := DB.Where("id IN ?", apiIDs).Find(&apis).Error; err != nil {
			return fmt.Errorf("query api service ids failed: %w", err)
		}
		for _, record := range apis {
			apiServiceByAPIID[record.ID] = record.ServiceID
		}
	}

	for _, node := range nodes {
		inferredServiceID := flowServiceByFlowID[node.FlowID]
		if node.ApiID != nil && *node.ApiID > 0 {
			if apiServiceID := apiServiceByAPIID[*node.ApiID]; apiServiceID > 0 {
				inferredServiceID = apiServiceID
			}
		}
		if inferredServiceID == 0 {
			continue
		}
		if err := DB.Model(&model.FlowNode{}).Where("id = ?", node.ID).Update("service_id", inferredServiceID).Error; err != nil {
			return fmt.Errorf("backfill flow node service id failed(nodeId=%d): %w", node.ID, err)
		}
	}

	return nil
}
