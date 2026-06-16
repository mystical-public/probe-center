package handler

import (
	"net/http"
	"strconv"

	"probe-center/auth"
	"probe-center/model"
	"probe-center/service"
	"probe-center/store"

	"github.com/gin-gonic/gin"
)

func ListBackendProjects(c *gin.Context) {
	result, err := service.ListBackendProjects(store.DB)
	if err == nil {
		if user := auth.CurrentUser(c); user != nil && user.Role != auth.RoleAdmin {
			var allowed []uint
			store.DB.Model(&model.UserService{}).Where("user_id = ?", user.ID).Pluck("service_id", &allowed)
			allowedSet := make(map[uint]bool, len(allowed))
			for _, id := range allowed {
				allowedSet[id] = true
			}
			filtered := make([]model.BackendProject, 0, len(result))
			for _, item := range result {
				if allowedSet[item.ServiceID] {
					filtered = append(filtered, item)
				}
			}
			result = filtered
		}
	}
	writeBackendAnalysisResult(c, result, err, http.StatusOK)
}

func EnsureBackendProject(c *gin.Context) {
	var payload struct {
		ServiceID uint `json:"serviceId"`
	}
	if err := c.ShouldBindJSON(&payload); err != nil || payload.ServiceID == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "serviceId is required"})
		return
	}
	result, err := service.EnsureBackendProject(store.DB, payload.ServiceID)
	writeBackendAnalysisResult(c, result, err, http.StatusOK)
}

func ListBackendSnapshots(c *gin.Context) {
	id, err := parseUintParam(c.Param("id"))
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid project id"})
		return
	}
	result, err := service.ListBackendSnapshots(store.DB, id)
	writeBackendAnalysisResult(c, result, err, http.StatusOK)
}

func CreateBackendSnapshot(c *gin.Context) {
	id, err := parseUintParam(c.Param("id"))
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid project id"})
		return
	}
	var payload service.BackendSnapshotPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	result, err := service.CreateBackendSnapshot(store.DB, id, payload)
	writeBackendAnalysisResult(c, result, err, http.StatusAccepted)
}

func DeleteBackendSnapshot(c *gin.Context) {
	id, err := parseUintParam(c.Param("id"))
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid snapshot id"})
		return
	}
	err = service.DeleteBackendSnapshot(store.DB, id)
	writeBackendAnalysisResult(c, gin.H{"ok": true}, err, http.StatusOK)
}

func GetBackendGraph(c *gin.Context) {
	id, err := parseUintParam(c.Param("id"))
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid snapshot id"})
		return
	}
	depth, _ := strconv.Atoi(c.DefaultQuery("depth", "1"))
	result, err := service.GetBackendGraph(store.DB, id, depth)
	writeBackendAnalysisResult(c, result, err, http.StatusOK)
}

func GetBackendPanel(c *gin.Context) {
	id, err := parseUintParam(c.Param("id"))
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid snapshot id"})
		return
	}
	result, err := service.GetBackendPanel(store.DB, id, c.Param("view"))
	writeBackendAnalysisResult(c, result, err, http.StatusOK)
}

func SaveBackendLayout(c *gin.Context) {
	id, err := parseUintParam(c.Param("id"))
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid snapshot id"})
		return
	}
	var payload struct {
		Depth int                    `json:"depth"`
		Nodes map[string]interface{} `json:"nodes"`
	}
	if err := c.ShouldBindJSON(&payload); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	result, err := service.SaveBackendLayout(store.DB, id, payload.Depth, payload.Nodes)
	writeBackendAnalysisResult(c, result, err, http.StatusOK)
}

func writeBackendAnalysisResult(c *gin.Context, result interface{}, err error, status int) {
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	c.JSON(status, result)
}
