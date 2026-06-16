package handler

import (
	"net/http"
	"probe-center/model"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type TestUserHandler struct {
	db *gorm.DB
}

func NewTestUserHandler(db *gorm.DB) *TestUserHandler {
	return &TestUserHandler{db: db}
}

// CreateTestUser 创建测试用户
func (h *TestUserHandler) CreateTestUser(c *gin.Context) {
	var req model.TestUser
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	if err := h.db.Create(&req).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, req)
}

// GetTestUsers 获取测试用户列表
func (h *TestUserHandler) GetTestUsers(c *gin.Context) {
	serviceID := c.Query("serviceId")

	var users []model.TestUser
	query := h.db.Model(&model.TestUser{})

	if serviceID != "" {
		query = query.Where("service_id = ?", serviceID)
	}

	query.Order("created desc").Find(&users)
	c.JSON(http.StatusOK, users)
}

// GetTestUser 获取单个测试用户
func (h *TestUserHandler) GetTestUser(c *gin.Context) {
	id := c.Param("id")
	var user model.TestUser

	if err := h.db.First(&user, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "测试用户不存在"})
		return
	}

	c.JSON(http.StatusOK, user)
}

// UpdateTestUser 更新测试用户
func (h *TestUserHandler) UpdateTestUser(c *gin.Context) {
	id := c.Param("id")
	var user model.TestUser

	if err := h.db.First(&user, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "测试用户不存在"})
		return
	}

	if err := c.ShouldBindJSON(&user); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	h.db.Save(&user)
	c.JSON(http.StatusOK, user)
}

// DeleteTestUser 删除测试用户
func (h *TestUserHandler) DeleteTestUser(c *gin.Context) {
	id := c.Param("id")
	h.db.Delete(&model.TestUser{}, id)
	c.JSON(http.StatusOK, gin.H{"message": "删除成功"})
}
