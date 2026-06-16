package service

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"probe-center/model"

	"gorm.io/gorm"
)

const backendParserVersion = "backend-static-v2"

type BackendSnapshotPayload struct {
	Name       string `json:"name"`
	SourceRoot string `json:"sourceRoot"`
}

type BackendGraphNode struct {
	Key          string            `json:"key"`
	ParentKey    string            `json:"parentKey"`
	Name         string            `json:"name"`
	SimpleName   string            `json:"simpleName"`
	NodeType     string            `json:"nodeType"`
	LayerType    string            `json:"layerType"`
	Depth        int               `json:"depth"`
	FileCount    int               `json:"fileCount"`
	ClassCount   int               `json:"classCount"`
	MethodCount  int               `json:"methodCount"`
	CallOutCount int               `json:"callOutCount"`
	CallInCount  int               `json:"callInCount"`
	LineCount    int               `json:"lineCount"`
	Children     int               `json:"children"`
	Classes      []model.CodeClass `json:"classes"`
	PackageNames []string          `json:"packageNames"`
}

type BackendGraphEdge struct {
	FromKey       string `json:"fromKey"`
	ToKey         string `json:"toKey"`
	ForwardCount  int    `json:"forwardCount"`
	ReverseCount  int    `json:"reverseCount"`
	TotalCount    int    `json:"totalCount"`
	Bidirectional bool   `json:"bidirectional"`
	Abnormal      bool   `json:"abnormal"`
	RelationType  string `json:"relationType"`
}

type BackendGraph struct {
	Snapshot  model.ProjectSnapshot `json:"snapshot"`
	View      string                `json:"view"`
	Depth     int                   `json:"depth"`
	MaxDepth  int                   `json:"maxDepth"`
	Nodes     []BackendGraphNode    `json:"nodes"`
	Edges     []BackendGraphEdge    `json:"edges"`
	Layout    *model.ViewLayout     `json:"layout,omitempty"`
	Truncated int                   `json:"truncated"`
}

const backendPanelNodeLimit = 500

type backendParsedFile struct {
	relativePath string
	name         string
	ext          string
	fileType     string
	packageName  string
	imports      []string
	classes      []backendParsedClass
	methods      []backendParsedMethod
	lineCount    int
	hash         string
}

type backendParsedClass struct {
	name        string
	classType   string
	startLine   int
	methodCount int
	relations   []backendParsedClassRelation
}

type backendParsedClassRelation struct {
	target       string
	relationType string
}

type backendParsedMethod struct {
	name      string
	className string
	startLine int
	endLine   int
	lineCount int
	calls     []string
}

func ListBackendProjects(db *gorm.DB) ([]model.BackendProject, error) {
	var result []model.BackendProject
	return result, db.Order("updated desc, id desc").Find(&result).Error
}

func EnsureBackendProject(db *gorm.DB, serviceID uint) (model.BackendProject, error) {
	var svc model.Service
	if err := db.First(&svc, serviceID).Error; err != nil {
		return model.BackendProject{}, fmt.Errorf("service not found")
	}
	gitView, err := GetServiceGitConfig(db, serviceID)
	if err != nil {
		return model.BackendProject{}, err
	}
	if !gitView.Cloned {
		return model.BackendProject{}, fmt.Errorf("repository is not cloned")
	}
	record := model.BackendProject{
		ServiceID: serviceID, Name: svc.Name, RepoURL: gitView.RepositoryURL,
		LocalPath: gitView.WorkspacePath, Language: "Java/Go", Description: "纯后端静态代码分析项目",
	}
	var existing model.BackendProject
	err = db.Where("service_id = ?", serviceID).First(&existing).Error
	if err == nil {
		existing.Name, existing.RepoURL, existing.LocalPath = record.Name, record.RepoURL, record.LocalPath
		return existing, db.Save(&existing).Error
	}
	if err != gorm.ErrRecordNotFound {
		return model.BackendProject{}, err
	}
	return record, db.Create(&record).Error
}

func ListBackendSnapshots(db *gorm.DB, projectID uint) ([]model.ProjectSnapshot, error) {
	var result []model.ProjectSnapshot
	return result, db.Where("project_id = ?", projectID).Order("version_no desc, id desc").Find(&result).Error
}

func CreateBackendSnapshot(db *gorm.DB, projectID uint, payload BackendSnapshotPayload) (model.ProjectSnapshot, error) {
	var project model.BackendProject
	if err := db.First(&project, projectID).Error; err != nil {
		return model.ProjectSnapshot{}, fmt.Errorf("analysis project not found")
	}
	if _, err := os.Stat(project.LocalPath); err != nil {
		return model.ProjectSnapshot{}, fmt.Errorf("project workspace unavailable: %w", err)
	}
	sourceRoot := strings.Trim(strings.TrimSpace(payload.SourceRoot), "/\\")
	_, sourcePath, err := resolveServiceCodePath(project.ServiceID, sourceRoot)
	if err != nil {
		return model.ProjectSnapshot{}, err
	}
	if info, statErr := os.Stat(sourcePath); statErr != nil || !info.IsDir() {
		return model.ProjectSnapshot{}, fmt.Errorf("source root is not a directory")
	}
	var maxVersion int
	_ = db.Model(&model.ProjectSnapshot{}).Where("project_id = ?", projectID).Select("coalesce(max(version_no), 0)").Scan(&maxVersion).Error
	name := strings.TrimSpace(payload.Name)
	if name == "" {
		name = fmt.Sprintf("分析版本 %d", maxVersion+1)
	}
	branch, _ := runGit(project.LocalPath, "", "", "branch", "--show-current")
	commit, _ := runGit(project.LocalPath, "", "", "rev-parse", "HEAD")
	now := time.Now()
	snapshot := model.ProjectSnapshot{
		ProjectID: projectID, Name: name, VersionNo: maxVersion + 1,
		BranchName: strings.TrimSpace(branch), CommitHash: strings.TrimSpace(commit),
		SourceRoot: sourceRoot,
		Status:     "RUNNING", ParserVersion: backendParserVersion, AnalyzeStartTime: &now,
	}
	if err := db.Create(&snapshot).Error; err != nil {
		return model.ProjectSnapshot{}, err
	}
	task := model.AnalysisTask{ProjectID: projectID, SnapshotID: snapshot.ID, TaskType: "FULL_ANALYSIS", Status: "RUNNING", Progress: 1, StartTime: &now}
	if err := db.Create(&task).Error; err != nil {
		return model.ProjectSnapshot{}, err
	}
	go runBackendAnalysis(db, project, snapshot, task)
	return snapshot, nil
}

func DeleteBackendSnapshot(db *gorm.DB, snapshotID uint) error {
	var snapshot model.ProjectSnapshot
	if err := db.First(&snapshot, snapshotID).Error; err != nil {
		return fmt.Errorf("snapshot not found")
	}
	if snapshot.Status == "RUNNING" {
		return fmt.Errorf("running snapshot cannot be deleted")
	}
	return db.Transaction(func(tx *gorm.DB) error {
		for _, target := range []interface{}{&model.AnalysisTask{}, &model.ViewLayout{}, &model.VisualEdge{}, &model.CodeRelationEvidence{}, &model.CodeRelation{}, &model.CodeMethod{}, &model.CodeClass{}, &model.CodePackage{}, &model.SourceFile{}} {
			if err := tx.Where("snapshot_id = ?", snapshotID).Delete(target).Error; err != nil {
				return err
			}
		}
		if err := tx.Delete(&model.ProjectSnapshot{}, snapshotID).Error; err != nil {
			return err
		}
		return tx.Model(&model.BackendProject{}).Where("id = ? AND current_snapshot_id = ?", snapshot.ProjectID, snapshotID).Update("current_snapshot_id", 0).Error
	})
}

func GetBackendGraph(db *gorm.DB, snapshotID uint, depth int) (BackendGraph, error) {
	var snapshot model.ProjectSnapshot
	if err := db.First(&snapshot, snapshotID).Error; err != nil {
		return BackendGraph{}, fmt.Errorf("snapshot not found")
	}
	var packages []model.CodePackage
	if err := db.Where("snapshot_id = ?", snapshotID).Order("package_name").Find(&packages).Error; err != nil {
		return BackendGraph{}, err
	}
	maxDepth := 1
	for _, item := range packages {
		if item.Depth > maxDepth {
			maxDepth = item.Depth
		}
	}
	if depth < 1 {
		depth = 1
	}
	if depth > maxDepth+1 {
		depth = maxDepth + 1
	}
	var classes []model.CodeClass
	_ = db.Where("snapshot_id = ?", snapshotID).Order("class_name").Find(&classes).Error
	if depth == maxDepth+1 {
		graph, err := getBackendClassGraph(db, snapshot, classes, depth, maxDepth+1)
		loadBackendLayout(db, &graph)
		return graph, err
	}
	classesByPackage := map[uint][]model.CodeClass{}
	for _, class := range classes {
		classesByPackage[class.PackageID] = append(classesByPackage[class.PackageID], class)
	}
	nodeMap := map[string]*BackendGraphNode{}
	packageKeyByID := map[uint]string{}
	for _, item := range packages {
		key := backendPackagePrefix(item.PackageName, depth)
		packageKeyByID[item.ID] = key
		node := nodeMap[key]
		if node == nil {
			node = &BackendGraphNode{Key: key, Name: key, SimpleName: backendLastPart(key), NodeType: "PACKAGE", LayerType: item.LayerType, Depth: depth, Classes: []model.CodeClass{}, PackageNames: []string{}}
			nodeMap[key] = node
		}
		node.FileCount += item.FileCount
		node.ClassCount += item.ClassCount
		node.MethodCount += item.MethodCount
		node.PackageNames = append(node.PackageNames, item.PackageName)
		node.Classes = append(node.Classes, classesByPackage[item.ID]...)
		if item.PackageName != key {
			node.Children++
		}
	}
	var relations []model.CodeRelation
	if err := db.Where("snapshot_id = ? AND relation_level = ?", snapshotID, "PACKAGE").Find(&relations).Error; err != nil {
		return BackendGraph{}, err
	}
	edgeMap := map[string]*BackendGraphEdge{}
	for _, relation := range relations {
		from, to := packageKeyByID[relation.FromID], packageKeyByID[relation.ToID]
		if from == "" || to == "" || from == to {
			continue
		}
		key := from + "->" + to
		edge := edgeMap[key]
		if edge == nil {
			edge = &BackendGraphEdge{FromKey: from, ToKey: to, RelationType: "IMPORT"}
			edgeMap[key] = edge
		}
		edge.ForwardCount += relation.ForwardCount
		edge.TotalCount += relation.ForwardCount
	}
	for _, edge := range edgeMap {
		if reverse := edgeMap[edge.ToKey+"->"+edge.FromKey]; reverse != nil {
			edge.ReverseCount = reverse.ForwardCount
			edge.Bidirectional = true
		}
	}
	result := BackendGraph{Snapshot: snapshot, View: "MODULE", Depth: depth, MaxDepth: maxDepth + 1, Nodes: []BackendGraphNode{}, Edges: []BackendGraphEdge{}}
	for _, node := range nodeMap {
		result.Nodes = append(result.Nodes, *node)
	}
	for _, edge := range edgeMap {
		result.Edges = append(result.Edges, *edge)
	}
	sort.Slice(result.Nodes, func(i, j int) bool { return result.Nodes[i].Name < result.Nodes[j].Name })
	sort.Slice(result.Edges, func(i, j int) bool { return result.Edges[i].TotalCount > result.Edges[j].TotalCount })
	loadBackendLayout(db, &result)
	return result, nil
}

func GetBackendPanel(db *gorm.DB, snapshotID uint, view string) (BackendGraph, error) {
	switch strings.ToUpper(strings.TrimSpace(view)) {
	case "STRUCTURE":
		return getBackendStructureGraph(db, snapshotID)
	case "MODULE":
		var maxDepth int
		if err := db.Model(&model.CodePackage{}).Where("snapshot_id = ?", snapshotID).
			Select("coalesce(max(depth), 1)").Scan(&maxDepth).Error; err != nil {
			return BackendGraph{}, err
		}
		graph, err := GetBackendGraph(db, snapshotID, maxDepth)
		graph.View = "MODULE"
		trimBackendGraph(&graph, backendPanelNodeLimit)
		return graph, err
	case "CLASS":
		var snapshot model.ProjectSnapshot
		if err := db.First(&snapshot, snapshotID).Error; err != nil {
			return BackendGraph{}, fmt.Errorf("snapshot not found")
		}
		var classes []model.CodeClass
		if err := db.Where("snapshot_id = ?", snapshotID).Order("method_count desc, id").Limit(backendPanelNodeLimit).Find(&classes).Error; err != nil {
			return BackendGraph{}, err
		}
		graph, err := getBackendClassGraph(db, snapshot, classes, 1, 1)
		graph.View = "CLASS"
		return graph, err
	case "INHERITANCE":
		return getBackendInheritanceGraph(db, snapshotID)
	case "METHOD":
		return getBackendMethodGraph(db, snapshotID)
	default:
		return BackendGraph{}, fmt.Errorf("unsupported panel view")
	}
}

func getBackendInheritanceGraph(db *gorm.DB, snapshotID uint) (BackendGraph, error) {
	var snapshot model.ProjectSnapshot
	if err := db.First(&snapshot, snapshotID).Error; err != nil {
		return BackendGraph{}, fmt.Errorf("snapshot not found")
	}
	if err := ensureBackendInheritanceRelations(db, snapshot); err != nil {
		log.Printf("[BackendAnalysis] inheritance backfill skipped snapshot=%d error=%v", snapshotID, err)
	}
	var relations []model.CodeRelation
	if err := db.Where("snapshot_id = ? AND relation_level = ? AND relation_type IN ?", snapshotID, "CLASS", []string{"EXTENDS", "IMPLEMENTS"}).
		Order("relation_type, from_name").Find(&relations).Error; err != nil {
		return BackendGraph{}, err
	}
	classIDs := map[uint]bool{}
	for _, relation := range relations {
		classIDs[relation.FromID], classIDs[relation.ToID] = true, true
	}
	ids := make([]uint, 0, len(classIDs))
	for id := range classIDs {
		ids = append(ids, id)
	}
	var classes []model.CodeClass
	if len(ids) > 0 {
		if err := db.Where("id IN ?", ids).Order("class_name").Find(&classes).Error; err != nil {
			return BackendGraph{}, err
		}
	}
	classByID := make(map[uint]model.CodeClass, len(classes))
	result := BackendGraph{Snapshot: snapshot, View: "INHERITANCE", Depth: 1, MaxDepth: 1, Nodes: []BackendGraphNode{}, Edges: []BackendGraphEdge{}}
	for _, class := range classes {
		classByID[class.ID] = class
		result.Nodes = append(result.Nodes, BackendGraphNode{
			Key: class.QualifiedName, Name: class.QualifiedName, SimpleName: class.ClassName,
			NodeType: class.ClassType, LayerType: class.LayerType, ClassCount: 1, MethodCount: class.MethodCount,
		})
	}
	for _, relation := range relations {
		from, fromOK := classByID[relation.FromID]
		to, toOK := classByID[relation.ToID]
		if !fromOK || !toOK {
			continue
		}
		result.Edges = append(result.Edges, BackendGraphEdge{
			FromKey: from.QualifiedName, ToKey: to.QualifiedName, ForwardCount: 1,
			TotalCount: 1, RelationType: relation.RelationType,
		})
	}
	return result, nil
}

func ensureBackendInheritanceRelations(db *gorm.DB, snapshot model.ProjectSnapshot) error {
	var count int64
	if err := db.Model(&model.CodeRelation{}).Where("snapshot_id = ? AND relation_level = ? AND relation_type IN ?", snapshot.ID, "CLASS", []string{"EXTENDS", "IMPLEMENTS"}).Count(&count).Error; err != nil || count > 0 {
		return err
	}
	var project model.BackendProject
	if err := db.First(&project, snapshot.ProjectID).Error; err != nil {
		return err
	}
	root := project.LocalPath
	if snapshot.SourceRoot != "" {
		root = filepath.Join(root, filepath.FromSlash(snapshot.SourceRoot))
	}
	files, err := scanBackendFiles(root)
	if err != nil {
		return err
	}
	var classes []model.CodeClass
	if err := db.Where("snapshot_id = ?", snapshot.ID).Find(&classes).Error; err != nil {
		return err
	}
	classByQualified := make(map[string]*model.CodeClass, len(classes))
	for i := range classes {
		classByQualified[classes[i].QualifiedName] = &classes[i]
	}
	return db.Transaction(func(tx *gorm.DB) error {
		for _, file := range files {
			for _, parsedClass := range file.classes {
				from := classByQualified[file.packageName+"."+parsedClass.name]
				if from == nil {
					continue
				}
				for _, parsedRelation := range parsedClass.relations {
					to := backendResolveClass(parsedRelation.target, file.packageName, file.imports, classByQualified)
					if to == nil || to.ID == from.ID {
						continue
					}
					relation := model.CodeRelation{
						SnapshotID: snapshot.ID, RelationLevel: "CLASS", RelationType: parsedRelation.relationType,
						FromType: "CLASS", FromID: from.ID, ToType: "CLASS", ToID: to.ID,
						FromName: from.QualifiedName, ToName: to.QualifiedName, ForwardCount: 1, EvidenceCount: 1,
					}
					if err := tx.Create(&relation).Error; err != nil {
						return err
					}
				}
			}
		}
		return nil
	})
}

func getBackendStructureGraph(db *gorm.DB, snapshotID uint) (BackendGraph, error) {
	var snapshot model.ProjectSnapshot
	if err := db.First(&snapshot, snapshotID).Error; err != nil {
		return BackendGraph{}, fmt.Errorf("snapshot not found")
	}
	var packages []model.CodePackage
	if err := db.Where("snapshot_id = ?", snapshotID).Order("depth, package_name").Find(&packages).Error; err != nil {
		return BackendGraph{}, err
	}
	var classes []model.CodeClass
	if err := db.Where("snapshot_id = ?", snapshotID).Order("package_id, class_name").Find(&classes).Error; err != nil {
		return BackendGraph{}, err
	}
	packageByID := make(map[uint]model.CodePackage, len(packages))
	packageNodes := map[string]*BackendGraphNode{}
	result := BackendGraph{Snapshot: snapshot, View: "STRUCTURE", Depth: 1, MaxDepth: 1, Nodes: []BackendGraphNode{}, Edges: []BackendGraphEdge{}}
	for _, item := range packages {
		packageByID[item.ID] = item
		parts := strings.Split(item.PackageName, ".")
		for depth := 1; depth <= len(parts); depth++ {
			name := strings.Join(parts[:depth], ".")
			node := packageNodes[name]
			if node == nil {
				node = &BackendGraphNode{
					Key: name, ParentKey: backendParentPackage(name), Name: name,
					SimpleName: backendLastPart(name), NodeType: "PACKAGE_GROUP", Depth: depth,
				}
				packageNodes[name] = node
			}
			node.FileCount += item.FileCount
			node.ClassCount += item.ClassCount
			node.MethodCount += item.MethodCount
			if name == item.PackageName {
				node.NodeType = "PACKAGE"
				node.LayerType = item.LayerType
			}
		}
	}
	for _, node := range packageNodes {
		result.Nodes = append(result.Nodes, *node)
	}
	for _, class := range classes {
		pkg := packageByID[class.PackageID]
		result.Nodes = append(result.Nodes, BackendGraphNode{
			Key: class.QualifiedName, ParentKey: pkg.PackageName, Name: class.QualifiedName,
			SimpleName: class.ClassName, NodeType: class.ClassType, LayerType: class.LayerType,
			Depth: pkg.Depth + 1, ClassCount: 1, MethodCount: class.MethodCount,
			Classes: []model.CodeClass{class}, PackageNames: []string{pkg.PackageName},
		})
	}
	var relations []model.CodeRelation
	if err := db.Where("snapshot_id = ? AND ((relation_level = ? AND relation_type = ?) OR (relation_level = ? AND relation_type IN ?))",
		snapshotID, "PACKAGE", "IMPORT", "CLASS", []string{"EXTENDS", "IMPLEMENTS"}).Find(&relations).Error; err != nil {
		return BackendGraph{}, err
	}
	for _, relation := range relations {
		total := relation.ForwardCount
		if total < 1 {
			total = 1
		}
		result.Edges = append(result.Edges, BackendGraphEdge{
			FromKey: relation.FromName, ToKey: relation.ToName, ForwardCount: total,
			TotalCount: total, Abnormal: relation.IsAbnormal, RelationType: relation.RelationType,
		})
	}
	return result, nil
}

func trimBackendGraph(graph *BackendGraph, limit int) {
	if len(graph.Nodes) <= limit {
		return
	}
	score := map[string]int{}
	for _, edge := range graph.Edges {
		score[edge.FromKey] += edge.TotalCount
		score[edge.ToKey] += edge.TotalCount
	}
	sort.SliceStable(graph.Nodes, func(i, j int) bool {
		return score[graph.Nodes[i].Key] > score[graph.Nodes[j].Key]
	})
	graph.Truncated = len(graph.Nodes) - limit
	graph.Nodes = graph.Nodes[:limit]
	kept := make(map[string]bool, limit)
	for _, node := range graph.Nodes {
		kept[node.Key] = true
	}
	edges := graph.Edges[:0]
	for _, edge := range graph.Edges {
		if kept[edge.FromKey] && kept[edge.ToKey] {
			edges = append(edges, edge)
		}
	}
	graph.Edges = edges
}

func SaveBackendLayout(db *gorm.DB, snapshotID uint, depth int, nodes map[string]interface{}) (model.ViewLayout, error) {
	if depth < 1 {
		return model.ViewLayout{}, fmt.Errorf("invalid layout depth")
	}
	content, err := json.Marshal(nodes)
	if err != nil {
		return model.ViewLayout{}, err
	}
	level := fmt.Sprintf("L%d", depth)
	var layout model.ViewLayout
	err = db.Where("snapshot_id = ? AND view_type = ? AND level_code = ?", snapshotID, "CODE_FACT", level).First(&layout).Error
	if err != nil && err != gorm.ErrRecordNotFound {
		return model.ViewLayout{}, err
	}
	layout.SnapshotID, layout.ViewType, layout.LevelCode, layout.Name = snapshotID, "CODE_FACT", level, "默认布局"
	layout.LayoutVersion++
	layout.NodeLayoutJSON, layout.IsDefault = string(content), true
	return layout, db.Save(&layout).Error
}

func loadBackendLayout(db *gorm.DB, graph *BackendGraph) {
	var layout model.ViewLayout
	if err := db.Where("snapshot_id = ? AND view_type = ? AND level_code = ?", graph.Snapshot.ID, "CODE_FACT", fmt.Sprintf("L%d", graph.Depth)).Order("id desc").First(&layout).Error; err == nil {
		graph.Layout = &layout
	}
}

func getBackendClassGraph(db *gorm.DB, snapshot model.ProjectSnapshot, classes []model.CodeClass, depth, maxDepth int) (BackendGraph, error) {
	result := BackendGraph{Snapshot: snapshot, View: "CLASS", Depth: depth, MaxDepth: maxDepth, Nodes: []BackendGraphNode{}, Edges: []BackendGraphEdge{}}
	classByID := map[uint]model.CodeClass{}
	var packages []model.CodePackage
	if err := db.Where("snapshot_id = ?", snapshot.ID).Find(&packages).Error; err != nil {
		return BackendGraph{}, err
	}
	packageByID := make(map[uint]string, len(packages))
	for _, pkg := range packages {
		packageByID[pkg.ID] = pkg.PackageName
	}
	for _, class := range classes {
		classByID[class.ID] = class
		result.Nodes = append(result.Nodes, BackendGraphNode{
			Key: class.QualifiedName, ParentKey: packageByID[class.PackageID], Name: class.QualifiedName, SimpleName: class.ClassName,
			NodeType: class.ClassType, LayerType: class.LayerType, Depth: depth,
			ClassCount: 1, Classes: []model.CodeClass{class}, PackageNames: []string{packageByID[class.PackageID]},
		})
	}
	var relations []model.CodeRelation
	if err := db.Where("snapshot_id = ? AND relation_level = ?", snapshot.ID, "CLASS").Find(&relations).Error; err != nil {
		return BackendGraph{}, err
	}
	for _, relation := range relations {
		from, fromOK := classByID[relation.FromID]
		to, toOK := classByID[relation.ToID]
		if !fromOK || !toOK {
			continue
		}
		result.Edges = append(result.Edges, BackendGraphEdge{FromKey: from.QualifiedName, ToKey: to.QualifiedName, ForwardCount: relation.ForwardCount, TotalCount: relation.ForwardCount, RelationType: relation.RelationType})
	}
	return result, nil
}

func getBackendMethodGraph(db *gorm.DB, snapshotID uint) (BackendGraph, error) {
	var snapshot model.ProjectSnapshot
	if err := db.First(&snapshot, snapshotID).Error; err != nil {
		return BackendGraph{}, fmt.Errorf("snapshot not found")
	}
	var methods []model.CodeMethod
	if err := db.Where("snapshot_id = ?", snapshotID).
		Order("(call_in_count + call_out_count) desc, id").
		Limit(backendPanelNodeLimit).Find(&methods).Error; err != nil {
		return BackendGraph{}, err
	}
	methodByID := make(map[uint]model.CodeMethod, len(methods))
	classNames := map[uint]string{}
	filePackages := map[uint]string{}
	var classes []model.CodeClass
	if err := db.Where("snapshot_id = ?", snapshotID).Find(&classes).Error; err != nil {
		return BackendGraph{}, err
	}
	for _, class := range classes {
		classNames[class.ID] = class.QualifiedName
	}
	var files []model.SourceFile
	if err := db.Where("snapshot_id = ?", snapshotID).Find(&files).Error; err != nil {
		return BackendGraph{}, err
	}
	for _, file := range files {
		filePackages[file.ID] = file.PackageName
	}
	result := BackendGraph{Snapshot: snapshot, View: "METHOD", Depth: 1, MaxDepth: 1, Nodes: []BackendGraphNode{}, Edges: []BackendGraphEdge{}}
	for _, method := range methods {
		methodByID[method.ID] = method
		parentKey := classNames[method.ClassID]
		if parentKey == "" {
			parentKey = strings.TrimSuffix(filePackages[method.FileID]+".__functions__", ".")
		}
		result.Nodes = append(result.Nodes, BackendGraphNode{
			Key: method.QualifiedName, ParentKey: parentKey, Name: method.QualifiedName, SimpleName: method.MethodName,
			NodeType: "METHOD", MethodCount: 1, CallOutCount: method.CallOutCount,
			CallInCount: method.CallInCount, LineCount: method.LineCount,
		})
	}
	var relations []model.CodeRelation
	if err := db.Where("snapshot_id = ? AND relation_level = ?", snapshotID, "METHOD").
		Order("forward_count desc, evidence_count desc").Find(&relations).Error; err != nil {
		return BackendGraph{}, err
	}
	for _, relation := range relations {
		from, fromOK := methodByID[relation.FromID]
		to, toOK := methodByID[relation.ToID]
		if !fromOK || !toOK {
			continue
		}
		total := relation.ForwardCount
		if total == 0 {
			total = relation.EvidenceCount
		}
		result.Edges = append(result.Edges, BackendGraphEdge{
			FromKey: from.QualifiedName, ToKey: to.QualifiedName,
			ForwardCount: total, TotalCount: total,
			Bidirectional: relation.IsBidirectional, Abnormal: relation.IsAbnormal, RelationType: relation.RelationType,
		})
	}
	return result, nil
}

func runBackendAnalysis(db *gorm.DB, project model.BackendProject, snapshot model.ProjectSnapshot, task model.AnalysisTask) {
	log.Printf("[BackendAnalysis] start project=%d snapshot=%d path=%s", project.ID, snapshot.ID, project.LocalPath)
	root := project.LocalPath
	if snapshot.SourceRoot != "" {
		root = filepath.Join(root, filepath.FromSlash(snapshot.SourceRoot))
	}
	files, err := scanBackendFiles(root)
	if err == nil {
		db.Model(&task).Update("progress", 55)
		err = persistBackendAnalysis(db, &snapshot, files)
	}
	finished := time.Now()
	if err != nil {
		log.Printf("[BackendAnalysis] failed snapshot=%d error=%v", snapshot.ID, err)
		db.Model(&snapshot).Updates(map[string]interface{}{"status": "FAILED", "error_message": err.Error(), "analyze_end_time": finished})
		db.Model(&task).Updates(map[string]interface{}{"status": "FAILED", "progress": 100, "error_message": err.Error(), "end_time": finished})
		return
	}
	db.Model(&task).Updates(map[string]interface{}{"status": "SUCCESS", "progress": 100, "end_time": finished})
	db.Model(&model.BackendProject{}).Where("id = ?", project.ID).Update("current_snapshot_id", snapshot.ID)
	log.Printf("[BackendAnalysis] complete snapshot=%d files=%d packages=%d relations=%d", snapshot.ID, snapshot.FileCount, snapshot.PackageCount, snapshot.RelationCount)
}

func scanBackendFiles(root string) ([]backendParsedFile, error) {
	var result []backendParsedFile
	moduleName := readGoModule(root)
	err := filepath.WalkDir(root, func(path string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if entry.IsDir() {
			if path != root && backendIgnoredDir(entry.Name()) {
				return filepath.SkipDir
			}
			return nil
		}
		ext := strings.ToLower(filepath.Ext(path))
		if ext != ".java" && ext != ".go" {
			return nil
		}
		content, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(root, path)
		result = append(result, parseBackendFile(filepath.ToSlash(rel), string(content), ext, moduleName))
		return nil
	})
	return result, err
}

func parseBackendFile(relativePath, content, ext, moduleName string) backendParsedFile {
	sum := sha256.Sum256([]byte(content))
	item := backendParsedFile{relativePath: relativePath, name: filepath.Base(relativePath), ext: strings.TrimPrefix(ext, "."), lineCount: strings.Count(content, "\n") + 1, hash: hex.EncodeToString(sum[:])}
	if ext == ".java" {
		item.fileType, item.packageName = "JAVA", backendRegexFirst(content, `(?m)^\s*package\s+([\w.]+)\s*;`)
		for _, imported := range backendRegexAll(content, `(?m)^\s*import\s+(?:static\s+)?([\w.]+)`) {
			item.imports = appendRepeatedBackendImport(item.imports, imported, backendReferenceCount(content, backendLastPart(imported)))
		}
		for _, match := range backendRegexMatches(content, `(?m)\b(class|interface|enum)\s+([A-Za-z_]\w*)(?:\s+extends\s+([A-Za-z_][\w.]*))?(?:\s+implements\s+([A-Za-z_][\w.,\s]*))?`) {
			class := backendParsedClass{name: match[2], classType: strings.ToUpper(match[1]), startLine: backendLineAt(content, match[0])}
			if len(match) > 3 && strings.TrimSpace(match[3]) != "" {
				class.relations = append(class.relations, backendParsedClassRelation{target: strings.TrimSpace(match[3]), relationType: "EXTENDS"})
			}
			if len(match) > 4 {
				for _, target := range strings.Split(match[4], ",") {
					if target = strings.TrimSpace(target); target != "" {
						class.relations = append(class.relations, backendParsedClassRelation{target: target, relationType: "IMPLEMENTS"})
					}
				}
			}
			item.classes = append(item.classes, class)
		}
		item.methods = parseBackendJavaMethods(content, item.classes)
	} else {
		item.fileType = "GO"
		fset := token.NewFileSet()
		if parsed, err := parser.ParseFile(fset, relativePath, content, 0); err == nil {
			dir := filepath.ToSlash(filepath.Dir(relativePath))
			item.packageName = strings.ReplaceAll(strings.TrimPrefix(strings.Trim(moduleName+"/"+dir, "/."), "/"), "/", ".")
			if moduleName == "" {
				item.packageName = strings.Trim(dir, "/.")
			}
			for _, spec := range parsed.Imports {
				imported := strings.ReplaceAll(strings.Trim(spec.Path.Value, `"`), "/", ".")
				item.imports = appendRepeatedBackendImport(item.imports, imported, backendReferenceCount(content, backendLastPart(imported)))
			}
			for _, decl := range parsed.Decls {
				fn, ok := decl.(*ast.FuncDecl)
				if !ok {
					continue
				}
				method := backendParsedMethod{name: fn.Name.Name, className: backendGoReceiverName(fn), startLine: fset.Position(fn.Pos()).Line, endLine: fset.Position(fn.End()).Line}
				method.lineCount = method.endLine - method.startLine + 1
				ast.Inspect(fn.Body, func(node ast.Node) bool {
					call, ok := node.(*ast.CallExpr)
					if !ok {
						return true
					}
					switch target := call.Fun.(type) {
					case *ast.Ident:
						method.calls = append(method.calls, target.Name)
					case *ast.SelectorExpr:
						method.calls = append(method.calls, target.Sel.Name)
					}
					return true
				})
				item.methods = append(item.methods, method)
			}
		}
		for _, match := range backendRegexMatches(content, `(?m)^\s*type\s+([A-Za-z_]\w*)\s+(struct|interface)\b`) {
			item.classes = append(item.classes, backendParsedClass{name: match[1], classType: strings.ToUpper(match[2]), startLine: backendLineAt(content, match[0])})
		}
	}
	if item.packageName == "" {
		item.packageName = strings.ReplaceAll(filepath.ToSlash(filepath.Dir(relativePath)), "/", ".")
	}
	return item
}

func parseBackendJavaMethods(content string, classes []backendParsedClass) []backendParsedMethod {
	pattern := regexp.MustCompile(`(?m)(?:public|private|protected|static|final|synchronized|abstract|native|\s)+[\w<>\[\],.?]+\s+([A-Za-z_]\w*)\s*\([^;{}]*\)\s*\{`)
	callPattern := regexp.MustCompile(`\b([A-Za-z_]\w*)\s*\(`)
	className := ""
	if len(classes) > 0 {
		className = classes[0].name
	}
	var result []backendParsedMethod
	for _, match := range pattern.FindAllStringSubmatchIndex(content, -1) {
		if len(match) < 4 {
			continue
		}
		name := content[match[2]:match[3]]
		if backendJavaControlWord(name) {
			continue
		}
		open := strings.LastIndex(content[match[0]:match[1]], "{") + match[0]
		close := backendMatchingBrace(content, open)
		if close < open {
			close = match[1]
		}
		body := content[open:close]
		method := backendParsedMethod{name: name, className: className, startLine: backendLineAt(content, content[match[0]:match[1]]), endLine: strings.Count(content[:close], "\n") + 1}
		method.lineCount = method.endLine - method.startLine + 1
		for _, call := range callPattern.FindAllStringSubmatch(body, -1) {
			if len(call) > 1 && call[1] != name && !backendJavaControlWord(call[1]) {
				method.calls = append(method.calls, call[1])
			}
		}
		result = append(result, method)
	}
	return result
}

func backendMatchingBrace(content string, open int) int {
	depth := 0
	for i := open; i < len(content); i++ {
		switch content[i] {
		case '{':
			depth++
		case '}':
			depth--
			if depth == 0 {
				return i + 1
			}
		}
	}
	return -1
}

func backendJavaControlWord(name string) bool {
	switch name {
	case "if", "for", "while", "switch", "catch", "return", "new", "throw", "super", "this":
		return true
	}
	return false
}

func backendGoReceiverName(fn *ast.FuncDecl) string {
	if fn.Recv == nil || len(fn.Recv.List) == 0 {
		return ""
	}
	expr := fn.Recv.List[0].Type
	if star, ok := expr.(*ast.StarExpr); ok {
		expr = star.X
	}
	if ident, ok := expr.(*ast.Ident); ok {
		return ident.Name
	}
	return ""
}

func persistBackendAnalysis(db *gorm.DB, snapshot *model.ProjectSnapshot, parsed []backendParsedFile) error {
	return db.Transaction(func(tx *gorm.DB) error {
		packageStats := map[string]*model.CodePackage{}
		for _, file := range parsed {
			pkg := packageStats[file.packageName]
			if pkg == nil {
				pkg = &model.CodePackage{SnapshotID: snapshot.ID, PackageName: file.packageName, ParentPackageName: backendParentPackage(file.packageName), SimpleName: backendLastPart(file.packageName), Depth: backendPackageDepth(file.packageName), LayerType: backendLayer(file.packageName)}
				packageStats[file.packageName] = pkg
			}
			pkg.FileCount++
			pkg.ClassCount += len(file.classes)
			pkg.MethodCount += len(file.methods)
		}
		for _, pkg := range packageStats {
			if err := tx.Create(pkg).Error; err != nil {
				return err
			}
		}
		classByQualified := map[string]*model.CodeClass{}
		classesByFile := map[string][]*model.CodeClass{}
		sourceByFile := map[string]model.SourceFile{}
		for _, file := range parsed {
			source := model.SourceFile{SnapshotID: snapshot.ID, FilePath: file.relativePath, FileName: file.name, FileExt: file.ext, PackageName: file.packageName, FileType: file.fileType, LineCount: file.lineCount, ContentHash: file.hash, IsTestFile: strings.Contains(strings.ToLower(file.relativePath), "test")}
			if err := tx.Create(&source).Error; err != nil {
				return err
			}
			sourceByFile[file.relativePath] = source
			pkg := packageStats[file.packageName]
			for _, class := range file.classes {
				qualifiedName := file.packageName + "." + class.name
				if classByQualified[qualifiedName] != nil {
					continue
				}
				record := model.CodeClass{SnapshotID: snapshot.ID, FileID: source.ID, PackageID: pkg.ID, ClassName: class.name, QualifiedName: qualifiedName, ClassType: class.classType, LayerType: pkg.LayerType, StartLine: class.startLine}
				if err := tx.Create(&record).Error; err != nil {
					return err
				}
				classByQualified[record.QualifiedName] = &record
				classesByFile[file.relativePath] = append(classesByFile[file.relativePath], &record)
			}
		}
		methodsByName := map[string][]*model.CodeMethod{}
		methodCalls := map[uint][]string{}
		for _, file := range parsed {
			source := sourceByFile[file.relativePath]
			for _, method := range file.methods {
				classID := uint(0)
				if method.className != "" {
					if class := classByQualified[file.packageName+"."+method.className]; class != nil {
						classID = class.ID
					}
				} else if len(classesByFile[file.relativePath]) > 0 {
					classID = classesByFile[file.relativePath][0].ID
				}
				qualified := file.packageName + "." + method.name
				if method.className != "" {
					qualified = file.packageName + "." + method.className + "." + method.name
				}
				hash := sha256.Sum256([]byte(fmt.Sprintf("%d:%s:%d", snapshot.ID, qualified, method.startLine)))
				record := model.CodeMethod{
					SnapshotID: snapshot.ID, FileID: source.ID, ClassID: classID,
					MethodName: method.name, QualifiedName: qualified, MethodHash: hex.EncodeToString(hash[:]),
					StartLine: method.startLine, EndLine: method.endLine, LineCount: method.lineCount,
				}
				if err := tx.Create(&record).Error; err != nil {
					return err
				}
				methodsByName[method.name] = append(methodsByName[method.name], &record)
				methodCalls[record.ID] = method.calls
				if classID != 0 {
					if err := tx.Model(&model.CodeClass{}).Where("id = ?", classID).UpdateColumn("method_count", gorm.Expr("method_count + 1")).Error; err != nil {
						return err
					}
				}
			}
		}
		relationCounts := map[string]int{}
		for _, file := range parsed {
			for _, imported := range file.imports {
				target := backendResolveImport(imported, packageStats)
				if target != "" && target != file.packageName {
					relationCounts[file.packageName+"->"+target]++
				}
			}
		}
		for key, count := range relationCounts {
			parts := strings.SplitN(key, "->", 2)
			from, to := packageStats[parts[0]], packageStats[parts[1]]
			relation := model.CodeRelation{SnapshotID: snapshot.ID, RelationLevel: "PACKAGE", RelationType: "IMPORT", FromType: "PACKAGE", FromID: from.ID, ToType: "PACKAGE", ToID: to.ID, FromName: from.PackageName, ToName: to.PackageName, ForwardCount: count, EvidenceCount: count}
			if err := tx.Create(&relation).Error; err != nil {
				return err
			}
			edge := model.VisualEdge{SnapshotID: snapshot.ID, ViewType: "CODE_FACT", LevelCode: "PACKAGE", FromNodeType: "PACKAGE", FromNodeID: from.ID, FromNodeName: from.PackageName, ToNodeType: "PACKAGE", ToNodeID: to.ID, ToNodeName: to.PackageName, EdgeType: "IMPORT", ForwardCount: count, TotalCount: count, WeightScore: float64(count), WeightLevel: backendWeightLevel(count), Label: fmt.Sprintf("%d →", count)}
			if err := tx.Create(&edge).Error; err != nil {
				return err
			}
		}
		classRelationCounts := map[string]int{}
		for _, file := range parsed {
			for _, imported := range file.imports {
				target := classByQualified[imported]
				if target == nil {
					continue
				}
				for _, from := range classesByFile[file.relativePath] {
					if from.ID != target.ID {
						classRelationCounts[fmt.Sprintf("%d->%d", from.ID, target.ID)]++
					}
				}
			}
		}
		for key, count := range classRelationCounts {
			var fromID, toID uint
			if _, err := fmt.Sscanf(key, "%d->%d", &fromID, &toID); err != nil {
				return err
			}
			from, to := findBackendClassByID(classByQualified, fromID), findBackendClassByID(classByQualified, toID)
			relation := model.CodeRelation{SnapshotID: snapshot.ID, RelationLevel: "CLASS", RelationType: "IMPORT", FromType: "CLASS", FromID: fromID, ToType: "CLASS", ToID: toID, FromName: from.QualifiedName, ToName: to.QualifiedName, ForwardCount: count, EvidenceCount: count}
			if err := tx.Create(&relation).Error; err != nil {
				return err
			}
		}
		for _, file := range parsed {
			for _, parsedClass := range file.classes {
				from := classByQualified[file.packageName+"."+parsedClass.name]
				if from == nil {
					continue
				}
				for _, parsedRelation := range parsedClass.relations {
					to := backendResolveClass(parsedRelation.target, file.packageName, file.imports, classByQualified)
					if to == nil || to.ID == from.ID {
						continue
					}
					relation := model.CodeRelation{
						SnapshotID: snapshot.ID, RelationLevel: "CLASS", RelationType: parsedRelation.relationType,
						FromType: "CLASS", FromID: from.ID, ToType: "CLASS", ToID: to.ID,
						FromName: from.QualifiedName, ToName: to.QualifiedName, ForwardCount: 1, EvidenceCount: 1,
					}
					if err := tx.Create(&relation).Error; err != nil {
						return err
					}
					classRelationCounts[fmt.Sprintf("%d->%d:%s", from.ID, to.ID, parsedRelation.relationType)] = 1
				}
			}
		}
		methodRelationCounts := map[string]int{}
		for fromID, calls := range methodCalls {
			for _, call := range calls {
				targets := methodsByName[call]
				if len(targets) != 1 || targets[0].ID == fromID {
					continue
				}
				methodRelationCounts[fmt.Sprintf("%d->%d", fromID, targets[0].ID)]++
			}
		}
		for key, count := range methodRelationCounts {
			var fromID, toID uint
			if _, err := fmt.Sscanf(key, "%d->%d", &fromID, &toID); err != nil {
				return err
			}
			var from, to model.CodeMethod
			if err := tx.First(&from, fromID).Error; err != nil {
				return err
			}
			if err := tx.First(&to, toID).Error; err != nil {
				return err
			}
			relation := model.CodeRelation{SnapshotID: snapshot.ID, RelationLevel: "METHOD", RelationType: "CALL", FromType: "METHOD", FromID: fromID, ToType: "METHOD", ToID: toID, FromName: from.QualifiedName, ToName: to.QualifiedName, ForwardCount: count, EvidenceCount: count}
			if err := tx.Create(&relation).Error; err != nil {
				return err
			}
			if err := tx.Model(&model.CodeMethod{}).Where("id = ?", fromID).UpdateColumn("call_out_count", gorm.Expr("call_out_count + ?", count)).Error; err != nil {
				return err
			}
			if err := tx.Model(&model.CodeMethod{}).Where("id = ?", toID).UpdateColumn("call_in_count", gorm.Expr("call_in_count + ?", count)).Error; err != nil {
				return err
			}
		}
		interfaces, enums := 0, 0
		for _, file := range parsed {
			for _, class := range file.classes {
				if class.classType == "INTERFACE" {
					interfaces++
				}
				if class.classType == "ENUM" {
					enums++
				}
			}
		}
		finished := time.Now()
		snapshot.Status, snapshot.FileCount, snapshot.PackageCount, snapshot.ClassCount = "SUCCESS", len(parsed), len(packageStats), countBackendClasses(parsed)
		snapshot.InterfaceCount, snapshot.EnumCount, snapshot.MethodCount = interfaces, enums, len(methodCalls)
		snapshot.RelationCount, snapshot.AnalyzeEndTime = len(relationCounts)+len(classRelationCounts)+len(methodRelationCounts), &finished
		return tx.Save(snapshot).Error
	})
}

func findBackendClassByID(classes map[string]*model.CodeClass, id uint) *model.CodeClass {
	for _, class := range classes {
		if class.ID == id {
			return class
		}
	}
	return &model.CodeClass{}
}

func backendResolveClass(name, packageName string, imports []string, classes map[string]*model.CodeClass) *model.CodeClass {
	if target := classes[name]; target != nil {
		return target
	}
	if target := classes[packageName+"."+name]; target != nil {
		return target
	}
	for _, imported := range imports {
		if backendLastPart(imported) == name {
			if target := classes[imported]; target != nil {
				return target
			}
		}
	}
	var matched *model.CodeClass
	for qualified, target := range classes {
		if backendLastPart(qualified) == name {
			if matched != nil {
				return nil
			}
			matched = target
		}
	}
	return matched
}

func backendIgnoredDir(name string) bool {
	switch strings.ToLower(name) {
	case ".git", ".idea", "node_modules", "vendor", "target", "build", "dist", "out", ".gradle":
		return true
	}
	return false
}

func backendResolveImport(imported string, packages map[string]*model.CodePackage) string {
	if _, ok := packages[imported]; ok {
		return imported
	}
	best := ""
	for name := range packages {
		if strings.HasPrefix(imported, name+".") && len(name) > len(best) {
			best = name
		}
	}
	return best
}

func backendPackagePrefix(name string, depth int) string {
	parts := strings.Split(name, ".")
	if depth >= len(parts) {
		return name
	}
	return strings.Join(parts[:depth], ".")
}
func backendPackageDepth(name string) int { return len(strings.Split(strings.Trim(name, "."), ".")) }
func backendParentPackage(name string) string {
	parts := strings.Split(name, ".")
	if len(parts) < 2 {
		return ""
	}
	return strings.Join(parts[:len(parts)-1], ".")
}
func backendLastPart(name string) string {
	parts := strings.Split(name, ".")
	return parts[len(parts)-1]
}
func backendLayer(name string) string {
	lower := strings.ToLower(name)
	for _, layer := range []string{"controller", "service", "manager", "repository", "mapper", "config", "common"} {
		if strings.Contains(lower, layer) {
			return strings.ToUpper(layer)
		}
	}
	return "UNKNOWN"
}
func backendWeightLevel(count int) string {
	if count >= 10 {
		return "CRITICAL"
	}
	if count >= 6 {
		return "HIGH"
	}
	if count >= 3 {
		return "MEDIUM"
	}
	return "LOW"
}
func readGoModule(root string) string {
	content, err := os.ReadFile(filepath.Join(root, "go.mod"))
	if err != nil {
		return ""
	}
	return backendRegexFirst(string(content), `(?m)^module\s+(\S+)`)
}
func backendRegexFirst(content, pattern string) string {
	match := regexp.MustCompile(pattern).FindStringSubmatch(content)
	if len(match) > 1 {
		return match[1]
	}
	return ""
}
func backendRegexAll(content, pattern string) []string {
	var result []string
	for _, match := range regexp.MustCompile(pattern).FindAllStringSubmatch(content, -1) {
		if len(match) > 1 {
			result = append(result, match[1])
		}
	}
	return result
}
func backendRegexMatches(content, pattern string) [][]string {
	return regexp.MustCompile(pattern).FindAllStringSubmatch(content, -1)
}
func backendLineAt(content, token string) int {
	index := strings.Index(content, token)
	if index < 0 {
		return 0
	}
	return strings.Count(content[:index], "\n") + 1
}
func countBackendClasses(files []backendParsedFile) int {
	total := 0
	for _, file := range files {
		total += len(file.classes)
	}
	return total
}

func backendReferenceCount(content, symbol string) int {
	if symbol == "" {
		return 1
	}
	count := len(regexp.MustCompile(`\b`+regexp.QuoteMeta(symbol)+`\b`).FindAllStringIndex(content, -1)) - 1
	if count < 1 {
		return 1
	}
	return count
}

func appendRepeatedBackendImport(imports []string, imported string, count int) []string {
	for i := 0; i < count; i++ {
		imports = append(imports, imported)
	}
	return imports
}
