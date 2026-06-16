package main

import (
	"io"
	"log"
	"os"
	"runtime/debug"

	"probe-center/auth"
	"probe-center/config"
	"probe-center/handler"
	"probe-center/model"
	"probe-center/observability"
	"probe-center/service"
	"probe-center/store"

	"github.com/gin-gonic/gin"
)

func main() {
	// 配置文件加载优先级：
	// 1. 当前目录 config.json
	// 2. F:\home\docker\probe\config.json
	// 3. 默认值（SQLite）
	configPaths := []string{
		"config.json",
		`F:\home\docker\probe\config.json`,
	}
	for _, p := range configPaths {
		if _, err := os.Stat(p); err == nil {
			if err := config.Load(p); err != nil {
				log.Fatal("加载配置失败:", err)
			}
			log.Printf("[config] 使用配置文件: %s", p)
			break
		}
	}

	os.MkdirAll("data", 0755)

	// 日志输出到文件和控制台
	logFile, err := os.OpenFile("data/probe-center.log", os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0644)
	if err != nil {
		log.Fatal("创建日志文件失败:", err)
	}
	log.SetOutput(io.MultiWriter(os.Stdout, logFile))
	log.SetFlags(log.Ldate | log.Ltime | log.Lshortfile)
	defer func() {
		if rec := recover(); rec != nil {
			log.Printf("[FATAL] startup panic: %v\n%s", rec, debug.Stack())
			panic(rec)
		}
	}()

	if err := store.Init(); err != nil {
		log.Fatal("数据库初始化失败:", err)
	}
	if err := auth.EnsureDefaultAdmin(store.DB); err != nil {
		log.Fatal("创建默认管理员失败:", err)
	}

	// 加载签名算法插件
	service.LoadAllSignPlugins()
	if version, err := service.GitRuntimeVersion(); err != nil {
		log.Printf("[Git] unavailable: %v", err)
	} else {
		log.Printf("[Git] ready | version: %s | workspaceRoot: %s", version, config.C.Code.WorkspaceRoot)
	}

	r := gin.New()
	r.Use(observability.RequestIDMiddleware())
	r.Use(observability.AccessLogMiddleware())
	r.Use(observability.RecoveryMiddleware())

	// 静态文件（禁用浏览器缓存，确保每次加载最新）
	r.Use(func(c *gin.Context) {
		if len(c.Request.URL.Path) > 7 && c.Request.URL.Path[:8] == "/static/" {
			c.Header("Cache-Control", "no-cache, no-store, must-revalidate")
			c.Header("Pragma", "no-cache")
			c.Header("Expires", "0")
		}
		c.Next()
	})
	r.Static("/static", "./static")
	r.GET("/", func(c *gin.Context) {
		c.Redirect(302, "/static/index.html")
	})

	// 所有 API 路由无前缀（Nginx 已剥离 /api/probe 前缀后转发过来）
	// 本地直连时前端也使用空前缀
	r.POST("/auth/register", handler.Register)
	r.POST("/auth/login", handler.Login)

	v := r.Group("")
	v.Use(auth.Middleware(store.DB))
	v.GET("/auth/me", handler.Me)
	v.POST("/auth/logout", handler.Logout)
	admin := v.Group("/admin")
	admin.Use(auth.RequireAdmin())
	admin.GET("/users", handler.ListUsers)
	admin.PUT("/users/:id", handler.UpdateUser)
	log.Println("[startup] build=cloud-code-route-fix-20260608-1")

	// 服务管理
	v.POST("/services", auth.RequireAdmin(), handler.CreateService)
	v.GET("/services", handler.ListServices)
	v.PUT("/services/:serviceId", handler.UpdateService)
	v.DELETE("/services/:serviceId", auth.RequireAdmin(), handler.DeleteService)
	v.GET("/services/:serviceId/git", handler.GetServiceGitConfig)
	v.PUT("/services/:serviceId/git", handler.SaveServiceGitConfig)
	v.GET("/services/:serviceId/git/status", handler.GetServiceGitStatus)
	v.POST("/services/:serviceId/git/clone", handler.CloneServiceRepository)
	v.POST("/services/:serviceId/git/checkout", handler.CheckoutServiceGitBranch)
	v.POST("/services/:serviceId/git/pull", handler.PullServiceRepository)
	v.POST("/services/:serviceId/git/push", handler.PushServiceRepository)
	v.GET("/services/:serviceId/git/commits", handler.ListServiceGitCommits)
	v.GET("/services/:serviceId/code/tree", handler.ListServiceCodeTree)
	v.GET("/services/:serviceId/code/file", handler.ReadServiceCodeFile)
	v.PUT("/services/:serviceId/code/file", handler.SaveServiceCodeFile)
	log.Println("[startup] service routes registered")

	// 同步 API 文档
	v.POST("/services/:serviceId/sync", handler.SyncAPIs)
	v.POST("/services/:serviceId/import", handler.ImportAPIs)

	// 版本管理
	v.GET("/services/:serviceId/versions", handler.ListVersions)
	v.GET("/versions/:versionId/apis", handler.GetVersionAPIs)
	v.GET("/versions/:versionId/apis/flat", handler.GetVersionAPIsFlat)
	v.DELETE("/versions/:versionId", handler.DeleteVersion)

	// 基础参数补充
	v.POST("/services/:serviceId/base-params", handler.AddBaseParam)
	v.GET("/services/:serviceId/base-params", handler.ListBaseParams)
	v.PUT("/base-params/:id", handler.UpdateBaseParam)
	v.DELETE("/base-params/:id", handler.DeleteBaseParam)

	dbConnectionHandler := handler.NewDBConnectionHandler(store.DB)
	v.GET("/db-connections", dbConnectionHandler.List)
	v.POST("/db-connections", dbConnectionHandler.Create)
	v.PUT("/db-connections/:id", dbConnectionHandler.Update)
	v.DELETE("/db-connections/:id", dbConnectionHandler.Delete)
	v.POST("/db-connections/:id/execute", dbConnectionHandler.Execute)

	// 测试用例只保留兼容压测所需的只读接口
	testHandler := handler.NewTestHandler(store.DB)
	v.GET("/test-cases", testHandler.GetTestCases)
	v.GET("/test-cases/:id", testHandler.GetTestCase)
	v.GET("/test-executions", testHandler.GetTestExecutions)

	// 压测管理
	v.POST("/load-tests", testHandler.CreateLoadTest)
	v.GET("/load-tests", testHandler.GetLoadTests)
	v.POST("/load-tests/:id/start", testHandler.StartLoadTest)
	v.GET("/load-tests/:id/result", testHandler.GetLoadTestResult)

	// 测试用户管理
	testUserHandler := handler.NewTestUserHandler(store.DB)
	v.POST("/test-users", testUserHandler.CreateTestUser)
	v.GET("/test-users", testUserHandler.GetTestUsers)
	v.GET("/test-users/:id", testUserHandler.GetTestUser)
	v.PUT("/test-users/:id", testUserHandler.UpdateTestUser)
	v.DELETE("/test-users/:id", testUserHandler.DeleteTestUser)

	// 快速测试
	v.POST("/test/execute", testHandler.ExecuteQuickTest)
	v.POST("/test/prepare", testHandler.PrepareQuickTest)
	v.POST("/test/complete", testHandler.CompleteQuickTest)

	// 测试流编排
	agentHandler := handler.NewAgentHandler(store.DB)
	agentHandler.StartInstanceCleanup(config.C.Agent.CleanupInterval(), config.C.Agent.InstanceTTL())
	v.POST("/agent/register", agentHandler.Register)
	v.GET("/agent/commands", agentHandler.GetCommands)
	v.POST("/agent/events", agentHandler.ReceiveEvent)
	v.GET("/agent/instances", agentHandler.ListInstances)
	v.DELETE("/agent/instances", agentHandler.ClearInstances)
	v.DELETE("/agent/instances/:id", agentHandler.DeleteInstance)
	v.GET("/agent/rules", agentHandler.ListRules)
	v.POST("/agent/rules", agentHandler.CreateRule)
	v.PUT("/agent/rules/:id", agentHandler.UpdateRule)
	v.PATCH("/agent/rules/:id/enabled", agentHandler.ToggleRule)
	v.DELETE("/agent/rules/:id", agentHandler.DeleteRule)
	v.GET("/agent/events", agentHandler.ListEvents)
	v.DELETE("/agent/events", agentHandler.ClearEvents)
	v.GET("/agent/events/:id", agentHandler.GetEvent)
	v.DELETE("/agent/events/:id", agentHandler.DeleteEvent)

	v.GET("/test-flow-folders", handler.ListTestFlowFolders)
	v.POST("/test-flow-folders", handler.CreateTestFlowFolder)
	v.PUT("/test-flow-folders/:id", handler.UpdateTestFlowFolder)
	v.DELETE("/test-flow-folders/:id", handler.DeleteTestFlowFolder)
	v.POST("/test-flows", handler.CreateTestFlow)
	v.GET("/test-flows", handler.ListTestFlows)
	v.GET("/test-flows/:id", handler.GetTestFlow)
	v.PUT("/test-flows/:id", handler.UpdateTestFlow)
	v.DELETE("/test-flows/:id", handler.DeleteTestFlow)
	v.POST("/test-flows/:id/execution-results", handler.SaveTestFlowExecution)
	v.GET("/test-flows/:id/export", handler.ExportTestFlow)
	v.GET("/test-flows/import-schema", handler.GetTestFlowImportSchema)
	v.POST("/test-flows/import", handler.ImportTestFlow)

	// 签名算法管理
	signHandler := handler.NewSignHandler(store.DB)
	v.POST("/sign-algorithms", signHandler.CreateSignAlgorithm)
	v.GET("/sign-algorithms", signHandler.ListSignAlgorithms)
	v.GET("/sign-algorithms/:id", signHandler.GetSignAlgorithm)
	v.PUT("/sign-algorithms/:id", signHandler.UpdateSignAlgorithm)
	v.DELETE("/sign-algorithms/:id", signHandler.DeleteSignAlgorithm)
	v.POST("/sign-algorithms/:id/compile", signHandler.CompileSignAlgorithm)
	v.POST("/sign-algorithms/:id/run", signHandler.RunScript)
	v.PUT("/apis/:apiId/sign-config", signHandler.UpdateApiSignConfig)
	v.GET("/sign-algorithms/builtin", signHandler.GetBuiltInAlgos)

	// 更新接口信息（描述和签名配置）
	v.PUT("/apis/:apiId/info", handler.UpdateApiInfo)

	// 直接通过 apiIdentityId 更新接口身份信息
	v.GET("/api-identities/:id", handler.GetApiIdentity)
	v.PUT("/api-identities/:id", handler.UpdateApiIdentity)

	v.GET("/ai/config", handler.GetAIConfig)
	v.GET("/ai/configs", handler.ListAIConfigs)
	v.PUT("/ai/config", auth.RequireAdmin(), handler.SaveAIConfig)
	v.PATCH("/ai/configs/:id/enabled", auth.RequireAdmin(), handler.ToggleAIConfigEnabled)
	v.POST("/ai/chat", handler.ChatWithAI)
	v.GET("/ai/chat-records", handler.ListAIChatRecords)

	v.GET("/backend-analysis/projects", handler.ListBackendProjects)
	v.POST("/backend-analysis/projects", handler.EnsureBackendProject)
	v.GET("/backend-analysis/projects/:id/snapshots", handler.ListBackendSnapshots)
	v.POST("/backend-analysis/projects/:id/snapshots", handler.CreateBackendSnapshot)
	v.DELETE("/backend-analysis/snapshots/:id", handler.DeleteBackendSnapshot)
	v.GET("/backend-analysis/snapshots/:id/graph", handler.GetBackendGraph)
	v.GET("/backend-analysis/snapshots/:id/panels/:view", handler.GetBackendPanel)
	v.PUT("/backend-analysis/snapshots/:id/layout", handler.SaveBackendLayout)

	v.GET("/debug/api-record/:id", auth.RequireAdmin(), debugApiRecord)
	log.Printf("[startup] all routes registered | count=%d", len(r.Routes()))

	log.Println("probe-center 启动在", config.C.Port)
	log.Printf("[alert] enabled=%v webhook=%t", config.C.Alert.Enabled, config.C.Alert.WebhookURL != "")
	if err := r.Run(config.C.Port); err != nil {
		observability.NotifyError("server_start_failed", err, map[string]interface{}{
			"port": config.C.Port,
		})
		log.Fatal("server start failed:", err)
	}
}

func debugApiRecord(c *gin.Context) {
	id := c.Param("id")
	var rec model.ApiRecord
	if err := store.DB.First(&rec, id).Error; err != nil {
		c.JSON(404, gin.H{"error": err.Error()})
		return
	}
	c.JSON(200, gin.H{
		"id":         rec.ID,
		"url":        rec.URL,
		"paramsJson": rec.ParamsJSON,
		"bodyJson":   rec.BodyJSON,
		"returnJson": rec.ReturnJSON,
		"paramsLen":  len(rec.ParamsJSON),
		"bodyLen":    len(rec.BodyJSON),
		"returnLen":  len(rec.ReturnJSON),
	})
}
