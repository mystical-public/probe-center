package handler

import (
	"net/http"
	"sort"

	"probe-center/auth"
	"probe-center/model"
	"probe-center/store"

	"github.com/gin-gonic/gin"
)

func ListUsers(c *gin.Context) {
	var users []model.User
	store.DB.Order("id").Find(&users)
	result := make([]gin.H, 0, len(users))
	for _, user := range users {
		var serviceIDs []uint
		store.DB.Model(&model.UserService{}).Where("user_id = ?", user.ID).Pluck("service_id", &serviceIDs)
		sort.Slice(serviceIDs, func(i, j int) bool { return serviceIDs[i] < serviceIDs[j] })
		item := userResponse(user)
		item["serviceIds"] = serviceIDs
		result = append(result, item)
	}
	c.JSON(http.StatusOK, result)
}

func UpdateUser(c *gin.Context) {
	var user model.User
	if err := store.DB.First(&user, c.Param("id")).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "用户不存在"})
		return
	}
	var req struct {
		Enabled    *bool  `json:"enabled"`
		Role       string `json:"role"`
		ServiceIDs []uint `json:"serviceIds"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	current := auth.CurrentUser(c)
	if current != nil && current.ID == user.ID && (req.Role == auth.RoleUser || req.Enabled != nil && !*req.Enabled) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "不能停用或降级当前登录管理员"})
		return
	}
	if req.Enabled != nil {
		user.Enabled = *req.Enabled
	}
	if req.Role == auth.RoleAdmin || req.Role == auth.RoleUser {
		user.Role = req.Role
	}
	tx := store.DB.Begin()
	if err := tx.Save(&user).Error; err != nil {
		tx.Rollback()
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	if user.Role == auth.RoleAdmin {
		req.ServiceIDs = nil
	}
	tx.Where("user_id = ?", user.ID).Delete(&model.UserService{})
	for _, serviceID := range req.ServiceIDs {
		tx.Create(&model.UserService{UserID: user.ID, ServiceID: serviceID})
	}
	if err := tx.Commit().Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, userResponse(user))
}
