package handler

import (
	"bytes"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"probe-center/model"
	"probe-center/observability"
	"probe-center/store"
	"sort"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
)

type flowCreateReq struct {
	ServiceID   uint          `json:"serviceId"`
	FolderID    *uint         `json:"folderId"`
	Name        string        `json:"name"`
	Description string        `json:"description"`
	Nodes       []flowNodeReq `json:"nodes"`
	Edges       []flowEdgeReq `json:"edges"`
}

type flowFolderReq struct {
	ServiceID uint   `json:"serviceId"`
	ParentID  *uint  `json:"parentId"`
	Name      string `json:"name"`
	SortOrder int    `json:"sortOrder"`
}

type flowNodeReq struct {
	NodeKey       string `json:"nodeKey"`
	ServiceID     uint   `json:"serviceId"`
	Type          string `json:"type"`
	SortOrder     int    `json:"sortOrder"`
	ApiID         *uint  `json:"apiId"`
	ApiUrl        string `json:"apiUrl"`
	HttpMethod    string `json:"httpMethod"`
	ParamValues   string `json:"paramValues"`
	Assertions    string `json:"assertions"`
	VarExtract    string `json:"varExtract"`
	AutoVarOutput bool   `json:"autoVarOutput"`
	VarMapping    string `json:"varMapping"`
	VarCompute    string `json:"varCompute"`
	TestUserID    uint   `json:"testUserId"`
	UserName      string `json:"userName"`
	UserAlias     string `json:"userAlias"`
	VarGroup      string `json:"varGroup"`
	Description   string `json:"description"`
	Condition     string `json:"condition"`
	JoinPolicy    string `json:"joinPolicy"`
	ExecutionMode string `json:"executionMode"`
	PosX          int    `json:"posX"`
	PosY          int    `json:"posY"`
	LastStatus    string `json:"lastStatus"`
	LastResult    string `json:"lastResult"`
}

type flowEdgeReq struct {
	FromKey   string `json:"fromKey"`
	ToKey     string `json:"toKey"`
	EdgeType  string `json:"edgeType"`
	Condition string `json:"condition"`
	Weight    int    `json:"weight"`
}

type flowExecutionUpdateReq struct {
	Nodes []flowExecutionNodeReq `json:"nodes"`
}

type flowExecutionNodeReq struct {
	NodeKey    string `json:"nodeKey"`
	LastStatus string `json:"lastStatus"`
	LastResult string `json:"lastResult"`
}

type flowDetailResp struct {
	model.TestFlow
	Nodes []model.FlowNode `json:"nodes"`
	Edges []model.FlowEdge `json:"edges"`
}

func normalizeFlowFolderID(folderID *uint) *uint {
	if folderID == nil || *folderID == 0 {
		return nil
	}
	return folderID
}

type portableFlowDoc struct {
	Schema      string             `json:"schema"`
	Version     string             `json:"version"`
	Type        string             `json:"type"`
	Name        string             `json:"name"`
	Description string             `json:"description,omitempty"`
	Nodes       []portableFlowNode `json:"nodes"`
	Edges       []flowEdgeReq      `json:"edges"`
}

type portableFlowNode struct {
	NodeKey       string      `json:"nodeKey"`
	ServiceID     uint        `json:"serviceId,omitempty"`
	Type          string      `json:"type"`
	SortOrder     int         `json:"sortOrder"`
	ApiID         *uint       `json:"apiId,omitempty"`
	ApiUrl        string      `json:"apiUrl,omitempty"`
	HttpMethod    string      `json:"httpMethod,omitempty"`
	ParamValues   interface{} `json:"paramValues,omitempty"`
	Assertions    interface{} `json:"assertions,omitempty"`
	VarExtract    interface{} `json:"varExtract,omitempty"`
	AutoVarOutput bool        `json:"autoVarOutput,omitempty"`
	VarMapping    interface{} `json:"varMapping,omitempty"`
	VarCompute    interface{} `json:"varCompute,omitempty"`
	TestUserID    uint        `json:"testUserId,omitempty"`
	UserName      string      `json:"userName,omitempty"`
	UserAlias     string      `json:"userAlias,omitempty"`
	VarGroup      string      `json:"varGroup,omitempty"`
	Description   string      `json:"description,omitempty"`
	Condition     interface{} `json:"condition,omitempty"`
	JoinPolicy    string      `json:"joinPolicy,omitempty"`
	ExecutionMode string      `json:"executionMode,omitempty"`
	PosX          int         `json:"posX"`
	PosY          int         `json:"posY"`
}

type portableFlowImportDoc struct {
	Schema      string                    `json:"schema"`
	Version     string                    `json:"version"`
	Type        string                    `json:"type"`
	Name        string                    `json:"name"`
	Description string                    `json:"description"`
	Nodes       []portableFlowNodePayload `json:"nodes"`
	Edges       []portableFlowEdgePayload `json:"edges"`
}

type portableFlowNodePayload struct {
	Key           string          `json:"key"`
	NodeKey       string          `json:"nodeKey"`
	ServiceID     uint            `json:"serviceId"`
	Type          string          `json:"type"`
	SortOrder     int             `json:"sortOrder"`
	ApiID         *uint           `json:"apiId"`
	ApiUrl        string          `json:"apiUrl"`
	HttpMethod    string          `json:"httpMethod"`
	ParamValues   json.RawMessage `json:"paramValues"`
	Assertions    json.RawMessage `json:"assertions"`
	VarExtract    json.RawMessage `json:"varExtract"`
	AutoVarOutput bool            `json:"autoVarOutput"`
	VarMapping    json.RawMessage `json:"varMapping"`
	VarCompute    json.RawMessage `json:"varCompute"`
	TestUserID    uint            `json:"testUserId"`
	UserName      string          `json:"userName"`
	UserAlias     string          `json:"userAlias"`
	VarGroup      string          `json:"varGroup"`
	Description   string          `json:"description"`
	Condition     json.RawMessage `json:"condition"`
	JoinPolicy    string          `json:"joinPolicy"`
	ExecutionMode string          `json:"executionMode"`
	PosX          int             `json:"posX"`
	PosY          int             `json:"posY"`
	LastStatus    string          `json:"lastStatus"`
	LastResult    json.RawMessage `json:"lastResult"`
}

type portableFlowEdgePayload struct {
	Source    string          `json:"source"`
	Target    string          `json:"target"`
	Type      string          `json:"type"`
	FromKey   string          `json:"fromKey"`
	ToKey     string          `json:"toKey"`
	EdgeType  string          `json:"edgeType"`
	Condition json.RawMessage `json:"condition"`
	Weight    int             `json:"weight"`
}

type flowImportAPIBindError struct {
	NodeKey              string   `json:"nodeKey"`
	ApiUrl               string   `json:"apiUrl"`
	NormalizedApiUrl     string   `json:"normalizedApiUrl"`
	HttpMethod           string   `json:"httpMethod"`
	ServiceID            uint     `json:"serviceId"`
	Message              string   `json:"message"`
	AIPrompt             string   `json:"aiPrompt"`
	Candidates           []gin.H  `json:"candidates"`
	CandidateQuality     string   `json:"candidateQuality"`
	SearchTerms          []string `json:"searchTerms"`
	SchemaPath           string   `json:"schemaPath"`
	SuggestedSchemaPaths []string `json:"suggestedSchemaPaths"`
	SchemaUsage          string   `json:"schemaUsage"`
}

func (e flowImportAPIBindError) Error() string {
	if e.HttpMethod != "" {
		return fmt.Sprintf("node %s api not found by url/method: %s %s", e.NodeKey, e.HttpMethod, e.ApiUrl)
	}
	return fmt.Sprintf("node %s api not found by url: %s", e.NodeKey, e.ApiUrl)
}

func CreateTestFlow(c *gin.Context) {
	var req flowCreateReq
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	folderID := normalizeFlowFolderID(req.FolderID)
	if folderID != nil {
		if err := validateFlowFolderParent(req.ServiceID, *folderID, 0); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
	}

	flow := model.TestFlow{
		ServiceID:   req.ServiceID,
		FolderID:    folderID,
		Name:        req.Name,
		Description: req.Description,
	}
	if err := store.DB.Create(&flow).Error; err != nil {
		log.Printf("[test-flow] create flow failed | serviceId=%d name=%s err=%v", req.ServiceID, req.Name, err)
		observability.NotifyError("test_flow_create_failed", err, map[string]interface{}{
			"serviceId": req.ServiceID,
			"name":      req.Name,
		})
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	fillFlowNodeDefaultServiceID(req.Nodes, flow.ServiceID)
	if err := saveFlowNodesAndEdges(flow.ID, req.Nodes, req.Edges); err != nil {
		log.Printf("[test-flow] create flow nodes/edges failed | flowId=%d err=%v", flow.ID, err)
		observability.NotifyError("test_flow_save_graph_failed", err, map[string]interface{}{
			"flowId": flow.ID,
			"phase":  "create",
		})
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	resp := flowDetailResp{TestFlow: flow}
	store.DB.Where("flow_id = ?", flow.ID).Order("sort_order").Find(&resp.Nodes)
	if err := hydrateFlowNodeServiceIDs(&flow, resp.Nodes); err != nil {
		log.Printf("[test-flow] hydrate node service ids failed | flowId=%d err=%v", flow.ID, err)
	}
	store.DB.Where("flow_id = ?", flow.ID).Find(&resp.Edges)
	c.JSON(http.StatusOK, resp)
}

func ListTestFlows(c *gin.Context) {
	serviceID := c.Query("serviceId")
	var flows []model.TestFlow
	query := store.DB.Model(&model.TestFlow{})
	if serviceID != "" {
		query = query.Where("service_id = ?", serviceID)
	}
	query.Order("updated desc").Find(&flows)
	c.JSON(http.StatusOK, flows)
}

func ListTestFlowFolders(c *gin.Context) {
	serviceID := c.Query("serviceId")
	var folders []model.TestFlowFolder
	query := store.DB.Model(&model.TestFlowFolder{})
	if serviceID != "" {
		query = query.Where("service_id = ?", serviceID)
	}
	query.Order("sort_order asc, name asc, id asc").Find(&folders)
	c.JSON(http.StatusOK, folders)
}

func CreateTestFlowFolder(c *gin.Context) {
	var req flowFolderReq
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	name := strings.TrimSpace(req.Name)
	if req.ServiceID == 0 || name == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "serviceId 和 name 必填"})
		return
	}
	parentID := normalizeFlowFolderID(req.ParentID)
	if parentID != nil {
		if err := validateFlowFolderParent(req.ServiceID, *parentID, 0); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
	}
	folder := model.TestFlowFolder{
		ServiceID: req.ServiceID,
		ParentID:  parentID,
		Name:      name,
		SortOrder: req.SortOrder,
	}
	if err := store.DB.Create(&folder).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, folder)
}

func UpdateTestFlowFolder(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	var folder model.TestFlowFolder
	if err := store.DB.First(&folder, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "目录不存在"})
		return
	}

	var req flowFolderReq
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "name 必填"})
		return
	}
	parentID := normalizeFlowFolderID(req.ParentID)
	if parentID != nil {
		if *parentID == folder.ID {
			c.JSON(http.StatusBadRequest, gin.H{"error": "不能移动到自身目录下"})
			return
		}
		if err := validateFlowFolderParent(folder.ServiceID, *parentID, folder.ID); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
	}

	folder.ParentID = parentID
	folder.Name = name
	folder.SortOrder = req.SortOrder
	if err := store.DB.Save(&folder).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, folder)
}

func DeleteTestFlowFolder(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	var folder model.TestFlowFolder
	if err := store.DB.First(&folder, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "目录不存在"})
		return
	}

	var childCount int64
	store.DB.Model(&model.TestFlowFolder{}).Where("parent_id = ?", folder.ID).Count(&childCount)
	if childCount > 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "目录下还有子目录，不能删除"})
		return
	}
	var flowCount int64
	store.DB.Model(&model.TestFlow{}).Where("folder_id = ?", folder.ID).Count(&flowCount)
	if flowCount > 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "目录下还有测试流，不能删除"})
		return
	}

	if err := store.DB.Delete(&folder).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"msg": "ok"})
}

func validateFlowFolderParent(serviceID uint, parentID uint, movingID uint) error {
	var parent model.TestFlowFolder
	if err := store.DB.First(&parent, parentID).Error; err != nil {
		return fmt.Errorf("父目录不存在")
	}
	if parent.ServiceID != serviceID {
		return fmt.Errorf("父目录不属于当前服务")
	}
	if movingID > 0 && parent.ID == movingID {
		return fmt.Errorf("不能移动到自己的子目录下")
	}
	for parent.ParentID != nil {
		if movingID > 0 && *parent.ParentID == movingID {
			return fmt.Errorf("不能移动到自己的子目录下")
		}
		var next model.TestFlowFolder
		if err := store.DB.First(&next, *parent.ParentID).Error; err != nil {
			return nil
		}
		parent = next
	}
	return nil
}

func GetTestFlow(c *gin.Context) {
	id := c.Param("id")
	var flow model.TestFlow
	if err := store.DB.First(&flow, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "测试流不存在"})
		return
	}
	resp := flowDetailResp{TestFlow: flow}
	store.DB.Where("flow_id = ?", flow.ID).Order("sort_order").Find(&resp.Nodes)
	if err := hydrateFlowNodeServiceIDs(&flow, resp.Nodes); err != nil {
		log.Printf("[test-flow] hydrate node service ids failed | flowId=%d err=%v", flow.ID, err)
	}
	store.DB.Where("flow_id = ?", flow.ID).Find(&resp.Edges)
	c.JSON(http.StatusOK, resp)
}

func UpdateTestFlow(c *gin.Context) {
	id := c.Param("id")
	var flow model.TestFlow
	if err := store.DB.First(&flow, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "测试流不存在"})
		return
	}

	var req flowCreateReq
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	folderID := normalizeFlowFolderID(req.FolderID)
	if folderID != nil {
		if err := validateFlowFolderParent(req.ServiceID, *folderID, 0); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
	}

	flow.ServiceID = req.ServiceID
	flow.FolderID = folderID
	flow.Name = req.Name
	flow.Description = req.Description
	if err := store.DB.Save(&flow).Error; err != nil {
		log.Printf("[test-flow] update flow failed | flowId=%d err=%v", flow.ID, err)
		observability.NotifyError("test_flow_update_failed", err, map[string]interface{}{
			"flowId": flow.ID,
		})
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	fillFlowNodeDefaultServiceID(req.Nodes, flow.ServiceID)
	if err := saveFlowNodesAndEdges(flow.ID, req.Nodes, req.Edges); err != nil {
		log.Printf("[test-flow] update flow nodes/edges failed | flowId=%d err=%v", flow.ID, err)
		observability.NotifyError("test_flow_save_graph_failed", err, map[string]interface{}{
			"flowId": flow.ID,
			"phase":  "update",
		})
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	resp := flowDetailResp{TestFlow: flow}
	store.DB.Where("flow_id = ?", flow.ID).Order("sort_order").Find(&resp.Nodes)
	if err := hydrateFlowNodeServiceIDs(&flow, resp.Nodes); err != nil {
		log.Printf("[test-flow] hydrate node service ids failed | flowId=%d err=%v", flow.ID, err)
	}
	store.DB.Where("flow_id = ?", flow.ID).Find(&resp.Edges)
	c.JSON(http.StatusOK, resp)
}

func DeleteTestFlow(c *gin.Context) {
	id := c.Param("id")
	flowID, _ := strconv.Atoi(id)
	if err := store.DB.Where("flow_id = ?", flowID).Delete(&model.FlowEdge{}).Error; err != nil {
		log.Printf("[test-flow] delete edges failed | flowId=%d err=%v", flowID, err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	if err := store.DB.Where("flow_id = ?", flowID).Delete(&model.FlowNode{}).Error; err != nil {
		log.Printf("[test-flow] delete nodes failed | flowId=%d err=%v", flowID, err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	if err := store.DB.Delete(&model.TestFlow{}, id).Error; err != nil {
		log.Printf("[test-flow] delete flow failed | flowId=%d err=%v", flowID, err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"msg": "ok"})
}

func saveFlowNodesAndEdges(flowID uint, nodes []flowNodeReq, edges []flowEdgeReq) error {
	if err := validateFlowGraph(nodes, edges); err != nil {
		return err
	}

	tx := store.DB.Begin()
	if tx.Error != nil {
		return tx.Error
	}

	if err := tx.Where("flow_id = ?", flowID).Delete(&model.FlowEdge{}).Error; err != nil {
		tx.Rollback()
		return fmt.Errorf("delete flow edges failed: %w", err)
	}
	if err := tx.Where("flow_id = ?", flowID).Delete(&model.FlowNode{}).Error; err != nil {
		tx.Rollback()
		return fmt.Errorf("delete flow nodes failed: %w", err)
	}

	for _, n := range nodes {
		node := model.FlowNode{
			FlowID:        flowID,
			ServiceID:     n.ServiceID,
			NodeKey:       n.NodeKey,
			Type:          n.Type,
			SortOrder:     n.SortOrder,
			ApiID:         n.ApiID,
			ApiUrl:        n.ApiUrl,
			HttpMethod:    n.HttpMethod,
			ParamValues:   n.ParamValues,
			Assertions:    n.Assertions,
			VarExtract:    n.VarExtract,
			AutoVarOutput: n.AutoVarOutput,
			VarMapping:    n.VarMapping,
			VarCompute:    n.VarCompute,
			TestUserID:    n.TestUserID,
			UserName:      n.UserName,
			UserAlias:     n.UserAlias,
			VarGroup:      n.VarGroup,
			Description:   n.Description,
			Condition:     n.Condition,
			JoinPolicy:    normalizeFlowJoinPolicy(n.JoinPolicy),
			ExecutionMode: normalizeFlowExecutionMode(n.ExecutionMode, n.JoinPolicy),
			PosX:          n.PosX,
			PosY:          n.PosY,
			LastStatus:    n.LastStatus,
			LastResult:    n.LastResult,
		}
		if err := tx.Create(&node).Error; err != nil {
			tx.Rollback()
			return fmt.Errorf("create flow node failed(nodeKey=%s): %w", n.NodeKey, err)
		}
	}

	for _, e := range edges {
		edge := model.FlowEdge{
			FlowID:    flowID,
			FromKey:   e.FromKey,
			ToKey:     e.ToKey,
			EdgeType:  e.EdgeType,
			Condition: e.Condition,
			Weight:    normalizeFlowEdgeWeight(e.Weight),
		}
		if err := tx.Create(&edge).Error; err != nil {
			tx.Rollback()
			return fmt.Errorf("create flow edge failed(%s->%s): %w", e.FromKey, e.ToKey, err)
		}
	}

	if err := tx.Commit().Error; err != nil {
		return fmt.Errorf("commit flow graph failed: %w", err)
	}
	return nil
}

func hydrateFlowNodeServiceIDs(flow *model.TestFlow, nodes []model.FlowNode) error {
	if flow == nil || len(nodes) == 0 {
		return nil
	}

	apiIDSet := make(map[uint]struct{}, len(nodes))
	for _, node := range nodes {
		if node.ServiceID == 0 && node.ApiID != nil && *node.ApiID > 0 {
			apiIDSet[*node.ApiID] = struct{}{}
		}
	}

	apiIDs := make([]uint, 0, len(apiIDSet))
	for id := range apiIDSet {
		apiIDs = append(apiIDs, id)
	}
	apiServiceByAPIID := map[uint]uint{}
	if len(apiIDs) > 0 {
		var records []model.ApiRecord
		if err := store.DB.Where("id IN ?", apiIDs).Find(&records).Error; err != nil {
			return fmt.Errorf("query api service ids failed: %w", err)
		}
		for _, record := range records {
			apiServiceByAPIID[record.ID] = record.ServiceID
		}
	}

	for i := range nodes {
		if nodes[i].ServiceID != 0 {
			continue
		}
		inferredServiceID := flow.ServiceID
		if nodes[i].ApiID != nil && *nodes[i].ApiID > 0 {
			if apiServiceID := apiServiceByAPIID[*nodes[i].ApiID]; apiServiceID > 0 {
				inferredServiceID = apiServiceID
			}
		}
		nodes[i].ServiceID = inferredServiceID
		if inferredServiceID == 0 {
			continue
		}
		if err := store.DB.Model(&model.FlowNode{}).Where("id = ?", nodes[i].ID).Update("service_id", inferredServiceID).Error; err != nil {
			return fmt.Errorf("update flow node service id failed(nodeId=%d): %w", nodes[i].ID, err)
		}
	}

	return nil
}

func validateFlowGraph(nodes []flowNodeReq, edges []flowEdgeReq) error {
	if len(nodes) == 0 {
		return fmt.Errorf("flow nodes must not be empty")
	}

	nodeKeys := make(map[string]struct{}, len(nodes))
	for _, node := range nodes {
		if node.NodeKey == "" {
			return fmt.Errorf("nodeKey is required")
		}
		if _, exists := nodeKeys[node.NodeKey]; exists {
			return fmt.Errorf("duplicate nodeKey: %s", node.NodeKey)
		}
		if node.Type != "root" && node.Type != "api" && node.Type != "mysql" && node.Type != "redis" {
			return fmt.Errorf("unsupported node type: %s", node.Type)
		}
		nodeKeys[node.NodeKey] = struct{}{}
	}

	adjacency := make(map[string][]string, len(nodes))
	edgeKeys := make(map[string]struct{}, len(edges))
	for _, edge := range edges {
		if _, ok := nodeKeys[edge.FromKey]; !ok {
			return fmt.Errorf("edge.fromKey not found: %s", edge.FromKey)
		}
		if _, ok := nodeKeys[edge.ToKey]; !ok {
			return fmt.Errorf("edge.toKey not found: %s", edge.ToKey)
		}
		if edge.FromKey == edge.ToKey {
			return fmt.Errorf("self loop is not allowed: %s", edge.FromKey)
		}
		if edge.EdgeType != "child" && edge.EdgeType != "branch" {
			return fmt.Errorf("unsupported edgeType: %s", edge.EdgeType)
		}

		edgeKey := edge.FromKey + "->" + edge.ToKey + "#" + edge.EdgeType
		if _, exists := edgeKeys[edgeKey]; exists {
			return fmt.Errorf("duplicate edge: %s", edgeKey)
		}
		edgeKeys[edgeKey] = struct{}{}
		adjacency[edge.FromKey] = append(adjacency[edge.FromKey], edge.ToKey)
	}

	visiting := make(map[string]bool, len(nodes))
	visited := make(map[string]bool, len(nodes))
	var walk func(string) error
	walk = func(nodeKey string) error {
		if visiting[nodeKey] {
			return fmt.Errorf("flow graph contains a cycle involving node %s", nodeKey)
		}
		if visited[nodeKey] {
			return nil
		}
		visiting[nodeKey] = true
		for _, next := range adjacency[nodeKey] {
			if err := walk(next); err != nil {
				return err
			}
		}
		visiting[nodeKey] = false
		visited[nodeKey] = true
		return nil
	}

	for nodeKey := range nodeKeys {
		if err := walk(nodeKey); err != nil {
			return err
		}
	}

	return nil
}

func normalizeFlowJoinPolicy(value string) string {
	switch strings.TrimSpace(value) {
	case "allParents", "allSuccess":
		return strings.TrimSpace(value)
	default:
		return "anyParent"
	}
}

func normalizeFlowExecutionMode(value string, joinPolicy string) string {
	switch strings.TrimSpace(value) {
	case "oncePerFlow", "oncePerPath":
		return strings.TrimSpace(value)
	default:
		if normalizeFlowJoinPolicy(joinPolicy) != "anyParent" {
			return "oncePerFlow"
		}
		return "oncePerPath"
	}
}

func normalizeFlowEdgeWeight(value int) int {
	if value == 0 {
		return 100
	}
	return value
}

func SaveTestFlowExecution(c *gin.Context) {
	id := c.Param("id")

	var flow model.TestFlow
	if err := store.DB.First(&flow, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "测试流不存在"})
		return
	}

	var req flowExecutionUpdateReq
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	tx := store.DB.Begin()
	if tx.Error != nil {
		log.Printf("[test-flow] begin execution update tx failed | flowId=%d err=%v", flow.ID, tx.Error)
		c.JSON(http.StatusInternalServerError, gin.H{"error": tx.Error.Error()})
		return
	}
	for _, node := range req.Nodes {
		if err := tx.Model(&model.FlowNode{}).
			Where("flow_id = ? AND node_key = ?", flow.ID, node.NodeKey).
			Updates(map[string]interface{}{
				"last_status": node.LastStatus,
				"last_result": node.LastResult,
			}).Error; err != nil {
			tx.Rollback()
			log.Printf("[test-flow] save execution result failed | flowId=%d nodeKey=%s err=%v", flow.ID, node.NodeKey, err)
			observability.NotifyError("test_flow_execution_save_failed", err, map[string]interface{}{
				"flowId":  flow.ID,
				"nodeKey": node.NodeKey,
			})
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
			return
		}
	}
	if err := tx.Commit().Error; err != nil {
		log.Printf("[test-flow] commit execution result failed | flowId=%d err=%v", flow.ID, err)
		observability.NotifyError("test_flow_execution_commit_failed", err, map[string]interface{}{
			"flowId": flow.ID,
		})
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"msg": "ok"})
}

func GetTestFlowImportSchema(c *gin.Context) {
	if strings.EqualFold(strings.TrimSpace(c.Query("view")), "lite") {
		c.JSON(http.StatusOK, buildFlowImportLiteSchemaResponse(c))
		return
	}
	c.JSON(http.StatusOK, buildFlowImportSchemaResponseV2(c))
}

func ExportTestFlow(c *gin.Context) {
	id := c.Param("id")
	var flow model.TestFlow
	if err := store.DB.First(&flow, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "测试流不存在"})
		return
	}

	var nodes []model.FlowNode
	store.DB.Where("flow_id = ?", flow.ID).Order("sort_order").Find(&nodes)

	var edges []model.FlowEdge
	store.DB.Where("flow_id = ?", flow.ID).Find(&edges)

	export := buildPortableFlowDoc(flow, nodes, edges)

	c.Header("Content-Disposition", fmt.Sprintf("attachment; filename=%s.json", flow.Name))
	c.JSON(http.StatusOK, export)
}

func ImportTestFlow(c *gin.Context) {
	serviceID, _ := strconv.Atoi(c.Query("serviceId"))
	if serviceID == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "serviceId 必填"})
		return
	}

	body, err := c.GetRawData()
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	importBody, err := resolveFlowImportBody(body)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	docs, err := parsePortableFlowImportDocs(importBody)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	responses := make([]flowDetailResp, 0, len(docs))
	for _, doc := range docs {
		resp, err := importPortableFlowDoc(uint(serviceID), doc)
		if err != nil {
			if bindErr, ok := err.(*flowImportAPIBindError); ok {
				c.JSON(http.StatusBadRequest, gin.H{
					"error":   bindErr.Error(),
					"code":    "FLOW_IMPORT_API_NOT_FOUND",
					"details": bindErr,
				})
				return
			}
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		responses = append(responses, resp)
	}

	if len(responses) == 1 {
		c.JSON(http.StatusOK, responses[0])
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"count": len(responses),
		"items": responses,
	})
}

func resolveFlowImportBody(body []byte) ([]byte, error) {
	trimmed := bytes.TrimSpace(body)
	if len(trimmed) == 0 {
		return nil, fmt.Errorf("request body is empty")
	}
	return trimmed, nil
}

func buildPortableFlowDoc(flow model.TestFlow, nodes []model.FlowNode, edges []model.FlowEdge) portableFlowDoc {
	doc := portableFlowDoc{
		Schema:      "probe-center/test-flow-import@1",
		Version:     "1.0",
		Type:        "probe-center-test-flow",
		Name:        flow.Name,
		Description: flow.Description,
		Nodes:       make([]portableFlowNode, 0, len(nodes)),
		Edges:       make([]flowEdgeReq, 0, len(edges)),
	}

	for _, n := range nodes {
		serviceID := n.ServiceID
		if serviceID == 0 {
			serviceID = flow.ServiceID
		}
		doc.Nodes = append(doc.Nodes, portableFlowNode{
			NodeKey:       n.NodeKey,
			ServiceID:     serviceID,
			Type:          n.Type,
			SortOrder:     n.SortOrder,
			ApiID:         n.ApiID,
			ApiUrl:        n.ApiUrl,
			HttpMethod:    n.HttpMethod,
			ParamValues:   parseStoredJSONValue(n.ParamValues),
			Assertions:    normalizePortableAssertions(parseStoredJSONValue(n.Assertions)),
			VarExtract:    parseStoredJSONValue(n.VarExtract),
			AutoVarOutput: n.AutoVarOutput,
			VarMapping:    parseStoredJSONValue(n.VarMapping),
			VarCompute:    parseStoredJSONValue(n.VarCompute),
			TestUserID:    n.TestUserID,
			UserName:      n.UserName,
			UserAlias:     n.UserAlias,
			VarGroup:      n.VarGroup,
			Description:   n.Description,
			Condition:     parseStoredJSONValue(n.Condition),
			JoinPolicy:    normalizeFlowJoinPolicy(n.JoinPolicy),
			ExecutionMode: normalizeFlowExecutionMode(n.ExecutionMode, n.JoinPolicy),
			PosX:          n.PosX,
			PosY:          n.PosY,
		})
	}

	for _, e := range edges {
		doc.Edges = append(doc.Edges, flowEdgeReq{
			FromKey:   e.FromKey,
			ToKey:     e.ToKey,
			EdgeType:  e.EdgeType,
			Condition: e.Condition,
			Weight:    normalizeFlowEdgeWeight(e.Weight),
		})
	}

	return doc
}

func parseStoredJSONValue(value string) interface{} {
	if value == "" {
		return nil
	}

	var parsed interface{}
	if err := json.Unmarshal([]byte(value), &parsed); err == nil {
		return parsed
	}

	return value
}

func normalizePortableAssertions(value interface{}) interface{} {
	items, ok := value.([]interface{})
	if !ok {
		return value
	}
	result := make([]interface{}, 0, len(items))
	for _, item := range items {
		assertion, ok := item.(map[string]interface{})
		if !ok {
			result = append(result, item)
			continue
		}
		result = append(result, normalizePortableAssertion(assertion))
	}
	return result
}

func normalizePortableAssertion(assertion map[string]interface{}) map[string]interface{} {
	if assertion["type"] == "statusCode" {
		return map[string]interface{}{
			"type":   "statusCode",
			"expect": assertion["expect"],
		}
	}

	field, _ := assertion["field"].(string)
	if strings.HasPrefix(field, "$.") {
		assertion["field"] = strings.TrimPrefix(field, "$.")
		if assertion["source"] == "body" {
			assertion["source"] = "response"
		}
	}
	return assertion
}

func validatePortableFlowImport(doc portableFlowImportDoc) error {
	if doc.Type != "probe-center-test-flow" {
		return fmt.Errorf("invalid type: %s", doc.Type)
	}
	if doc.Name == "" {
		return fmt.Errorf("name is required")
	}
	if len(doc.Nodes) == 0 {
		return fmt.Errorf("nodes must not be empty")
	}

	nodeKeys := make(map[string]struct{}, len(doc.Nodes))
	for _, node := range doc.Nodes {
		if node.NodeKey == "" {
			return fmt.Errorf("nodeKey is required")
		}
		if _, exists := nodeKeys[node.NodeKey]; exists {
			return fmt.Errorf("duplicate nodeKey: %s", node.NodeKey)
		}
		nodeKeys[node.NodeKey] = struct{}{}
	}

	edges, err := convertPortableEdges(doc.Edges)
	if err != nil {
		return err
	}
	for _, edge := range edges {
		if _, ok := nodeKeys[edge.FromKey]; !ok {
			return fmt.Errorf("edge.fromKey not found: %s", edge.FromKey)
		}
		if _, ok := nodeKeys[edge.ToKey]; !ok {
			return fmt.Errorf("edge.toKey not found: %s", edge.ToKey)
		}
	}

	graphNodes := make([]flowNodeReq, 0, len(doc.Nodes))
	for _, node := range doc.Nodes {
		graphNodes = append(graphNodes, flowNodeReq{
			NodeKey: node.NodeKey,
			Type:    node.Type,
		})
	}
	return validateFlowGraph(graphNodes, edges)
}

func normalizePortableFlowImportDoc(doc *portableFlowImportDoc) {
	if doc == nil {
		return
	}
	for i := range doc.Nodes {
		node := &doc.Nodes[i]
		if strings.TrimSpace(node.NodeKey) == "" {
			node.NodeKey = strings.TrimSpace(node.Key)
		}
		node.NodeKey = strings.TrimSpace(node.NodeKey)
		node.Type = strings.TrimSpace(node.Type)
		if node.SortOrder == 0 {
			node.SortOrder = i
		}
	}
	for i := range doc.Edges {
		edge := &doc.Edges[i]
		if strings.TrimSpace(edge.FromKey) == "" {
			edge.FromKey = strings.TrimSpace(edge.Source)
		}
		if strings.TrimSpace(edge.ToKey) == "" {
			edge.ToKey = strings.TrimSpace(edge.Target)
		}
		if strings.TrimSpace(edge.EdgeType) == "" {
			edge.EdgeType = strings.TrimSpace(edge.Type)
		}
		edge.FromKey = strings.TrimSpace(edge.FromKey)
		edge.ToKey = strings.TrimSpace(edge.ToKey)
		edge.EdgeType = strings.TrimSpace(edge.EdgeType)
		if edge.EdgeType == "" {
			edge.EdgeType = "child"
		}
	}
	applyPortableFlowDefaultLayout(doc)
}

func applyPortableFlowDefaultLayout(doc *portableFlowImportDoc) {
	if doc == nil || len(doc.Nodes) == 0 {
		return
	}

	nodeIndex := make(map[string]int, len(doc.Nodes))
	incomingCount := make(map[string]int, len(doc.Nodes))
	outgoing := make(map[string][]portableFlowEdgePayload, len(doc.Nodes))
	for i, node := range doc.Nodes {
		nodeIndex[node.NodeKey] = i
		incomingCount[node.NodeKey] = 0
	}
	for _, edge := range doc.Edges {
		if _, ok := nodeIndex[edge.FromKey]; !ok {
			continue
		}
		if _, ok := nodeIndex[edge.ToKey]; !ok {
			continue
		}
		outgoing[edge.FromKey] = append(outgoing[edge.FromKey], edge)
		incomingCount[edge.ToKey]++
	}
	for key := range outgoing {
		sort.SliceStable(outgoing[key], func(i, j int) bool {
			a := outgoing[key][i]
			b := outgoing[key][j]
			aw := normalizeFlowEdgeWeight(a.Weight)
			bw := normalizeFlowEdgeWeight(b.Weight)
			if aw != bw {
				return aw < bw
			}
			if a.EdgeType != b.EdgeType {
				return a.EdgeType == "child"
			}
			return nodeSortOrder(doc, a.ToKey) < nodeSortOrder(doc, b.ToKey)
		})
	}

	layerByKey := make(map[string]int, len(doc.Nodes))
	roots := make([]string, 0)
	for _, node := range doc.Nodes {
		if node.Type == "root" || incomingCount[node.NodeKey] == 0 {
			roots = append(roots, node.NodeKey)
			layerByKey[node.NodeKey] = 0
		}
	}
	sort.SliceStable(roots, func(i, j int) bool {
		return nodeSortOrder(doc, roots[i]) < nodeSortOrder(doc, roots[j])
	})
	if len(roots) == 0 {
		roots = append(roots, doc.Nodes[0].NodeKey)
		layerByKey[doc.Nodes[0].NodeKey] = 0
	}

	queue := append([]string{}, roots...)
	for len(queue) > 0 {
		current := queue[0]
		queue = queue[1:]
		currentLayer := layerByKey[current]
		for _, edge := range outgoing[current] {
			nextLayer := currentLayer + 1
			if existing, ok := layerByKey[edge.ToKey]; ok && existing >= nextLayer {
				continue
			}
			layerByKey[edge.ToKey] = nextLayer
			queue = append(queue, edge.ToKey)
		}
	}
	for _, node := range doc.Nodes {
		if _, ok := layerByKey[node.NodeKey]; !ok {
			layerByKey[node.NodeKey] = 0
		}
	}

	layers := make(map[int][]int)
	maxLayer := 0
	for i, node := range doc.Nodes {
		layer := layerByKey[node.NodeKey]
		layers[layer] = append(layers[layer], i)
		if layer > maxLayer {
			maxLayer = layer
		}
	}

	const (
		centerX = 430
		topY    = 60
		xGap    = 300
		yGap    = 170
	)
	for layer := 0; layer <= maxLayer; layer++ {
		indexes := layers[layer]
		sort.SliceStable(indexes, func(i, j int) bool {
			return doc.Nodes[indexes[i]].SortOrder < doc.Nodes[indexes[j]].SortOrder
		})
		startX := centerX - ((len(indexes) - 1) * xGap / 2)
		for lane, nodeIdx := range indexes {
			node := &doc.Nodes[nodeIdx]
			if node.PosX == 0 {
				node.PosX = startX + lane*xGap
			}
			if node.PosY == 0 {
				node.PosY = topY + layer*yGap
			}
		}
	}
}

func nodeSortOrder(doc *portableFlowImportDoc, nodeKey string) int {
	if doc == nil {
		return 0
	}
	for _, node := range doc.Nodes {
		if node.NodeKey == nodeKey {
			return node.SortOrder
		}
	}
	return 0
}

func parsePortableFlowImportDocs(body []byte) ([]portableFlowImportDoc, error) {
	trimmed := bytes.TrimSpace(body)
	if len(trimmed) == 0 {
		return nil, fmt.Errorf("request body is empty")
	}

	if trimmed[0] == '[' {
		var docs []portableFlowImportDoc
		if err := json.Unmarshal(trimmed, &docs); err != nil {
			return nil, err
		}
		if len(docs) == 0 {
			return nil, fmt.Errorf("import array must not be empty")
		}
		for i := range docs {
			normalizePortableFlowImportDoc(&docs[i])
			doc := docs[i]
			if err := validatePortableFlowImport(doc); err != nil {
				return nil, err
			}
		}
		return docs, nil
	}

	var doc portableFlowImportDoc
	if err := json.Unmarshal(trimmed, &doc); err != nil {
		return nil, err
	}
	normalizePortableFlowImportDoc(&doc)
	if err := validatePortableFlowImport(doc); err != nil {
		return nil, err
	}
	return []portableFlowImportDoc{doc}, nil
}

func importPortableFlowDoc(serviceID uint, doc portableFlowImportDoc) (flowDetailResp, error) {
	flow := model.TestFlow{
		ServiceID:   serviceID,
		Name:        doc.Name,
		Description: doc.Description,
	}
	if err := store.DB.Create(&flow).Error; err != nil {
		log.Printf("[test-flow] import flow create failed | serviceId=%d name=%s err=%v", serviceID, doc.Name, err)
		return flowDetailResp{}, err
	}

	nodes, err := convertPortableNodes(doc.Nodes)
	if err != nil {
		return flowDetailResp{}, err
	}
	fillFlowNodeDefaultServiceID(nodes, serviceID)
	if err := bindPortableFlowNodesToAPIs(serviceID, nodes); err != nil {
		store.DB.Delete(&flow)
		return flowDetailResp{}, err
	}
	edges, err := convertPortableEdges(doc.Edges)
	if err != nil {
		return flowDetailResp{}, err
	}
	if err := saveFlowNodesAndEdges(flow.ID, nodes, edges); err != nil {
		log.Printf("[test-flow] import flow nodes/edges failed | flowId=%d err=%v", flow.ID, err)
		observability.NotifyError("test_flow_import_save_graph_failed", err, map[string]interface{}{
			"flowId":    flow.ID,
			"serviceId": serviceID,
		})
		return flowDetailResp{}, err
	}

	resp := flowDetailResp{TestFlow: flow}
	store.DB.Where("flow_id = ?", flow.ID).Order("sort_order").Find(&resp.Nodes)
	store.DB.Where("flow_id = ?", flow.ID).Find(&resp.Edges)
	return resp, nil
}

func fillFlowNodeDefaultServiceID(nodes []flowNodeReq, defaultServiceID uint) {
	for i := range nodes {
		if nodes[i].ServiceID == 0 {
			nodes[i].ServiceID = defaultServiceID
		}
	}
}

func bindPortableFlowNodesToAPIs(serviceID uint, nodes []flowNodeReq) error {
	for i := range nodes {
		if nodes[i].Type != "api" {
			continue
		}
		nodeServiceID := nodes[i].ServiceID
		if nodeServiceID == 0 {
			nodeServiceID = serviceID
			nodes[i].ServiceID = serviceID
		}
		if nodes[i].ApiID != nil && *nodes[i].ApiID > 0 {
			var record model.ApiRecord
			if err := store.DB.First(&record, *nodes[i].ApiID).Error; err == nil {
				nodes[i].ServiceID = record.ServiceID
				if selected := selectFlowAPIHTTPMethod(record.HttpMethod, nodes[i].HttpMethod); selected != "" {
					nodes[i].HttpMethod = selected
				}
			}
			continue
		}
		if nodes[i].ApiUrl == "" {
			continue
		}
		apiID, method, err := findAPIRecordID(nodeServiceID, nodes[i].ApiUrl, nodes[i].HttpMethod)
		if err != nil {
			return buildFlowImportAPIBindError(nodeServiceID, nodes[i].NodeKey, nodes[i].ApiUrl, nodes[i].HttpMethod)
		}
		nodes[i].ApiID = &apiID
		nodes[i].HttpMethod = method
	}
	return nil
}

func findAPIRecordID(serviceID uint, apiURL string, httpMethod string) (uint, string, error) {
	cleanURL := strings.TrimSpace(apiURL)

	var records []model.ApiRecord
	if err := store.DB.Where("service_id = ? AND url = ?", serviceID, cleanURL).
		Order("id desc").
		Find(&records).Error; err != nil {
		return 0, "", err
	}
	if record, method, ok := selectFlowAPIRecordByMethod(records, httpMethod); ok {
		return record.ID, method, nil
	}

	normalizedTarget := normalizeFlowImportAPIURL(cleanURL)
	if normalizedTarget != "" && normalizedTarget != cleanURL {
		var fallbackRecords []model.ApiRecord
		if err := store.DB.Where("service_id = ?", serviceID).Order("id desc").Find(&fallbackRecords).Error; err != nil {
			return 0, "", err
		}
		matches := make([]model.ApiRecord, 0, 4)
		for _, candidate := range fallbackRecords {
			if normalizeFlowImportAPIURL(candidate.URL) == normalizedTarget {
				matches = append(matches, candidate)
			}
		}
		if record, method, ok := selectFlowAPIRecordByMethod(matches, httpMethod); ok {
			return record.ID, method, nil
		}
	}

	return 0, "", fmt.Errorf("api record not found: serviceId=%d method=%s url=%s", serviceID, strings.ToUpper(strings.TrimSpace(httpMethod)), cleanURL)
}

func buildFlowImportAPIBindError(serviceID uint, nodeKey string, apiURL string, httpMethod string) *flowImportAPIBindError {
	method := strings.ToUpper(strings.TrimSpace(httpMethod))
	normalizedURL := normalizeFlowImportAPIURL(apiURL)
	searchTerms := buildFlowImportAPISearchTerms(apiURL)
	candidates := buildFlowImportAPICandidates(serviceID, apiURL, method, 10)
	candidateQuality := "low"
	if len(candidates) > 0 {
		if score, ok := candidates[0]["matchScore"].(int); ok && score >= 40 {
			candidateQuality = "medium"
		}
		if score, ok := candidates[0]["matchScore"].(int); ok && score >= 120 {
			candidateQuality = "high"
		}
	}
	suggestedSchemaPaths := buildFlowImportSuggestedSchemaPaths(serviceID, searchTerms)
	return &flowImportAPIBindError{
		NodeKey:              nodeKey,
		ApiUrl:               apiURL,
		NormalizedApiUrl:     normalizedURL,
		HttpMethod:           method,
		ServiceID:            serviceID,
		Message:              "The imported api node must reference an API that already exists under the selected serviceId. Match availableApis by apiUrl; httpMethod may be omitted or set to one allowed method.",
		AIPrompt:             buildFlowImportAPIRepairPrompt(serviceID, nodeKey, method, apiURL, normalizedURL, searchTerms, candidateQuality),
		Candidates:           candidates,
		CandidateQuality:     candidateQuality,
		SearchTerms:          searchTerms,
		SchemaPath:           fmt.Sprintf("/test-flows/import-schema?serviceId=%d", serviceID),
		SuggestedSchemaPaths: suggestedSchemaPaths,
		SchemaUsage:          "Copy the dynamic schema back to the AI. It includes availableApis. If candidates have low matchScore, fetch one of suggestedSchemaPaths and choose by apiUrl first; httpMethod can be omitted or any allowed method. Otherwise ask the user to sync the correct service APIs.",
	}
}

func convertPortableNodes(items []portableFlowNodePayload) ([]flowNodeReq, error) {
	result := make([]flowNodeReq, 0, len(items))
	for _, item := range items {
		paramValues, err := normalizePortableJSONField(item.ParamValues)
		if err != nil {
			return nil, fmt.Errorf("node %s paramValues invalid: %w", item.NodeKey, err)
		}
		assertions, err := normalizePortableAssertionsField(item.Assertions)
		if err != nil {
			return nil, fmt.Errorf("node %s assertions invalid: %w", item.NodeKey, err)
		}
		varExtract, err := normalizePortableVarExtractField(item.VarExtract)
		if err != nil {
			return nil, fmt.Errorf("node %s varExtract invalid: %w", item.NodeKey, err)
		}
		varMapping, err := normalizePortableJSONField(item.VarMapping)
		if err != nil {
			return nil, fmt.Errorf("node %s varMapping invalid: %w", item.NodeKey, err)
		}
		varCompute, err := normalizePortableJSONField(item.VarCompute)
		if err != nil {
			return nil, fmt.Errorf("node %s varCompute invalid: %w", item.NodeKey, err)
		}
		condition, err := normalizePortableJSONField(item.Condition)
		if err != nil {
			return nil, fmt.Errorf("node %s condition invalid: %w", item.NodeKey, err)
		}
		lastResult, err := normalizePortableJSONField(item.LastResult)
		if err != nil {
			return nil, fmt.Errorf("node %s lastResult invalid: %w", item.NodeKey, err)
		}

		result = append(result, flowNodeReq{
			NodeKey:       item.NodeKey,
			ServiceID:     item.ServiceID,
			Type:          item.Type,
			SortOrder:     item.SortOrder,
			ApiID:         item.ApiID,
			ApiUrl:        item.ApiUrl,
			HttpMethod:    item.HttpMethod,
			ParamValues:   paramValues,
			Assertions:    assertions,
			VarExtract:    varExtract,
			AutoVarOutput: item.AutoVarOutput,
			VarMapping:    varMapping,
			VarCompute:    varCompute,
			TestUserID:    item.TestUserID,
			UserName:      item.UserName,
			UserAlias:     item.UserAlias,
			VarGroup:      item.VarGroup,
			Description:   item.Description,
			Condition:     condition,
			JoinPolicy:    normalizeFlowJoinPolicy(item.JoinPolicy),
			ExecutionMode: normalizeFlowExecutionMode(item.ExecutionMode, item.JoinPolicy),
			PosX:          item.PosX,
			PosY:          item.PosY,
			LastStatus:    item.LastStatus,
			LastResult:    lastResult,
		})
	}
	return result, nil
}

func convertPortableEdges(items []portableFlowEdgePayload) ([]flowEdgeReq, error) {
	result := make([]flowEdgeReq, 0, len(items))
	for _, item := range items {
		condition, err := normalizePortableJSONField(item.Condition)
		if err != nil {
			return nil, fmt.Errorf("edge %s->%s condition invalid: %w", item.FromKey, item.ToKey, err)
		}
		result = append(result, flowEdgeReq{
			FromKey:   item.FromKey,
			ToKey:     item.ToKey,
			EdgeType:  item.EdgeType,
			Condition: condition,
			Weight:    normalizeFlowEdgeWeight(item.Weight),
		})
	}
	return result, nil
}

func normalizePortableJSONField(raw json.RawMessage) (string, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		return "", nil
	}

	if trimmed[0] == '"' {
		var str string
		if err := json.Unmarshal(trimmed, &str); err != nil {
			return "", err
		}
		return str, nil
	}

	var parsed interface{}
	if err := json.Unmarshal(trimmed, &parsed); err != nil {
		return "", err
	}
	normalized := normalizePortableVariableReferences(parsed)
	out, err := json.Marshal(normalized)
	if err != nil {
		return "", err
	}
	return string(out), nil
}

func normalizePortableVariableReferences(value interface{}) interface{} {
	switch typed := value.(type) {
	case []interface{}:
		for i := range typed {
			typed[i] = normalizePortableVariableReferences(typed[i])
		}
		return typed
	case map[string]interface{}:
		if name := portableVariableReferenceName(typed); name != "" {
			return "${" + name + "}"
		}
		for key, item := range typed {
			typed[key] = normalizePortableVariableReferences(item)
		}
		return typed
	default:
		return value
	}
}

func portableVariableReferenceName(value map[string]interface{}) string {
	rawType, _ := value["type"].(string)
	normalizedType := strings.ToLower(strings.TrimSpace(rawType))
	if normalizedType != "variable" && normalizedType != "var" && normalizedType != "flowvar" {
		return ""
	}
	for _, key := range []string{"name", "varName", "key"} {
		if rawName, ok := value[key].(string); ok {
			if name := strings.TrimSpace(rawName); name != "" {
				return name
			}
		}
	}
	return ""
}

func normalizePortableAssertionsField(raw json.RawMessage) (string, error) {
	normalized, err := normalizePortableJSONField(raw)
	if err != nil || normalized == "" {
		return normalized, err
	}

	var parsed interface{}
	if err := json.Unmarshal([]byte(normalized), &parsed); err != nil {
		return normalized, nil
	}
	cleaned := normalizePortableAssertions(parsed)
	out, err := json.Marshal(cleaned)
	if err != nil {
		return normalized, nil
	}
	return string(out), nil
}

func normalizePortableVarExtractField(raw json.RawMessage) (string, error) {
	normalized, err := normalizePortableJSONField(raw)
	if err != nil || normalized == "" {
		return normalized, err
	}

	var parsed interface{}
	if err := json.Unmarshal([]byte(normalized), &parsed); err != nil {
		return normalized, nil
	}
	items, ok := parsed.([]interface{})
	if !ok {
		return normalized, nil
	}
	result := make(map[string]interface{})
	for _, item := range items {
		rule, ok := item.(map[string]interface{})
		if !ok {
			return normalized, nil
		}
		varName, _ := rule["varName"].(string)
		path, _ := rule["path"].(string)
		varName = strings.TrimSpace(varName)
		path = strings.TrimSpace(path)
		if varName == "" || path == "" {
			return normalized, nil
		}
		result[varName] = path
	}
	out, err := json.Marshal(result)
	if err != nil {
		return normalized, nil
	}
	return string(out), nil
}

func buildFlowImportSchemaResponse() gin.H {
	return gin.H{
		"schemaName": "probe-center-test-flow-import",
		"schema":     "probe-center/test-flow-import@1",
		"note":       "Use buildFlowImportSchemaResponseV2 for the full dynamic schema.",
	}
}

func buildFlowImportLiteSchemaResponse(c *gin.Context) gin.H {
	serviceID := strings.TrimSpace(c.Query("serviceId"))
	projectPrompt := buildFlowImportProjectPrompt(c)
	availableApis := buildFlowImportAPIRefs(c)
	availableTestUsers := buildFlowImportTestUserRefs(c)
	availableScripts := buildFlowImportScriptRefs(c)
	apiSample := limitFlowImportRefs(availableApis, 18)
	testUserSample := limitFlowImportRefs(availableTestUsers, 12)
	scriptSample := limitFlowImportRefs(availableScripts, 12)

	aiPromptTemplate := `You are generating Probe Center test-flow JSON for a local coding AI that can read the project codebase.
Priority:
1. Read local code first and infer the real API workflow, request chain, variables, and assertions from controllers, services, DTOs, and existing tests.
2. Use this schema only as an import contract and a lightweight source of runtime ids.
3. Design the flow around meaningful business test points, not around copying endpoint names mechanically.
4. Internally design a business DAG before writing JSON. Do not flatten everything into one endpoint-by-endpoint serial chain.
5. Use branch fan-out for independent downstream API calls, multi-role actions, optional reads, and alternative business paths. Join later only when a node truly depends on all upstream API results.
6. Make the diagram readable: root/shared setup at the top, main business path downward, sibling branches spread left/right, join nodes centered below their parents. Avoid long horizontal conveyor-belt layouts.
7. If projectPrompt is present in this schema, treat it as project-specific business guidance and follow it unless it conflicts with the import contract.

Output rules:
1. Return JSON only. Output one flow object or an array of flow objects.
2. Required top-level fields: schema, version, type, name, nodes, edges.
3. schema must be "probe-center/test-flow-import@1", version must be "1.0", type must be "probe-center-test-flow".
4. Generate only root and api nodes.
5. Prefer nodeKey on nodes and fromKey/toKey/edgeType on edges. Import also accepts key/source/target/type aliases.
6. Keep paramValues, assertions, varExtract, varMapping, varCompute, and condition as normal nested JSON, not stringified JSON.
7. For api nodes, match by apiUrl first. httpMethod may be omitted or set to one allowed method from availableApis.
8. Prefer assertions that verify API business results, such as response codes and key response fields.
9. Use structured variable references instead of dollar-placeholder syntax: {"type":"variable","varName":"varName"} for global variables and {"type":"variable","varName":"alias.varName"} for scoped variables. Do not generate legacy dollar placeholders.
10. Express verification through API response assertions or follow-up API calls.
11. Do not generate runtime fields such as lastResult, responseData, requestData, statusCode, duration, or errorMsg.
12. If the local code and this schema disagree, trust the local code for business intent and use this schema only to choose importable ids and apiUrl values.
13. If availableApis does not show the needed endpoint, fetch /test-flows/import-schema?serviceId=<serviceId>&apiSearch=<keyword> or the full schema for more detail.
14. Coordinates matter. Use posY for business depth/time order and posX for parallel lanes. Keep about 260-340px horizontal gap between siblings and 150-200px vertical gap between layers. If omitted, Probe Center will generate a graph-layered default layout.
15. Keep the flow API-focused. Avoid database/cache implementation details unless the user explicitly asks to manually add such nodes later.`

	return gin.H{
		"schemaName":    "probe-center-test-flow-import-lite",
		"schema":        "probe-center/test-flow-import@1",
		"view":          "lite",
		"contentType":   "application/json",
		"description":   "Lightweight custom schema for local AI assistants that can read the project codebase before generating Probe Center test flows.",
		"serviceId":     serviceID,
		"projectPrompt": projectPrompt,
		"usageMode": gin.H{
			"intendedFor": "Local AI with codebase access",
			"priority":    []string{"Read local code and business logic first", "Use schema as import contract and runtime id guide", "Generate meaningful feature test points instead of endpoint-only smoke flows"},
		},
		"aiPromptHint":     "Pair this lite schema with a requirement and the local code context. Ask the AI to read code first, follow projectPrompt when present, then return JSON only.",
		"aiPromptTemplate": aiPromptTemplate,
		"flowContract": gin.H{
			"requiredTopLevelFields":  []string{"schema", "version", "type", "name", "nodes", "edges"},
			"requiredNodeIdentity":    "Each node should provide nodeKey; key is accepted as an import alias. type is required.",
			"defaultedNodeFields":     []string{"sortOrder", "posX", "posY"},
			"acceptedNodeAliases":     gin.H{"key": "nodeKey"},
			"acceptedEdgeAliases":     gin.H{"source": "fromKey", "target": "toKey", "type": "edgeType"},
			"nodeTypeEnum":            []string{"root", "api"},
			"edgeTypeEnum":            []string{"child", "branch"},
			"variableReference":       gin.H{"type": "variable", "varName": "varName"},
			"scopedVariableReference": gin.H{"type": "variable", "varName": "alias.varName"},
			"legacyPlaceholder":       "Importer accepts old dollar-placeholder syntax for compatibility, but AI-generated JSON should prefer structured variable references.",
			"runtimeFieldsForbidden":  []string{"lastStatus", "lastResult", "result", "requestData", "responseData", "statusCode", "duration", "errorMsg"},
		},
		"authoringFocus": []string{
			"Read controller, service, DTO, and existing tests to infer the real API workflow.",
			"Prefer end-to-end business checks over isolated endpoint echo checks.",
			"Model the flow as a DAG: shared setup first, independent checks as branch fan-out, and true convergence as join nodes with allParents/allSuccess.",
			"If one node must wait for multiple upstream branches, set joinPolicy=allParents or allSuccess explicitly; do not leave it at anyParent.",
			"Do not make every endpoint a child of the previous endpoint unless the code shows a real data dependency.",
			"Keep generated flows centered on API calls and API assertions.",
			"Keep flows reusable by extracting dynamic ids and tokens into variables.",
		},
		"diagramDesignRules": gin.H{
			"antiPattern": "A flat serial conveyor belt where every node is connected by child edge only.",
			"shape":       "Top-down DAG. root/shared setup above; primary business path downward; sibling branch nodes spread left/right; join nodes centered below their parents.",
			"coordinates": "posY represents business depth/time order; posX represents parallel lanes. Use 260-340px x gaps and 150-200px y gaps.",
			"branchRule":  "Use edgeType=branch when downstream nodes share the same upstream data but do not depend on each other.",
			"joinRule":    "Use joinPolicy=allParents or allSuccess only when a target truly needs all upstream branches to finish. If a node depends on outputs from two or more branches, AI should set that joinPolicy explicitly instead of relying on the default anyParent.",
		},
		"apiBindingRule": gin.H{
			"matchBy":              "apiUrl first",
			"httpMethodPolicy":     "May be omitted or set to one allowed method from availableApis.",
			"detailSearchPath":     "/test-flows/import-schema?serviceId=<serviceId>&apiSearch=<keyword>",
			"fullSchemaPath":       "/test-flows/import-schema?serviceId=<serviceId>",
			"errorCode":            "FLOW_IMPORT_API_NOT_FOUND",
			"importerBehaviorHint": "Importer normalizes harmless URL formatting and chooses the first valid method when multiple methods are allowed.",
		},
		"assertionHints": []string{
			`statusCode assertions use {"type":"statusCode","expect":200}.`,
			`Response assertions should use source="response" and dot paths like "code" or "result.token".`,
		},
		"availableApiSummary":      buildFlowImportAPISummary(availableApis),
		"availableApisSample":      apiSample,
		"availableTestUserSummary": buildFlowImportTestUserSummary(availableTestUsers),
		"availableTestUsersSample": testUserSample,
		"availableScriptSummary":   buildFlowImportScriptSummary(availableScripts),
		"availableScriptsSample":   scriptSample,
	}
}

func limitFlowImportRefs(items []gin.H, limit int) []gin.H {
	if limit <= 0 || len(items) <= limit {
		return items
	}
	return items[:limit]
}

func buildFlowImportProjectPrompt(c *gin.Context) gin.H {
	serviceID, _ := strconv.Atoi(c.Query("serviceId"))
	if serviceID == 0 {
		return gin.H{
			"enabled": false,
			"note":    "No serviceId was provided, so no project prompt is attached.",
		}
	}

	var svc model.Service
	if err := store.DB.First(&svc, serviceID).Error; err != nil {
		return gin.H{
			"enabled":   false,
			"serviceId": serviceID,
			"note":      "Service was not found, so no project prompt is attached.",
		}
	}

	prompt := strings.TrimSpace(svc.AIPrompt)
	return gin.H{
		"enabled":     prompt != "",
		"serviceId":   svc.ID,
		"serviceName": svc.Name,
		"prompt":      prompt,
		"usage":       "Project-specific guidance for AI-generated test flows. Follow this when designing business scenarios, variable naming, assertions, and layout, unless it conflicts with the import contract.",
	}
}

func buildFlowImportScriptRefs(c *gin.Context) []gin.H {
	serviceID := strings.TrimSpace(c.Query("serviceId"))
	if serviceID == "" {
		return []gin.H{}
	}

	var scripts []model.SignAlgorithm
	query := store.DB.Where("status = ?", "compiled").Order("script_type asc, id asc")
	query = query.Where("service_id IS NULL OR service_id = ?", serviceID)
	query.Find(&scripts)

	result := make([]gin.H, 0, len(scripts))
	for _, script := range scripts {
		scriptType := script.ScriptType
		if scriptType == "" {
			scriptType = "sign"
		}
		scope := "global"
		if script.ServiceID != nil && *script.ServiceID > 0 {
			scope = "service"
		}
		result = append(result, gin.H{
			"id":           script.ID,
			"type":         scriptType,
			"scriptType":   scriptType,
			"status":       script.Status,
			"scope":        scope,
			"comment":      buildFlowImportScriptComment(scriptType),
			"usableIn":     buildFlowImportScriptUsableIn(scriptType),
			"usage":        "Use this exact script id as {\"type\":\"script\",\"scriptId\":<id>} in paramValues. The script runs when the node executes.",
			"inputShape":   buildFlowImportParamScriptInputShape(),
			"resultRule":   "If the script returns an object containing the param name, that property is used. If it returns an object with one property, that single value is used. Otherwise the primitive result is used; multi-property objects are JSON-stringified.",
			"paramExample": gin.H{"type": "script", "scriptId": script.ID},
		})
	}
	return result
}

func buildFlowImportScriptUsableIn(scriptType string) []string {
	usable := []string{"node.paramValues.<query|header|path|body|cookie>.<paramName>"}
	if scriptType == "variable" {
		usable = append(usable, "node.varCompute[]")
	}
	return usable
}

func buildFlowImportScriptComment(scriptType string) string {
	switch scriptType {
	case "variable":
		return "Variable script. Recommended for generating dynamic request params such as timestamps, ids, tokens, or values derived from current flow vars."
	case "sign":
		return "Sign script. It returns a string and can be used as a computed request param when the target API needs a signature-like value."
	default:
		return "Compiled script. It can be referenced by scriptId in paramValues."
	}
}

func buildFlowImportParamScriptInputShape() gin.H {
	return gin.H{
		"nodeKey":     "current node key",
		"paramName":   "current request param name",
		"paramType":   "query | header | path | body | cookie",
		"paramValues": "full request param object before script replacement",
		"vars":        "current flow variable pool snapshot",
	}
}

func buildFlowImportScriptSummary(scripts []gin.H) gin.H {
	byType := gin.H{}
	for _, script := range scripts {
		scriptType, _ := script["scriptType"].(string)
		if scriptType == "" {
			scriptType = "sign"
		}
		count, _ := byType[scriptType].(int)
		byType[scriptType] = count + 1
	}
	return gin.H{
		"compiledCount": len(scripts),
		"byType":        byType,
		"note":          "Only compiled scripts are listed. AI-generated flows should reference script ids from availableScripts only.",
	}
}

func buildFlowImportScriptIDs(scripts []gin.H, scriptType string) []uint {
	ids := make([]uint, 0)
	for _, script := range scripts {
		currentType, _ := script["scriptType"].(string)
		if currentType == "" {
			currentType = "sign"
		}
		if currentType != scriptType {
			continue
		}
		if id, ok := script["id"].(uint); ok {
			ids = append(ids, id)
		}
	}
	return ids
}

func buildFlowImportTestUserRefs(c *gin.Context) []gin.H {
	serviceID, _ := strconv.Atoi(c.Query("serviceId"))
	if serviceID == 0 {
		return []gin.H{}
	}

	var users []model.TestUser
	store.DB.
		Where("service_id = ?", serviceID).
		Order("name asc, id asc").
		Limit(200).
		Find(&users)

	result := make([]gin.H, 0, len(users))
	for _, user := range users {
		result = append(result, gin.H{
			"id":         user.ID,
			"testUserId": user.ID,
			"name":       user.Name,
			"usage":      "Use this id as node.testUserId. Root node can define the default user; non-root user nodes should also set userAlias.",
		})
	}
	return result
}

func buildFlowImportTestUserSummary(users []gin.H) gin.H {
	return gin.H{
		"count": len(users),
		"note":  "Only test user ids and names under the requested serviceId are listed. Headers and params are intentionally omitted from schema.",
	}
}

func buildFlowImportDBConnectionRefs(c *gin.Context) []gin.H {
	serviceID, _ := strconv.Atoi(c.Query("serviceId"))
	environment := strings.TrimSpace(c.Query("environment"))
	if serviceID == 0 {
		return []gin.H{}
	}

	var records []model.DBConnection
	query := store.DB.Where("service_id = ?", serviceID)
	if environment != "" {
		query = query.Where("environment = ?", environment)
	}
	query.Order("db_type asc, name asc, id asc").
		Limit(200).
		Find(&records)

	result := make([]gin.H, 0, len(records))
	for _, record := range records {
		result = append(result, gin.H{
			"id":          record.ID,
			"environment": record.Environment,
			"dbType":      strings.ToLower(record.DBType),
			"name":        record.Name,
			"host":        record.Host,
			"port":        record.Port,
			"database":    record.Database,
			"readonly":    record.Readonly,
			"description": record.Description,
			"usage":       "Use this id as paramValues.dbConnectionId in mysql or redis nodes. Passwords are never exposed in schema.",
		})
	}
	return result
}

func buildFlowImportDBConnectionSummary(items []gin.H) gin.H {
	byType := gin.H{}
	for _, item := range items {
		dbType, _ := item["dbType"].(string)
		if dbType == "" {
			dbType = "unknown"
		}
		count, _ := byType[dbType].(int)
		byType[dbType] = count + 1
	}
	return gin.H{
		"count":  len(items),
		"byType": byType,
		"note":   "Only connection metadata is listed. Use dbConnectionId in DB nodes; secrets are omitted.",
	}
}

func buildFlowImportAPIRefs(c *gin.Context) []gin.H {
	serviceID, _ := strconv.Atoi(c.Query("serviceId"))
	if serviceID == 0 {
		return []gin.H{}
	}
	apiSearch := strings.TrimSpace(c.Query("apiSearch"))
	if apiSearch == "" {
		apiSearch = strings.TrimSpace(c.Query("q"))
	}
	limit := queryLimit(c, 1200)
	if limit <= 0 {
		limit = 1200
	}
	if limit > 2000 {
		limit = 2000
	}

	var records []model.ApiRecord
	query := store.DB.Where("service_id = ?", serviceID)
	for _, term := range buildFlowImportAPISearchTerms(apiSearch) {
		like := "%" + term + "%"
		query = query.Where("(LOWER(url) LIKE ? OR LOWER(controller) LIKE ? OR LOWER(method_name) LIKE ?)", like, like, like)
	}
	if apiSearch != "" && len(buildFlowImportAPISearchTerms(apiSearch)) == 0 {
		like := "%" + strings.ToLower(apiSearch) + "%"
		query = query.Where("(LOWER(url) LIKE ? OR LOWER(controller) LIKE ? OR LOWER(method_name) LIKE ?)", like, like, like)
	}
	query.Order("deprecated asc, url asc, http_method asc, id desc").
		Limit(limit * 3).
		Find(&records)

	return buildFlowImportAPIRefItems(dedupeFlowImportAPIRecords(records))
}

func buildFlowImportAPIRefItems(records []model.ApiRecord) []gin.H {
	result := make([]gin.H, 0, len(records))
	seen := map[string]struct{}{}
	for _, record := range records {
		methods := splitAPIHTTPMethods(record.HttpMethod)
		if len(methods) == 0 {
			methods = []string{"GET"}
		}
		for _, method := range methods {
			key := method + " " + normalizeFlowImportAPIURL(record.URL)
			if _, exists := seen[key]; exists {
				continue
			}
			seen[key] = struct{}{}
			result = append(result, buildFlowImportAPIRefItem(record, method))
		}
	}
	return result
}

func buildFlowImportAPIRefItem(record model.ApiRecord, httpMethod string) gin.H {
	method := normalizeAPIHTTPMethod(httpMethod)
	if method == "" {
		method = firstAPIHTTPMethod(record.HttpMethod)
	}
	if method == "" {
		method = "GET"
	}
	item := gin.H{
		"id":         record.ID,
		"apiId":      record.ID,
		"apiUrl":     record.URL,
		"httpMethod": method,
		"deprecated": record.Deprecated,
		"usage":      "Use apiUrl to bind the API node. httpMethod may be omitted or set to one allowed method; when multiple methods are available the importer chooses the first valid method.",
	}
	if strings.TrimSpace(record.HttpMethod) != method {
		item["recordHttpMethod"] = record.HttpMethod
	}
	if record.Controller != "" {
		item["controller"] = record.Controller
	}
	if record.MethodName != "" {
		item["methodName"] = record.MethodName
	}
	return item
}

func normalizeAPIHTTPMethod(method string) string {
	return strings.ToUpper(strings.TrimSpace(method))
}

func splitAPIHTTPMethods(methods string) []string {
	seen := map[string]struct{}{}
	result := make([]string, 0, 2)
	for _, part := range strings.FieldsFunc(methods, func(r rune) bool {
		return r == ',' || r == ';' || r == '/' || r == '|' || r == ' ' || r == '\t' || r == '\n' || r == '\r'
	}) {
		method := normalizeAPIHTTPMethod(part)
		if method == "" {
			continue
		}
		if method == "ALL" {
			return []string{"GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"}
		}
		if _, exists := seen[method]; exists {
			continue
		}
		seen[method] = struct{}{}
		result = append(result, method)
	}
	return result
}

func firstAPIHTTPMethod(methods string) string {
	items := splitAPIHTTPMethods(methods)
	if len(items) == 0 {
		return ""
	}
	return items[0]
}

func apiRecordAllowsHTTPMethod(recordMethods string, requestedMethod string) bool {
	requestedItems := splitAPIHTTPMethods(requestedMethod)
	if len(requestedItems) == 0 {
		return true
	}
	allowed := splitAPIHTTPMethods(recordMethods)
	allowedSet := make(map[string]struct{}, len(allowed))
	for _, method := range splitAPIHTTPMethods(recordMethods) {
		allowedSet[method] = struct{}{}
	}
	for _, requested := range requestedItems {
		if _, ok := allowedSet[requested]; ok {
			return true
		}
	}
	return false
}

func selectFlowAPIHTTPMethod(recordMethods string, requestedMethod string) string {
	for _, requested := range splitAPIHTTPMethods(requestedMethod) {
		if apiRecordAllowsHTTPMethod(recordMethods, requested) {
			return requested
		}
	}
	return firstAPIHTTPMethod(recordMethods)
}

func selectFlowAPIRecordByMethod(records []model.ApiRecord, requestedMethod string) (model.ApiRecord, string, bool) {
	if len(records) == 0 {
		return model.ApiRecord{}, "", false
	}
	for _, record := range records {
		if method := selectFlowAPIHTTPMethod(record.HttpMethod, requestedMethod); method != "" && apiRecordAllowsHTTPMethod(record.HttpMethod, requestedMethod) {
			return record, method, true
		}
	}
	method := selectFlowAPIHTTPMethod(records[0].HttpMethod, "")
	if method == "" {
		method = "GET"
	}
	return records[0], method, true
}

func applyAPIHTTPMethodOverride(api *model.ApiRecord, requestedMethod string) error {
	if api == nil {
		return nil
	}
	requestedItems := splitAPIHTTPMethods(requestedMethod)
	if len(requestedItems) == 0 {
		if selected := firstAPIHTTPMethod(api.HttpMethod); selected != "" {
			api.HttpMethod = selected
		}
		return nil
	}
	for _, requested := range requestedItems {
		if apiRecordAllowsHTTPMethod(api.HttpMethod, requested) {
			api.HttpMethod = requested
			return nil
		}
	}
	requested := strings.Join(requestedItems, ", ")
	return fmt.Errorf("httpMethod %s is not allowed by API record %d (%s %s)", requested, api.ID, api.HttpMethod, api.URL)
}

func buildFlowImportAPISummary(apis []gin.H) gin.H {
	byMethod := gin.H{}
	for _, api := range apis {
		method, _ := api["httpMethod"].(string)
		if method == "" {
			method = "UNKNOWN"
		}
		count, _ := byMethod[method].(int)
		byMethod[method] = count + 1
	}
	return gin.H{
		"count":    len(apis),
		"byMethod": byMethod,
		"note":     "Only deduplicated APIs under the requested serviceId are listed. Imported api nodes are bound by apiUrl first; httpMethod may be omitted or set to any method allowed by that API record.",
	}
}

type flowImportAPICandidateScore struct {
	record model.ApiRecord
	score  int
	reason string
}

func normalizeFlowImportAPIURL(raw string) string {
	text := strings.TrimSpace(raw)
	if text == "" {
		return ""
	}
	if parsed, err := url.Parse(text); err == nil && parsed.Scheme != "" && parsed.Host != "" {
		text = parsed.EscapedPath()
		if text == "" {
			text = parsed.Path
		}
	}
	if idx := strings.IndexAny(text, "?#"); idx >= 0 {
		text = text[:idx]
	}
	text = strings.TrimSpace(text)
	if text == "" {
		return ""
	}
	if !strings.HasPrefix(text, "/") {
		text = "/" + text
	}
	for strings.Contains(text, "//") {
		text = strings.ReplaceAll(text, "//", "/")
	}
	if len(text) > 1 {
		text = strings.TrimRight(text, "/")
	}
	return text
}

func buildFlowImportAPISearchTerms(apiURL string) []string {
	tokens := flowImportAPITokens(apiURL)
	result := make([]string, 0, 4)
	seen := map[string]struct{}{}
	for _, token := range tokens {
		if len(token) < 3 {
			continue
		}
		if isFlowImportAPIGenericToken(token) {
			continue
		}
		if _, exists := seen[token]; exists {
			continue
		}
		seen[token] = struct{}{}
		result = append(result, token)
		if len(result) >= 4 {
			break
		}
	}
	return result
}

func isFlowImportAPIGenericToken(token string) bool {
	switch token {
	case "api", "client", "server", "public", "private", "v1", "v2", "v3", "get", "post", "put", "delete", "query":
		return true
	default:
		return false
	}
}

func flowImportAPITokens(values ...string) []string {
	seen := map[string]struct{}{}
	result := make([]string, 0)
	for _, value := range values {
		var b strings.Builder
		flush := func() {
			token := strings.ToLower(strings.TrimSpace(b.String()))
			b.Reset()
			if token == "" {
				return
			}
			if _, exists := seen[token]; exists {
				return
			}
			seen[token] = struct{}{}
			result = append(result, token)
		}
		for _, r := range value {
			if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
				if r >= 'A' && r <= 'Z' && b.Len() > 0 {
					flush()
				}
				b.WriteRune(r)
			} else {
				flush()
			}
		}
		flush()
	}
	return result
}

func scoreFlowImportAPICandidate(targetURL string, targetMethod string, record model.ApiRecord) (int, string) {
	targetNormalized := normalizeFlowImportAPIURL(targetURL)
	recordNormalized := normalizeFlowImportAPIURL(record.URL)
	score := 0
	reasons := make([]string, 0, 4)

	if targetMethod != "" && apiRecordAllowsHTTPMethod(record.HttpMethod, targetMethod) {
		score += 20
		reasons = append(reasons, "method")
	} else if targetMethod != "" {
		score -= 10
	}
	if targetNormalized != "" && targetNormalized == recordNormalized {
		score += 500
		reasons = append(reasons, "normalized-url")
	}
	if targetNormalized != "" && strings.HasSuffix(recordNormalized, targetNormalized) {
		score += 120
		reasons = append(reasons, "url-suffix")
	}
	if targetNormalized != "" && strings.Contains(recordNormalized, targetNormalized) {
		score += 80
		reasons = append(reasons, "url-contains")
	}

	targetTokens := flowImportAPITokens(targetNormalized)
	recordTokens := flowImportAPITokens(recordNormalized, record.Controller, record.MethodName)
	recordTokenSet := make(map[string]struct{}, len(recordTokens))
	for _, token := range recordTokens {
		recordTokenSet[token] = struct{}{}
	}
	common := 0
	for _, token := range targetTokens {
		if isFlowImportAPIGenericToken(token) {
			continue
		}
		if _, ok := recordTokenSet[token]; ok {
			common++
		}
	}
	if common > 0 {
		score += common * 35
		reasons = append(reasons, fmt.Sprintf("token-overlap:%d", common))
	}

	targetSegments := strings.Split(strings.Trim(targetNormalized, "/"), "/")
	recordSegments := strings.Split(strings.Trim(recordNormalized, "/"), "/")
	suffix := 0
	for i, j := len(targetSegments)-1, len(recordSegments)-1; i >= 0 && j >= 0; i, j = i-1, j-1 {
		if !strings.EqualFold(targetSegments[i], recordSegments[j]) {
			break
		}
		suffix++
	}
	if suffix > 0 {
		score += suffix * 25
		reasons = append(reasons, fmt.Sprintf("segment-suffix:%d", suffix))
	}

	if len(reasons) == 0 {
		reasons = append(reasons, "fallback")
	}
	return score, strings.Join(reasons, ",")
}

func dedupeFlowImportAPIRecords(records []model.ApiRecord) []model.ApiRecord {
	seen := make(map[string]struct{}, len(records))
	result := make([]model.ApiRecord, 0, len(records))
	for _, record := range records {
		key := strings.ToUpper(strings.TrimSpace(record.HttpMethod)) + " " + normalizeFlowImportAPIURL(record.URL)
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		result = append(result, record)
	}
	return result
}

func buildFlowImportAPIRepairPrompt(serviceID uint, nodeKey string, method string, apiURL string, normalizedURL string, searchTerms []string, candidateQuality string) string {
	searchHint := ""
	if len(searchTerms) > 0 {
		searchHint = fmt.Sprintf(" Relevant search terms: %s. Fetch /test-flows/import-schema?serviceId=%d&apiSearch=%s to narrow availableApis if needed.",
			strings.Join(searchTerms, ", "), serviceID, url.QueryEscape(searchTerms[0]))
	}
	return fmt.Sprintf("Fix node %s in this Probe Center test-flow JSON. The API %s %s does not exist in serviceId=%d (normalized path: %s). Choose an availableApis item from /test-flows/import-schema?serviceId=%d or the suggested apiSearch schema by matching apiUrl first; set httpMethod to one allowed method or omit it so Probe Center can choose the first valid method. Candidate quality is %s; low quality means do not blindly choose /health or unrelated endpoints. Preserve the flow intent, replace only invalid apiUrl/httpMethod/apiId fields, and return JSON only.%s",
		nodeKey, method, apiURL, serviceID, normalizedURL, serviceID, candidateQuality, searchHint)
}

func buildFlowImportSuggestedSchemaPaths(serviceID uint, searchTerms []string) []string {
	result := []string{fmt.Sprintf("/test-flows/import-schema?serviceId=%d", serviceID)}
	for _, term := range searchTerms {
		result = append(result, fmt.Sprintf("/test-flows/import-schema?serviceId=%d&apiSearch=%s", serviceID, url.QueryEscape(term)))
	}
	return result
}

func buildFlowImportAPICandidates(serviceID uint, apiURL string, httpMethod string, limit int) []gin.H {
	if limit <= 0 {
		limit = 10
	}
	method := strings.ToUpper(strings.TrimSpace(httpMethod))

	var records []model.ApiRecord
	store.DB.Where("service_id = ?", serviceID).
		Order("deprecated asc, id desc").
		Limit(2000).
		Find(&records)
	records = dedupeFlowImportAPIRecords(records)

	scored := make([]flowImportAPICandidateScore, 0, len(records))
	for _, record := range records {
		score, reason := scoreFlowImportAPICandidate(apiURL, method, record)
		scored = append(scored, flowImportAPICandidateScore{record: record, score: score, reason: reason})
	}
	sort.SliceStable(scored, func(i, j int) bool {
		if scored[i].score != scored[j].score {
			return scored[i].score > scored[j].score
		}
		leftMethod := apiRecordAllowsHTTPMethod(scored[i].record.HttpMethod, method)
		rightMethod := apiRecordAllowsHTTPMethod(scored[j].record.HttpMethod, method)
		if leftMethod != rightMethod {
			return leftMethod
		}
		if scored[i].record.Deprecated != scored[j].record.Deprecated {
			return !scored[i].record.Deprecated
		}
		if scored[i].record.URL != scored[j].record.URL {
			return scored[i].record.URL < scored[j].record.URL
		}
		return scored[i].record.ID > scored[j].record.ID
	})

	items := make([]gin.H, 0, limit)
	for _, item := range scored {
		if len(items) >= limit {
			break
		}
		candidateMethod := method
		if !apiRecordAllowsHTTPMethod(item.record.HttpMethod, candidateMethod) {
			candidateMethod = firstAPIHTTPMethod(item.record.HttpMethod)
		}
		ref := buildFlowImportAPIRefItem(item.record, candidateMethod)
		ref["matchScore"] = item.score
		ref["matchReason"] = item.reason
		items = append(items, ref)
	}
	return items
}

func firstFlowImportScriptID(scripts []gin.H) interface{} {
	if len(scripts) == 0 {
		return "<availableScripts[].id>"
	}
	if id, ok := scripts[0]["id"]; ok {
		return id
	}
	return "<availableScripts[].id>"
}

func buildFlowImportSchemaResponseV2(c *gin.Context) gin.H {
	projectPrompt := buildFlowImportProjectPrompt(c)
	availableScripts := buildFlowImportScriptRefs(c)
	availableApis := buildFlowImportAPIRefs(c)
	availableTestUsers := buildFlowImportTestUserRefs(c)
	availableVariableScriptIDs := buildFlowImportScriptIDs(availableScripts, "variable")
	availableSignScriptIDs := buildFlowImportScriptIDs(availableScripts, "sign")
	exampleScriptID := firstFlowImportScriptID(availableScripts)
	apiURLValues := make([]string, 0, len(availableApis))
	for _, api := range availableApis {
		if apiURL, ok := api["apiUrl"].(string); ok && apiURL != "" {
			apiURLValues = append(apiURLValues, apiURL)
		}
	}
	apiURLSchema := gin.H{
		"type":        "string",
		"description": "Must exactly match an availableApis[].apiUrl for the selected serviceId. Do not invent project API paths.",
	}
	if len(apiURLValues) > 0 {
		apiURLSchema["enum"] = apiURLValues
	}

	scriptParamValueSchema := gin.H{
		"type":                 "object",
		"required":             []string{"type", "scriptId"},
		"additionalProperties": false,
		"properties": gin.H{
			"type":     gin.H{"type": "string", "const": "script"},
			"scriptId": gin.H{"type": "integer", "description": "Must be one of availableScripts[].id."},
		},
		"description": "Runtime computed request param. The compiled script runs before the request is sent.",
	}
	variableRefValueSchema := gin.H{
		"type":                 "object",
		"required":             []string{"type", "varName"},
		"additionalProperties": false,
		"properties": gin.H{
			"type":    gin.H{"type": "string", "enum": []string{"variable", "var", "flowVar"}},
			"varName": gin.H{"type": "string", "description": "Flow variable name, for example token, requestId, or buyer.token."},
			"name":    gin.H{"type": "string", "description": "Legacy alias accepted by importer; generated JSON should use varName."},
		},
		"description": "Structured flow variable reference. AI-generated JSON should use this instead of legacy dollar-placeholder syntax. The importer still accepts old placeholder strings for existing JSON.",
	}
	varComputeRuleSchema := gin.H{
		"type":                 "object",
		"required":             []string{"trigger", "scriptId"},
		"additionalProperties": false,
		"properties": gin.H{
			"enabled":  gin.H{"type": "boolean", "description": "Optional switch. false disables the compute rule."},
			"trigger":  gin.H{"type": "string", "enum": []string{"beforeRequest", "afterResponse"}, "description": "beforeRequest runs after varMapping and before variable reference resolution. afterResponse runs after the response is received."},
			"varName":  gin.H{"type": "string", "description": "Optional target variable name. If empty and the script returns an object, every top-level property is written to the flow variable pool."},
			"scriptId": gin.H{"type": "integer", "description": "Prefer an availableScripts[].id whose scriptType is variable."},
		},
	}
	statusCodeAssertionSchema := gin.H{
		"type":                 "object",
		"required":             []string{"type", "expect"},
		"additionalProperties": false,
		"properties": gin.H{
			"type":   gin.H{"type": "string", "const": "statusCode"},
			"expect": gin.H{"type": "integer"},
		},
	}
	fieldAssertionSchema := gin.H{
		"type":     "object",
		"required": []string{"type", "source", "field"},
		"properties": gin.H{
			"type":   gin.H{"type": "string", "enum": []string{"fieldExists", "fieldEquals", "fieldContains", "fieldType"}},
			"source": gin.H{"type": "string", "enum": []string{"response", "header", "query", "body"}, "description": "response means response JSON body; body means request body."},
			"field":  gin.H{"type": "string", "description": "Dot path without JSONPath prefix, for example code or result.token. Do not use $.code."},
			"expect": gin.H{"type": []string{"string", "number", "boolean", "null"}},
		},
	}
	assertionsSchema := gin.H{
		"type":        []string{"array", "string", "null"},
		"description": "Assertion array. statusCode assertions must be {\"type\":\"statusCode\",\"expect\":200}; do not include source or field. Response JSON assertions use source=response and dot paths such as code, not source=body or $.code.",
		"items":       gin.H{"oneOf": []gin.H{statusCodeAssertionSchema, fieldAssertionSchema}},
	}
	conditionSchema := gin.H{
		"type":        []string{"object", "string", "null"},
		"description": "Optional execution condition based on the flow variable pool. Global variables use plain names like token. Scoped user variables use alias-prefixed names like buyer.token.",
		"properties": gin.H{
			"enabled": gin.H{"type": "boolean", "description": "Optional switch. false means skip/ignore this node or edge."},
			"field":   gin.H{"type": "string", "description": "Variable name in the flow variable pool, for example token or buyer.userId."},
			"op":      gin.H{"type": "string", "enum": []string{"==", "!=", "contains", "exists"}},
			"value":   gin.H{"type": []string{"string", "number", "boolean", "null"}},
		},
	}
	nodeSchema := gin.H{
		"type":     "object",
		"required": []string{"type"},
		"properties": gin.H{
			"key":        gin.H{"type": "string", "description": "Accepted import alias for nodeKey. Prefer nodeKey in generated JSON."},
			"nodeKey":    gin.H{"type": "string", "description": "Stable node id, for example n1, n2. Prefer this field; key is accepted as an import alias. One of nodeKey/key is required by the importer."},
			"serviceId":  gin.H{"type": "integer", "description": "Optional service/project id for this node. Omit or set to the imported flow serviceId for the main project; set another available project id for cross-project API calls."},
			"type":       gin.H{"type": "string", "enum": []string{"root", "api"}, "description": "AI-generated flows should use only root and api nodes. The importer may still accept legacy DB nodes, but schema generation does not recommend them."},
			"sortOrder":  gin.H{"type": "integer", "description": "Display and persistence order. Optional; importer defaults to node array order."},
			"apiId":      gin.H{"type": []string{"integer", "null"}, "description": "Optional local API record id. Prefer apiUrl + httpMethod for portable AI-generated flows."},
			"apiUrl":     apiURLSchema,
			"httpMethod": gin.H{"type": "string", "enum": []string{"GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"}, "description": "Must match the selected availableApis[].httpMethod for the same apiUrl."},
			"paramValues": gin.H{
				"type":        []string{"object", "array", "string", "null"},
				"description": "For api nodes, request params grouped by query/header/path/body/cookie. Use structured variable references instead of legacy dollar-placeholder syntax.",
				"examples": []gin.H{
					{"query": gin.H{"requestId": gin.H{"type": "variable", "varName": "requestId"}, "timestamp": gin.H{"type": "script", "scriptId": 1}}},
					{"header": gin.H{"Authorization": gin.H{"type": "variable", "varName": "buyer.token"}}, "body": gin.H{"message": "hello"}},
				},
			},
			"assertions": assertionsSchema,
			"varExtract": gin.H{
				"type":        []string{"object", "array", "string", "null"},
				"description": "Variable extraction paths support dot paths and array indexes, for example result.token, result.items[0].id, and result.items[-1].createdAt. When a node has userAlias, simple names such as token are stored as alias.token. If a value must stay global, prefix the variable name with global., for example global.requestId.",
			},
			"autoVarOutput": gin.H{
				"type":        "boolean",
				"description": "Default false. When true, response JSON is automatically flattened into flow variables; scoped user nodes write those values under userAlias.*. When false, only varExtract and varCompute declarations produce variables.",
			},
			"varMapping": gin.H{
				"type":        []string{"object", "array", "string", "null"},
				"description": "Map request target paths to flow variable names before script params run, for example {\"query.requestId\":\"requestId\", \"body.userId\":\"buyer.userId\"}.",
			},
			"varCompute": gin.H{
				"type":        []string{"array", "string", "null"},
				"description": "Optional computed variable rules. Use variable scripts to write new values into the flow variable pool before the request or after the response.",
				"items":       varComputeRuleSchema,
				"examples": []gin.H{
					{"trigger": "beforeRequest", "varName": "timestamp", "scriptId": exampleScriptID},
					{"trigger": "afterResponse", "scriptId": exampleScriptID},
				},
			},
			"testUserId":    gin.H{"type": "integer", "description": "Optional test user id. Prefer one of availableTestUsers[].testUserId when present. Root node defines the default global user. A non-root node that sets testUserId should also set userAlias."},
			"userName":      gin.H{"type": "string", "description": "Display name for root/user nodes."},
			"userAlias":     gin.H{"type": "string", "description": "Optional user namespace alias for non-root nodes, for example buyer or seller. User variables and node outputs are written under alias.*. Keep it empty for the root/default global user."},
			"description":   gin.H{"type": "string"},
			"condition":     conditionSchema,
			"joinPolicy":    gin.H{"type": "string", "enum": []string{"anyParent", "allParents", "allSuccess"}, "description": "anyParent runs when any enabled upstream edge reaches this node. allParents waits until every enabled upstream parent reaches a terminal state. allSuccess also requires all upstream parents to be successful."},
			"executionMode": gin.H{"type": "string", "enum": []string{"oncePerPath", "oncePerFlow"}, "description": "oncePerPath allows a node to execute for each DFS path. oncePerFlow executes the node at most once per flow run."},
			"posX":          gin.H{"type": "integer", "description": "Optional canvas x coordinate. If omitted or 0, importer generates a graph-layered default layout."},
			"posY":          gin.H{"type": "integer", "description": "Optional canvas y coordinate. If omitted or 0, importer generates a graph-layered default layout."},
		},
		"definitions": gin.H{
			"scriptParamValue": scriptParamValueSchema,
			"variableRefValue": variableRefValueSchema,
		},
	}

	edgeSchema := gin.H{
		"type":     "object",
		"required": []string{"fromKey", "toKey", "edgeType"},
		"properties": gin.H{
			"source":  gin.H{"type": "string", "description": "Accepted import alias for fromKey. Prefer fromKey in generated JSON."},
			"target":  gin.H{"type": "string", "description": "Accepted import alias for toKey. Prefer toKey in generated JSON."},
			"type":    gin.H{"type": "string", "enum": []string{"child", "branch"}, "description": "Accepted import alias for edgeType. Prefer edgeType in generated JSON."},
			"fromKey": gin.H{"type": "string", "description": "Source nodeKey."},
			"toKey":   gin.H{"type": "string", "description": "Target nodeKey."},
			"edgeType": gin.H{
				"type":        "string",
				"enum":        []string{"child", "branch"},
				"description": "child is the main sequential edge. branch is a fork edge from an already defined upstream node to another api node, used for fan-out workflows.",
			},
			"condition": conditionSchema,
			"weight":    gin.H{"type": "integer", "description": "DFS branch ordering weight. Lower numbers execute first. Default is 100."},
		},
		"description": "Directed edge. Use branch for fork/fan-out paths such as one login node feeding multiple downstream APIs. A branch can also have condition {enabled:false} or a variable condition.",
	}

	flowSchema := gin.H{
		"type":     "object",
		"required": []string{"schema", "version", "type", "name", "nodes", "edges"},
		"properties": gin.H{
			"schema":      gin.H{"type": "string", "const": "probe-center/test-flow-import@1"},
			"version":     gin.H{"type": "string", "const": "1.0"},
			"type":        gin.H{"type": "string", "const": "probe-center-test-flow"},
			"name":        gin.H{"type": "string"},
			"description": gin.H{"type": "string"},
			"nodes":       gin.H{"type": "array", "items": nodeSchema},
			"edges": gin.H{
				"type":        "array",
				"items":       edgeSchema,
				"description": "Use child edges for the primary path and branch edges for forked fan-out paths. Runtime execution is weighted DFS from root nodes. Outgoing edges are sorted by weight asc, then child before branch, then node order. joinPolicy controls whether a target waits for all upstream parents.",
			},
		},
	}

	example := portableFlowDoc{
		Schema:      "probe-center/test-flow-import@1",
		Version:     "1.0",
		Type:        "probe-center-test-flow",
		Name:        "generic-order-submit",
		Description: "Example flow generated from schema",
		Nodes: []portableFlowNode{
			{NodeKey: "n1", Type: "root", SortOrder: 0, TestUserID: 0, PosX: 200, PosY: 50},
			{
				NodeKey:     "n2",
				Type:        "api",
				SortOrder:   1,
				ApiUrl:      "/example/session/create",
				HttpMethod:  "POST",
				ParamValues: map[string]interface{}{"body": map[string]interface{}{"deviceId": map[string]interface{}{"type": "variable", "varName": "deviceId"}}},
				Assertions:  []map[string]interface{}{{"type": "statusCode", "expect": 200}},
				VarExtract:  map[string]interface{}{"token": "result.token", "requestId": "result.requestId"},
				Description: "create global session variables",
				PosX:        340,
				PosY:        220,
			},
			{
				NodeKey:    "n3",
				Type:       "api",
				SortOrder:  2,
				ApiUrl:     "/example/order/submit",
				HttpMethod: "POST",
				ParamValues: map[string]interface{}{
					"header": map[string]interface{}{"Authorization": map[string]interface{}{"type": "variable", "varName": "token"}},
					"body": map[string]interface{}{
						"requestId": map[string]interface{}{"type": "variable", "varName": "requestId"},
						"timestamp": map[string]interface{}{"type": "script", "scriptId": exampleScriptID},
					},
				},
				Assertions:  []map[string]interface{}{{"type": "statusCode", "expect": 200}},
				Description: "submit order with global variables",
				PosX:        520,
				PosY:        380,
			},
		},
		Edges: []flowEdgeReq{{FromKey: "n1", ToKey: "n2", EdgeType: "child"}, {FromKey: "n2", ToKey: "n3", EdgeType: "child"}},
	}

	branchExample := gin.H{
		"schema":      "probe-center/test-flow-import@1",
		"version":     "1.0",
		"type":        "probe-center-test-flow",
		"name":        "multi-user-review-workflow",
		"description": "Example fork workflow with one global user and two scoped users. buyer.* and reviewer.* stay isolated, while requestId remains global.",
		"nodes": []gin.H{
			{"nodeKey": "n1", "type": "root", "sortOrder": 0, "testUserId": 0, "userName": "default user", "posX": 220, "posY": 40},
			{
				"nodeKey":     "n2",
				"type":        "api",
				"sortOrder":   1,
				"apiUrl":      "/example/session/bootstrap",
				"httpMethod":  "POST",
				"paramValues": gin.H{"body": gin.H{"requestSource": "ai-demo", "operator": gin.H{"type": "variable", "varName": "operatorName"}}},
				"assertions":  []gin.H{{"type": "statusCode", "expect": 200}, {"type": "fieldEquals", "source": "response", "field": "code", "expect": 0}},
				"varExtract":  gin.H{"requestId": "result.requestId", "token": "result.token"},
				"description": "bootstrap global variables shared by downstream users",
				"posX":        360,
				"posY":        210,
			},
			{
				"nodeKey":    "n3",
				"type":       "api",
				"sortOrder":  2,
				"apiUrl":     "/example/buyer/login",
				"httpMethod": "POST",
				"testUserId": 101,
				"userAlias":  "buyer",
				"paramValues": gin.H{
					"header": gin.H{"Authorization": gin.H{"type": "variable", "varName": "token"}},
					"body": gin.H{
						"requestId": gin.H{"type": "variable", "varName": "requestId"},
						"mobile":    gin.H{"type": "variable", "varName": "buyer.mobile"},
					},
				},
				"assertions":  []gin.H{{"type": "statusCode", "expect": 200}},
				"varExtract":  gin.H{"sessionToken": "result.sessionToken", "userId": "result.userId"},
				"description": "buyer scoped login, outputs become buyer.sessionToken and buyer.userId",
				"condition":   gin.H{"field": "requestId", "op": "exists", "value": ""},
				"posX":        260,
				"posY":        390,
			},
			{
				"nodeKey":    "n4",
				"type":       "api",
				"sortOrder":  3,
				"apiUrl":     "/example/reviewer/login",
				"httpMethod": "POST",
				"testUserId": 202,
				"userAlias":  "reviewer",
				"paramValues": gin.H{
					"header": gin.H{"Authorization": gin.H{"type": "variable", "varName": "token"}},
					"body": gin.H{
						"requestId": gin.H{"type": "variable", "varName": "requestId"},
						"email":     gin.H{"type": "variable", "varName": "reviewer.email"},
					},
				},
				"assertions":  []gin.H{{"type": "statusCode", "expect": 200}},
				"varExtract":  gin.H{"sessionToken": "result.sessionToken"},
				"description": "reviewer scoped login, outputs become reviewer.sessionToken",
				"condition":   gin.H{"field": "requestId", "op": "exists", "value": ""},
				"posX":        560,
				"posY":        390,
			},
			{
				"nodeKey":    "n5",
				"type":       "api",
				"sortOrder":  4,
				"apiUrl":     "/example/review/submit",
				"httpMethod": "POST",
				"paramValues": gin.H{
					"header": gin.H{"Authorization": gin.H{"type": "variable", "varName": "reviewer.sessionToken"}},
					"body": gin.H{
						"requestId": gin.H{"type": "variable", "varName": "requestId"},
						"buyerId":   gin.H{"type": "variable", "varName": "buyer.userId"},
						"comment":   "approved",
					},
				},
				"assertions":  []gin.H{{"type": "statusCode", "expect": 200}},
				"description": "global requestId + scoped buyer/reviewer variables together",
				"condition":   gin.H{"field": "buyer.userId", "op": "exists", "value": ""},
				"posX":        430,
				"posY":        570,
			},
		},
		"edges": []gin.H{
			{"fromKey": "n1", "toKey": "n2", "edgeType": "child"},
			{"fromKey": "n2", "toKey": "n3", "edgeType": "child"},
			{"fromKey": "n2", "toKey": "n4", "edgeType": "branch", "condition": gin.H{"field": "requestId", "op": "exists", "value": ""}},
			{"fromKey": "n3", "toKey": "n5", "edgeType": "child"},
			{"fromKey": "n4", "toKey": "n5", "edgeType": "branch"},
		},
	}

	aiPromptTemplate := `Generate Probe Center test-flow JSON only. Do not output markdown or explanations.
Rules:
1. Output a single flow object or an array of flow objects.
2. Required top-level fields: schema, version, type, name, nodes, edges.
3. Keep only reusable test config; do not include runtime fields such as lastResult, result, responseData, requestData, statusCode, duration, or errorMsg.
4. If projectPrompt is present in this schema, treat it as project-specific business guidance and follow it unless it conflicts with the import contract.
5. paramValues, assertions, varExtract, varMapping, varCompute, and condition should be normal nested JSON, not stringified JSON.
6. Use structured variable references instead of dollar-placeholder syntax: {"type":"variable","varName":"varName"} for global variables and {"type":"variable","varName":"alias.varName"} for scoped variables. Do not generate legacy dollar placeholders.
7. For runtime request params use {"type":"script","scriptId":scriptId}; scriptId must come from availableScripts.
8. Long integer params such as timestamp, millisecond timestamp, and snowflake id must be plain decimal strings, for example "1777350157272"; do not use scientific notation.
9. statusCode assertions must be {"type":"statusCode","expect":200}; do not include source or field.
10. To assert response JSON body fields, use source="response" and a dot path field such as "code" or "result.token". Do not use source="body" for response JSON, and do not use JSONPath prefixes such as "$.code".
11. Variable extraction paths support array indexes, for example result.items[0].id and result.items[-1].createdAt.
12. Prefer nodeKey on nodes. Import also accepts key as an alias, but nodeKey is canonical.
13. Prefer fromKey/toKey/edgeType on edges. Import also accepts source/target/type aliases.
14. Use edgeType="child" for the primary sequential path.
15. Use edgeType="branch" to create fork/fan-out paths from one upstream node to another api node, for example login -> profile as child and login -> recommend as branch.
16. Do not connect every node as child just because endpoints appear in that order. If two checks share the same upstream token/id but do not depend on each other, they are parallel branch siblings.
17. Lay out coordinates as a readable top-down diagram: posY is dependency depth/time, posX is lane. Put branches left/right with 260-340px x gaps, and layers 150-200px apart vertically. Avoid long horizontal conveyor-belt layouts.
18. Runtime execution is weighted DFS from root nodes. Sort outgoing edges by edge.weight ascending, then child before branch, then node order. Use weight to make branch order deterministic.
19. Edge conditions are allowed: {"enabled":false} disables/ignores an edge; {"field":"token","op":"exists","value":""} lets the edge run only when the variable condition passes.
20. autoVarOutput defaults to false. Keep it false unless the user explicitly wants automatic response variable output; otherwise declare outputs with varExtract or varCompute.
21. varCompute is optional. When needed, use an array of rules like {"trigger":"beforeRequest","varName":"timestamp","scriptId":123}. Prefer variable scripts. If varName is omitted and the script returns an object, each top-level property is written into the flow variable pool.
22. For importable flows, every api node apiUrl must come from availableApis. Match APIs by apiUrl first; httpMethod may be omitted or set to one method allowed by that API record. If availableApis is empty, truncated, or does not contain a needed endpoint, fetch /test-flows/import-schema?serviceId=<serviceId>&apiSearch=<keyword> and choose from that list, or ask the user to sync the service API docs first.
23. For script params, use ids from availableVariableScriptIds or availableSignScriptIds. For varCompute, prefer availableVariableScriptIds.
24. For test users, use ids from availableTestUsers[].testUserId. If a non-root node sets testUserId, it should also set userAlias such as buyer, seller, or reviewer. User variables and outputs from that node are stored under alias.*. Different aliases can directly reference each other, for example reviewer nodes may use {"type":"variable","varName":"buyer.token"}.
25. Do not omit truly global variables. Variables that must be shared across aliases or downstream nodes should remain global. In a scoped user node, emit them with names like global.requestId or global.orderNo so they are stored without the alias prefix.
26. Generate only root and api nodes.
27. Keep the flow API-focused. Express verification through API response assertions or follow-up API calls.
28. joinPolicy controls upstream waiting: anyParent means one upstream can trigger; allParents waits for all enabled upstream parents to finish; allSuccess requires all enabled upstream parents to succeed.
29. If a node consumes data from multiple upstream branches, you should set joinPolicy=allParents or allSuccess explicitly. Do not leave the node at default anyParent in that case.
30. executionMode can be oncePerPath or oncePerFlow. Prefer oncePerFlow for real join nodes so they do not run repeatedly after the first successful convergence.`

	return gin.H{
		"schemaName":       "probe-center-test-flow-import",
		"schema":           "probe-center/test-flow-import@1",
		"contentType":      "application/json",
		"importPath":       "/test-flows/import?serviceId=<serviceId>",
		"importMode":       "Paste raw AI-generated flow JSON into the import dialog.",
		"description":      "Schema for generating and importing Probe Center test flows. Supports one flow object or an array of flow objects.",
		"exportNote":       "Exported flow JSON contains reusable config only, without runtime result fields.",
		"aiPromptHint":     "Feed aiPromptTemplate and projectPrompt to an AI with your development requirement, and ask it to return a flow object or array only.",
		"aiPromptTemplate": aiPromptTemplate,
		"projectPrompt":    projectPrompt,
		"numberFormatRules": gin.H{
			"longIntegerAsString": true,
			"appliesTo":           []string{"timestamp", "millisecond timestamp", "snowflake id", "large integer request params"},
			"requiredFormat":      "plain decimal string",
			"validExample":        "1777350157272",
			"invalidExample":      "1.777350157272e+12",
			"description":         "Use plain decimal strings for long integer params to avoid Java Long parsing failures.",
		},
		"assertionRules": gin.H{
			"statusCode": gin.H{
				"required":  []string{"type", "expect"},
				"forbidden": []string{"source", "field"},
				"example":   gin.H{"type": "statusCode", "expect": 200},
			},
			"fieldAssertions": gin.H{
				"types":      []string{"fieldExists", "fieldEquals", "fieldContains", "fieldType"},
				"required":   []string{"type", "source", "field"},
				"sourceEnum": []string{"response", "header", "query", "body"},
				"sourceNote": "response means response JSON body; body means request body.",
				"fieldPath":  "Use dot paths without JSONPath prefix, e.g. code or result.token. Do not use $.code.",
			},
		},
		"nodeRules": gin.H{
			"paramGroups":             []string{"query", "header", "path", "body", "cookie"},
			"variableReference":       gin.H{"type": "variable", "varName": "varName"},
			"scopedVariableReference": gin.H{"type": "variable", "varName": "alias.varName"},
			"legacyPlaceholder":       "Importer accepts old dollar-placeholder syntax for compatibility, but AI-generated JSON should prefer structured variable references.",
			"apiBindingRule":          "Every api node must bind to an existing API record in the selected serviceId. Use apiUrl and httpMethod exactly as shown in availableApis. If the desired endpoint is not visible, fetch the schema again with apiSearch=<keyword>. Import fails with FLOW_IMPORT_API_NOT_FOUND when the pair is missing.",
			"userAliasRule":           "Keep the root/default user unaliased. Any additional test user should use userAlias, and its user variables and node outputs should live under alias.*. Different aliases can directly reference each other, for example buyer.token -> reviewer request params.",
			"globalVariableRule":      "Do not forget globally shared variables. If a scoped user node must emit a global value, use a variable name like global.requestId so it is stored without the alias prefix.",
			"activeScriptFields":      []string{"paramValues", "varCompute"},
			"varComputeRule": gin.H{
				"shape":        []string{"enabled?", "trigger", "varName?", "scriptId"},
				"triggerEnum":  []string{"beforeRequest", "afterResponse"},
				"scriptType":   "Prefer availableScripts entries whose scriptType is variable.",
				"emptyVarName": "If varName is empty and the script returns an object, every top-level property is written into the flow variable pool.",
			},
			"runtimeFieldsDoNotGenerate": []string{"lastStatus", "lastResult", "result", "requestData", "responseData", "statusCode", "duration", "errorMsg"},
			"nodeTypeEnum":               []string{"root", "api"},
		},
		"edgeRules": gin.H{
			"required":     []string{"fromKey", "toKey", "edgeType"},
			"edgeTypeEnum": []string{"child", "branch"},
			"child":        "Main sequential dependency edge.",
			"branch":       "Fork/fan-out dependency edge from one upstream node to an additional downstream api node. Use this when a workflow splits into parallel or alternative paths.",
			"condition": gin.H{
				"description":     "Optional edge execution condition. If omitted or empty, the edge is enabled and allowed once the upstream node has executed.",
				"disabledExample": gin.H{"enabled": false},
				"variableExample": gin.H{"field": "token", "op": "exists", "value": ""},
			},
			"weight":             "Default 100. Lower values execute first within the same DFS source node. Use distinct weights for branches when order matters.",
			"dependencyBehavior": "Runtime execution is weighted DFS from root nodes. Outgoing edges are sorted by weight asc, then child before branch, then node order. By default any enabled edge whose condition passes can trigger its target. If the target joinPolicy is allParents/allSuccess, it waits until all enabled upstream parents are terminal, and allSuccess additionally requires success. executionMode oncePerFlow prevents duplicate execution after the first successful trigger.",
			"layoutHint":         "For readable AI-generated fork workflows, put the shared upstream node above the fork and place branch targets at different x positions with larger y positions.",
			"validFanOutExample": []flowEdgeReq{{FromKey: "n1", ToKey: "n2", EdgeType: "child"}, {FromKey: "n2", ToKey: "n3", EdgeType: "child"}, {FromKey: "n2", ToKey: "n4", EdgeType: "branch"}},
		},
		"diagramDesignRules": gin.H{
			"antiPattern": "Do not generate a flat serial chain where each endpoint is simply child of the previous endpoint.",
			"modeling":    "First infer the business DAG. Use branches for independent side-effect checks, multi-role actions, optional paths, and fan-out reads after shared setup.",
			"layout":      "Top-down: root/setup at top, main path downward, branch siblings left/right, merge nodes centered below. posY is depth/time; posX is lane.",
			"spacing":     "Use roughly 260-340px horizontal spacing between branch siblings and 150-200px vertical spacing between dependency layers.",
		},
		"scriptUsageRules": gin.H{
			"source":               "availableScripts lists compiled scripts visible to the requested serviceId.",
			"paramValueTemplate":   gin.H{"type": "script", "scriptId": "<availableScripts[].id>"},
			"varComputeTemplate":   gin.H{"trigger": "beforeRequest", "varName": "timestamp", "scriptId": "<availableScripts[].id>"},
			"varComputeScriptType": "For varCompute, prefer availableScripts entries whose scriptType is variable.",
			"runsAt":               "before the request is sent, after varMapping and before variable reference resolution",
			"inputShape":           buildFlowImportParamScriptInputShape(),
			"resultRule":           "Object[paramName] wins; otherwise single-property object value wins; otherwise primitive value is used; multi-property objects are JSON-stringified.",
		},
		"availableScriptSummary":     buildFlowImportScriptSummary(availableScripts),
		"availableScripts":           availableScripts,
		"availableVariableScriptIds": availableVariableScriptIDs,
		"availableSignScriptIds":     availableSignScriptIDs,
		"testUserRules": gin.H{
			"source":             "availableTestUsers lists test users under the requested serviceId.",
			"usage":              "Use availableTestUsers[].testUserId as node.testUserId. Root node can define the default user; non-root user nodes should also set userAlias.",
			"secretOmissionNote": "Headers and params are intentionally omitted from schema.",
		},
		"availableTestUserSummary": buildFlowImportTestUserSummary(availableTestUsers),
		"availableTestUsers":       availableTestUsers,
		"apiBindingRules": gin.H{
			"source":              "availableApis lists API records under the requested serviceId.",
			"requiredForApiNodes": []string{"apiUrl", "httpMethod"},
			"exactMatch":          "apiUrl and httpMethod must exactly match one availableApis item. Do not change path prefixes, pluralization, underscores, or HTTP method. The importer normalizes harmless URL formatting only, such as host, query string, duplicated slashes, and trailing slash.",
			"searchPath":          "/test-flows/import-schema?serviceId=<serviceId>&apiSearch=<keyword>",
			"searchHint":          "Use apiSearch with domain words from the desired endpoint, such as world or checkpoint. If search results remain irrelevant, the service API docs are likely not synced or the wrong serviceId was selected.",
			"errorCode":           "FLOW_IMPORT_API_NOT_FOUND",
			"aiRepairHint":        "When import returns FLOW_IMPORT_API_NOT_FOUND, feed details.aiPrompt, details.suggestedSchemaPaths, and this schema back to the AI. Replace only invalid apiUrl/httpMethod/apiId fields. Do not choose low-score candidates unless they match the user's intent.",
		},
		"availableApiSummary": buildFlowImportAPISummary(availableApis),
		"availableApis":       availableApis,
		"jsonSchema":          gin.H{"oneOf": []gin.H{flowSchema, gin.H{"type": "array", "items": flowSchema}}},
		"example":             example,
		"branchExample":       branchExample,
		"exampleList":         []interface{}{example, branchExample},
	}
}
