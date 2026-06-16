package auth

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"

	"probe-center/config"
	"probe-center/model"

	"github.com/gin-gonic/gin"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"
)

const (
	ContextUserKey = "authUser"
	RoleAdmin      = "admin"
	RoleUser       = "user"
)

func HashPassword(password string) (string, error) {
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	return string(hash), err
}

func CheckPassword(hash, password string) bool {
	return bcrypt.CompareHashAndPassword([]byte(hash), []byte(password)) == nil
}

func EnsureDefaultAdmin(db *gorm.DB) error {
	username := strings.TrimSpace(config.C.Auth.DefaultAdminUsername)
	password := strings.TrimSpace(config.C.Auth.DefaultAdminPassword)
	if username == "" {
		username = "admin"
	}

	var count int64
	if err := db.Model(&model.User{}).Where("role = ?", RoleAdmin).Count(&count).Error; err != nil {
		return err
	}
	if count > 0 {
		return nil
	}
	if password == "" {
		generated, err := generateBootstrapPassword()
		if err != nil {
			return err
		}
		password = generated
		log.Printf("[Auth] generated one-time bootstrap admin password for %q: %s", username, password)
	}
	hash, err := HashPassword(password)
	if err != nil {
		return err
	}
	return db.Create(&model.User{
		Username:     username,
		PasswordHash: hash,
		Role:         RoleAdmin,
		Enabled:      true,
	}).Error
}

func generateBootstrapPassword() (string, error) {
	raw := make([]byte, 18)
	if _, err := rand.Read(raw); err != nil {
		return "", err
	}
	return hex.EncodeToString(raw), nil
}

func NewSession(db *gorm.DB, userID uint) (string, time.Time, error) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", time.Time{}, err
	}
	token := hex.EncodeToString(raw)
	expires := time.Now().Add(time.Duration(sessionHours()) * time.Hour)
	err := db.Create(&model.UserSession{
		UserID:    userID,
		TokenHash: tokenHash(token),
		ExpiresAt: expires,
	}).Error
	return token, expires, err
}

func CurrentUser(c *gin.Context) *model.User {
	value, ok := c.Get(ContextUserKey)
	if !ok {
		return nil
	}
	user, _ := value.(*model.User)
	return user
}

func IsAdmin(c *gin.Context) bool {
	user := CurrentUser(c)
	return user != nil && user.Role == RoleAdmin
}

func Middleware(db *gorm.DB) gin.HandlerFunc {
	return func(c *gin.Context) {
		token := bearerToken(c)
		if token == "" {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "请先登录"})
			return
		}
		if config.C.Auth.Enabled && config.C.Auth.Token != "" && token == config.C.Auth.Token {
			c.Set(ContextUserKey, &model.User{Username: "system-token", Role: RoleAdmin, Enabled: true})
			c.Next()
			return
		}

		var session model.UserSession
		if err := db.Where("token_hash = ? AND expires_at > ?", tokenHash(token), time.Now()).First(&session).Error; err != nil {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "登录已失效，请重新登录"})
			return
		}
		var user model.User
		if err := db.First(&user, session.UserID).Error; err != nil || !user.Enabled {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "账号不可用"})
			return
		}
		c.Set(ContextUserKey, &user)

		if user.Role != RoleAdmin {
			serviceID, err := requestServiceID(c, db)
			if err != nil {
				c.AbortWithStatusJSON(http.StatusBadRequest, gin.H{"error": err.Error()})
				return
			}
			if serviceID > 0 {
				var count int64
				db.Model(&model.UserService{}).Where("user_id = ? AND service_id = ?", user.ID, serviceID).Count(&count)
				if count == 0 {
					c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "无权访问该项目"})
					return
				}
			} else if projectScopeRequired(c.FullPath()) {
				c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "普通用户访问该接口时必须指定已授权项目"})
				return
			}
		}
		c.Next()
	}
}

func projectScopeRequired(path string) bool {
	switch path {
	case "/db-connections", "/test-cases", "/test-executions", "/load-tests",
		"/test-users", "/test-flow-folders", "/test-flows":
		return true
	default:
		return false
	}
}

func RequireAdmin() gin.HandlerFunc {
	return func(c *gin.Context) {
		if !IsAdmin(c) {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "仅管理员可执行此操作"})
			return
		}
		c.Next()
	}
}

func bearerToken(c *gin.Context) string {
	header := strings.TrimSpace(c.GetHeader("Authorization"))
	if strings.HasPrefix(strings.ToLower(header), "bearer ") {
		return strings.TrimSpace(header[7:])
	}
	return strings.TrimSpace(c.GetHeader("X-Probe-Token"))
}

func tokenHash(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

func sessionHours() int {
	if config.C.Auth.SessionHours > 0 {
		return config.C.Auth.SessionHours
	}
	return 168
}

func requestServiceID(c *gin.Context, db *gorm.DB) (uint, error) {
	if id := firstUint(c.Param("serviceId"), c.Query("serviceId")); id > 0 {
		return id, nil
	}
	if id := serviceIDFromBody(c); id > 0 {
		return id, nil
	}

	type lookup struct {
		param string
		model interface{}
	}
	lookups := []lookup{
		{"versionId", &model.Version{}},
		{"apiId", &model.ApiRecord{}},
	}
	for _, item := range lookups {
		if id := firstUint(c.Param(item.param)); id > 0 {
			var row struct{ ServiceID uint }
			if err := db.Model(item.model).Select("service_id").Where("id = ?", id).Scan(&row).Error; err != nil {
				return 0, err
			}
			return row.ServiceID, nil
		}
	}

	id := firstUint(c.Param("id"))
	if id == 0 {
		return 0, nil
	}
	path := c.FullPath()
	if strings.HasPrefix(path, "/backend-analysis/projects/") {
		var project model.BackendProject
		db.Select("service_id").First(&project, id)
		return project.ServiceID, nil
	}
	if strings.HasPrefix(path, "/backend-analysis/snapshots/") {
		var snapshot model.ProjectSnapshot
		db.Select("project_id").First(&snapshot, id)
		var project model.BackendProject
		db.Select("service_id").First(&project, snapshot.ProjectID)
		return project.ServiceID, nil
	}
	var target interface{}
	switch {
	case strings.HasPrefix(path, "/base-params/"):
		target = &model.BaseParam{}
	case strings.HasPrefix(path, "/db-connections/"):
		target = &model.DBConnection{}
	case strings.HasPrefix(path, "/test-users/"):
		target = &model.TestUser{}
	case strings.HasPrefix(path, "/test-flows/"):
		target = &model.TestFlow{}
	case strings.HasPrefix(path, "/test-flow-folders/"):
		target = &model.TestFlowFolder{}
	case strings.HasPrefix(path, "/load-tests/"):
		target = &model.LoadTest{}
	case strings.HasPrefix(path, "/api-identities/"):
		target = &model.ApiIdentity{}
	default:
		return 0, nil
	}
	var row struct{ ServiceID uint }
	if err := db.Model(target).Select("service_id").Where("id = ?", id).Scan(&row).Error; err != nil {
		return 0, err
	}
	return row.ServiceID, nil
}

func serviceIDFromBody(c *gin.Context) uint {
	if c.Request.Body == nil || c.Request.ContentLength == 0 ||
		!strings.Contains(c.GetHeader("Content-Type"), "application/json") {
		return 0
	}
	data, err := io.ReadAll(c.Request.Body)
	if err != nil {
		return 0
	}
	c.Request.Body = io.NopCloser(bytes.NewReader(data))
	var body struct {
		ServiceID uint `json:"serviceId"`
	}
	_ = json.Unmarshal(data, &body)
	return body.ServiceID
}

func firstUint(values ...string) uint {
	for _, value := range values {
		id, err := strconv.ParseUint(value, 10, 64)
		if err == nil && id > 0 {
			return uint(id)
		}
	}
	return 0
}
