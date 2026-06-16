package service

import (
	"os"
	"path/filepath"
	"testing"

	"probe-center/model"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
)

func TestPersistBackendAnalysisBuildsPackageGraph(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.ProjectSnapshot{}, &model.SourceFile{}, &model.CodePackage{}, &model.CodeClass{}, &model.CodeMethod{}, &model.CodeRelation{}, &model.VisualEdge{}); err != nil {
		t.Fatal(err)
	}
	snapshot := model.ProjectSnapshot{ProjectID: 1, Name: "v1", Status: "RUNNING"}
	if err := db.Create(&snapshot).Error; err != nil {
		t.Fatal(err)
	}
	files := []backendParsedFile{
		parseBackendFile("src/main/java/com/demo/api/UserController.java", "package com.demo.api;\nimport com.demo.service.UserService;\nclass UserController {}", ".java", ""),
		parseBackendFile("src/main/java/com/demo/service/UserService.java", "package com.demo.service;\nclass UserService {}", ".java", ""),
	}
	if err := persistBackendAnalysis(db, &snapshot, files); err != nil {
		t.Fatal(err)
	}
	graph, err := GetBackendGraph(db, snapshot.ID, 4)
	if err != nil {
		t.Fatal(err)
	}
	if len(graph.Nodes) != 2 || len(graph.Edges) != 1 {
		t.Fatalf("unexpected graph: nodes=%d edges=%d", len(graph.Nodes), len(graph.Edges))
	}
	if graph.Edges[0].ForwardCount != 1 {
		t.Fatalf("unexpected edge count: %#v", graph.Edges[0])
	}
}

func TestGetBackendMethodPanelUsesCallDirectionAndFrequency(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.ProjectSnapshot{}, &model.SourceFile{}, &model.CodeClass{}, &model.CodeMethod{}, &model.CodeRelation{}); err != nil {
		t.Fatal(err)
	}
	snapshot := model.ProjectSnapshot{ProjectID: 1, Name: "v1", Status: "SUCCESS"}
	db.Create(&snapshot)
	fromClass := model.CodeClass{SnapshotID: snapshot.ID, FileID: 1, ClassName: "UserService", QualifiedName: "demo.UserService", ClassType: "CLASS"}
	toClass := model.CodeClass{SnapshotID: snapshot.ID, FileID: 1, ClassName: "PasswordService", QualifiedName: "demo.PasswordService", ClassType: "CLASS"}
	db.Create(&fromClass)
	db.Create(&toClass)
	from := model.CodeMethod{SnapshotID: snapshot.ID, FileID: 1, ClassID: fromClass.ID, MethodName: "login", QualifiedName: "UserService.login", MethodHash: "from", CallOutCount: 12}
	to := model.CodeMethod{SnapshotID: snapshot.ID, FileID: 1, ClassID: toClass.ID, MethodName: "verify", QualifiedName: "PasswordService.verify", MethodHash: "to", CallInCount: 12}
	db.Create(&from)
	db.Create(&to)
	db.Create(&model.CodeRelation{SnapshotID: snapshot.ID, RelationLevel: "METHOD", RelationType: "CALL", FromType: "METHOD", FromID: from.ID, ToType: "METHOD", ToID: to.ID, ForwardCount: 12})

	graph, err := GetBackendPanel(db, snapshot.ID, "method")
	if err != nil {
		t.Fatal(err)
	}
	if graph.View != "METHOD" || len(graph.Nodes) != 2 || len(graph.Edges) != 1 {
		t.Fatalf("unexpected method graph: %#v", graph)
	}
	if graph.Edges[0].FromKey != from.QualifiedName || graph.Edges[0].TotalCount != 12 {
		t.Fatalf("unexpected method edge: %#v", graph.Edges[0])
	}
	if graph.Nodes[0].ParentKey == "" || graph.Nodes[1].ParentKey == "" {
		t.Fatalf("method nodes should include their class parent: %#v", graph.Nodes)
	}
}

func TestParseBackendGoFileNormalizesPackagePath(t *testing.T) {
	file := parseBackendFile("service/demo.go", "package service\nimport \"example.com/app/model\"\ntype Demo struct{}", ".go", "example.com/app")
	if file.packageName != "example.com.app.service" {
		t.Fatalf("unexpected package name: %s", file.packageName)
	}
	if len(file.imports) != 1 || file.imports[0] != "example.com.app.model" {
		t.Fatalf("unexpected imports: %#v", file.imports)
	}
}

func TestParseBackendJavaWeightsRepeatedReferences(t *testing.T) {
	file := parseBackendFile("Demo.java", "package demo;\nimport app.UserService;\nclass Demo { UserService a; UserService b; }", ".java", "")
	if len(file.imports) != 2 {
		t.Fatalf("expected two static references, got %#v", file.imports)
	}
}

func TestPersistBackendAnalysisBuildsMethodCalls(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.ProjectSnapshot{}, &model.SourceFile{}, &model.CodePackage{}, &model.CodeClass{}, &model.CodeMethod{}, &model.CodeRelation{}, &model.VisualEdge{}); err != nil {
		t.Fatal(err)
	}
	snapshot := model.ProjectSnapshot{ProjectID: 1, Name: "v1", Status: "RUNNING"}
	db.Create(&snapshot)
	files := []backendParsedFile{
		parseBackendFile("service.go", "package demo\nfunc Login() { Verify(); Verify() }\nfunc Verify() {}", ".go", "example.com/app"),
	}
	if err := persistBackendAnalysis(db, &snapshot, files); err != nil {
		t.Fatal(err)
	}
	graph, err := GetBackendPanel(db, snapshot.ID, "method")
	if err != nil {
		t.Fatal(err)
	}
	if len(graph.Nodes) != 2 || len(graph.Edges) != 1 || graph.Edges[0].TotalCount != 2 {
		t.Fatalf("unexpected method graph: %#v", graph)
	}
	for _, node := range graph.Nodes {
		if node.ParentKey == "" {
			t.Fatalf("package function should have a synthetic class parent: %#v", node)
		}
	}
}

func TestPersistBackendAnalysisBuildsInheritanceAndStructureGraph(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.ProjectSnapshot{}, &model.SourceFile{}, &model.CodePackage{}, &model.CodeClass{}, &model.CodeMethod{}, &model.CodeRelation{}, &model.VisualEdge{}); err != nil {
		t.Fatal(err)
	}
	snapshot := model.ProjectSnapshot{ProjectID: 1, Name: "v1", Status: "RUNNING"}
	db.Create(&snapshot)
	files := []backendParsedFile{
		parseBackendFile("Base.java", "package demo;\ninterface Base {}", ".java", ""),
		parseBackendFile("User.java", "package demo.user;\nimport demo.Base;\nclass User extends Parent implements Base {}", ".java", ""),
		parseBackendFile("Parent.java", "package demo.user;\nclass Parent {}", ".java", ""),
	}
	if err := persistBackendAnalysis(db, &snapshot, files); err != nil {
		t.Fatal(err)
	}
	graph, err := GetBackendPanel(db, snapshot.ID, "structure")
	if err != nil {
		t.Fatal(err)
	}
	relationTypes := map[string]bool{}
	for _, edge := range graph.Edges {
		relationTypes[edge.RelationType] = true
	}
	if graph.View != "STRUCTURE" || !relationTypes["EXTENDS"] || !relationTypes["IMPLEMENTS"] {
		t.Fatalf("unexpected structure graph: %#v", graph)
	}
	inheritance, err := GetBackendPanel(db, snapshot.ID, "inheritance")
	if err != nil {
		t.Fatal(err)
	}
	if inheritance.View != "INHERITANCE" || len(inheritance.Nodes) != 3 || len(inheritance.Edges) != 2 {
		t.Fatalf("unexpected inheritance graph: %#v", inheritance)
	}
}

func TestEnsureBackendInheritanceRelationsBackfillsOldSnapshot(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.BackendProject{}, &model.ProjectSnapshot{}, &model.CodeClass{}, &model.CodeRelation{}); err != nil {
		t.Fatal(err)
	}
	root := t.TempDir()
	if err := os.WriteFile(filepath.Join(root, "Base.java"), []byte("package demo;\ninterface Base {}"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "User.java"), []byte("package demo;\nclass User implements Base {}"), 0600); err != nil {
		t.Fatal(err)
	}
	project := model.BackendProject{ServiceID: 1, Name: "demo", LocalPath: root}
	db.Create(&project)
	snapshot := model.ProjectSnapshot{ProjectID: project.ID, Name: "old", Status: "SUCCESS", ParserVersion: "backend-static-v1"}
	db.Create(&snapshot)
	base := model.CodeClass{SnapshotID: snapshot.ID, FileID: 1, ClassName: "Base", QualifiedName: "demo.Base", ClassType: "INTERFACE"}
	user := model.CodeClass{SnapshotID: snapshot.ID, FileID: 2, ClassName: "User", QualifiedName: "demo.User", ClassType: "CLASS"}
	db.Create(&base)
	db.Create(&user)
	graph, err := getBackendInheritanceGraph(db, snapshot.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(graph.Edges) != 1 || graph.Edges[0].RelationType != "IMPLEMENTS" {
		t.Fatalf("unexpected backfilled inheritance graph: %#v", graph)
	}
}
