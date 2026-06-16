package handler

import (
	"net/http"
	"strconv"

	"probe-center/service"
	"probe-center/store"

	"github.com/gin-gonic/gin"
)

func GetServiceGitConfig(c *gin.Context) {
	serviceID, ok := parseServiceID(c)
	if !ok {
		return
	}
	result, err := service.GetServiceGitConfig(store.DB, serviceID)
	writeGitResult(c, result, err)
}

func SaveServiceGitConfig(c *gin.Context) {
	serviceID, ok := parseServiceID(c)
	if !ok {
		return
	}
	var payload service.GitConfigPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	result, err := service.SaveServiceGitConfig(store.DB, serviceID, payload)
	writeGitResult(c, result, err)
}

func CloneServiceRepository(c *gin.Context) {
	serviceID, ok := parseServiceID(c)
	if !ok {
		return
	}
	result, err := service.CloneServiceRepository(store.DB, serviceID)
	writeGitResult(c, result, err)
}

func GetServiceGitStatus(c *gin.Context) {
	serviceID, ok := parseServiceID(c)
	if !ok {
		return
	}
	result, err := service.GetServiceGitStatus(store.DB, serviceID)
	writeGitResult(c, result, err)
}

func CheckoutServiceGitBranch(c *gin.Context) {
	serviceID, ok := parseServiceID(c)
	if !ok {
		return
	}
	var req struct {
		Branch string `json:"branch"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	result, err := service.CheckoutServiceGitBranch(store.DB, serviceID, req.Branch)
	writeGitResult(c, result, err)
}

func PullServiceRepository(c *gin.Context) {
	serviceID, ok := parseServiceID(c)
	if !ok {
		return
	}
	result, err := service.PullServiceRepository(store.DB, serviceID)
	writeGitResult(c, result, err)
}

func PushServiceRepository(c *gin.Context) {
	serviceID, ok := parseServiceID(c)
	if !ok {
		return
	}
	result, err := service.PushServiceRepository(store.DB, serviceID)
	writeGitResult(c, result, err)
}

func ListServiceGitCommits(c *gin.Context) {
	serviceID, ok := parseServiceID(c)
	if !ok {
		return
	}
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "12"))
	result, err := service.ListServiceGitCommits(serviceID, limit)
	writeGitResult(c, result, err)
}

func ListServiceCodeTree(c *gin.Context) {
	serviceID, ok := parseServiceID(c)
	if !ok {
		return
	}
	result, err := service.ListServiceCodeTree(serviceID, c.Query("path"))
	writeGitResult(c, result, err)
}

func ReadServiceCodeFile(c *gin.Context) {
	serviceID, ok := parseServiceID(c)
	if !ok {
		return
	}
	result, err := service.ReadServiceCodeFile(serviceID, c.Query("path"))
	writeGitResult(c, result, err)
}

func SaveServiceCodeFile(c *gin.Context) {
	serviceID, ok := parseServiceID(c)
	if !ok {
		return
	}
	var payload service.CodeFilePayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	result, err := service.SaveServiceCodeFile(serviceID, payload)
	writeGitResult(c, result, err)
}

func parseServiceID(c *gin.Context) (uint, bool) {
	rawID := serviceIDParam(c)
	id, err := strconv.ParseUint(rawID, 10, 64)
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid service id"})
		return 0, false
	}
	return uint(id), true
}

func writeGitResult(c *gin.Context, result interface{}, err error) {
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, result)
}
