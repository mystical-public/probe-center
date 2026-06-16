package handler

import (
	"net/http"
	"strings"
	"time"

	"probe-center/auth"
	"probe-center/model"
	"probe-center/store"

	"github.com/gin-gonic/gin"
)

type credentialsRequest struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

func Register(c *gin.Context) {
	var req credentialsRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "请输入用户名和密码"})
		return
	}
	req.Username = strings.TrimSpace(req.Username)
	if len(req.Username) < 3 || len(req.Password) < 6 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "用户名至少 3 位，密码至少 6 位"})
		return
	}
	hash, err := auth.HashPassword(req.Password)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "密码处理失败"})
		return
	}
	user := model.User{Username: req.Username, PasswordHash: hash, Role: auth.RoleUser, Enabled: true}
	if err := store.DB.Create(&user).Error; err != nil {
		c.JSON(http.StatusConflict, gin.H{"error": "用户名已存在"})
		return
	}
	writeSession(c, user)
}

func Login(c *gin.Context) {
	var req credentialsRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "请输入用户名和密码"})
		return
	}
	var user model.User
	if err := store.DB.Where("username = ?", strings.TrimSpace(req.Username)).First(&user).Error; err != nil ||
		!user.Enabled || !auth.CheckPassword(user.PasswordHash, req.Password) {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "用户名或密码错误"})
		return
	}
	writeSession(c, user)
}

func Logout(c *gin.Context) {
	token := strings.TrimSpace(strings.TrimPrefix(c.GetHeader("Authorization"), "Bearer "))
	if token != "" {
		// Expired sessions are cleaned lazily; deleting all current-user sessions also
		// guarantees the active token can no longer be used.
		if user := auth.CurrentUser(c); user != nil {
			store.DB.Where("user_id = ?", user.ID).Delete(&model.UserSession{})
		}
	}
	c.JSON(http.StatusOK, gin.H{"message": "已退出登录"})
}

func Me(c *gin.Context) {
	user := auth.CurrentUser(c)
	c.JSON(http.StatusOK, userResponse(*user))
}

func writeSession(c *gin.Context, user model.User) {
	token, expiresAt, err := auth.NewSession(store.DB, user.ID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "创建登录会话失败"})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"token":     token,
		"expiresAt": expiresAt,
		"user":      userResponse(user),
	})
}

func userResponse(user model.User) gin.H {
	return gin.H{
		"id":       user.ID,
		"username": user.Username,
		"role":     user.Role,
		"enabled":  user.Enabled,
		"created":  user.Created.Format(time.RFC3339),
	}
}
