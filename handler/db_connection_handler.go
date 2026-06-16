package handler

import (
	"net/http"
	"strconv"
	"strings"

	"probe-center/model"
	"probe-center/service"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type DBConnectionHandler struct {
	db *gorm.DB
}

func NewDBConnectionHandler(db *gorm.DB) *DBConnectionHandler {
	return &DBConnectionHandler{db: db}
}

type dbConnectionReq struct {
	ServiceID   uint   `json:"serviceId"`
	Environment string `json:"environment"`
	Name        string `json:"name"`
	DBType      string `json:"dbType"`
	Host        string `json:"host"`
	Port        int    `json:"port"`
	Mode        string `json:"mode"`
	Addresses   string `json:"addresses"`
	MasterName  string `json:"masterName"`
	Database    string `json:"database"`
	Username    string `json:"username"`
	Password    string `json:"password"`
	Readonly    bool   `json:"readonly"`
	Description string `json:"description"`
}

func (h *DBConnectionHandler) List(c *gin.Context) {
	serviceID, _ := strconv.Atoi(c.Query("serviceId"))
	environment := strings.TrimSpace(c.Query("environment"))
	query := h.db.Model(&model.DBConnection{})
	if serviceID > 0 {
		query = query.Where("service_id = ?", serviceID)
	}
	if environment != "" {
		query = query.Where("environment = ?", environment)
	}
	var items []model.DBConnection
	if err := query.Order("environment asc, db_type asc, name asc, id asc").Find(&items).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	for i := range items {
		if items[i].Password != "" {
			items[i].Password = "******"
		}
	}
	c.JSON(http.StatusOK, items)
}

func (h *DBConnectionHandler) Create(c *gin.Context) {
	var req dbConnectionReq
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	conn, err := buildDBConnectionFromReq(req)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if err := h.db.Create(&conn).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	conn.Password = "******"
	c.JSON(http.StatusOK, conn)
}

func (h *DBConnectionHandler) Update(c *gin.Context) {
	var conn model.DBConnection
	if err := h.db.First(&conn, c.Param("id")).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "db connection not found"})
		return
	}
	var req dbConnectionReq
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	next, err := buildDBConnectionFromReq(req)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	conn.ServiceID = next.ServiceID
	conn.Environment = next.Environment
	conn.Name = next.Name
	conn.DBType = next.DBType
	conn.Host = next.Host
	conn.Port = next.Port
	conn.Mode = next.Mode
	conn.Addresses = next.Addresses
	conn.MasterName = next.MasterName
	conn.Database = next.Database
	conn.Username = next.Username
	if req.Password != "" && req.Password != "******" {
		conn.Password = req.Password
	}
	conn.Readonly = next.Readonly
	conn.Description = next.Description
	if err := h.db.Save(&conn).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	conn.Password = "******"
	c.JSON(http.StatusOK, conn)
}

func (h *DBConnectionHandler) Delete(c *gin.Context) {
	if err := h.db.Delete(&model.DBConnection{}, c.Param("id")).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"msg": "ok"})
}

func (h *DBConnectionHandler) Execute(c *gin.Context) {
	var conn model.DBConnection
	if err := h.db.First(&conn, c.Param("id")).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "db connection not found"})
		return
	}
	var req service.DBNodeExecuteRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, service.ExecuteDBNode(conn, req))
}

func buildDBConnectionFromReq(req dbConnectionReq) (model.DBConnection, error) {
	dbType := strings.ToLower(strings.TrimSpace(req.DBType))
	if dbType != "mysql" && dbType != "redis" {
		return model.DBConnection{}, httpError("dbType must be mysql or redis")
	}
	if req.ServiceID == 0 || strings.TrimSpace(req.Name) == "" {
		return model.DBConnection{}, httpError("serviceId and name are required")
	}
	mode := normalizeDBConnectionMode(dbType, req.Mode)
	host := strings.TrimSpace(req.Host)
	addresses := normalizeRedisAddressesInput(req.Addresses)
	masterName := normalizeRedisMasterNameInput(req.MasterName)
	if dbType == "mysql" {
		if host == "" || req.Port <= 0 {
			return model.DBConnection{}, httpError("mysql host and port are required")
		}
	} else if err := validateRedisConnectionReq(mode, host, req.Port, addresses, masterName); err != nil {
		return model.DBConnection{}, err
	}
	return model.DBConnection{
		ServiceID:   req.ServiceID,
		Environment: strings.TrimSpace(req.Environment),
		Name:        strings.TrimSpace(req.Name),
		DBType:      dbType,
		Host:        host,
		Port:        req.Port,
		Mode:        mode,
		Addresses:   addresses,
		MasterName:  masterName,
		Database:    strings.TrimSpace(req.Database),
		Username:    strings.TrimSpace(req.Username),
		Password:    req.Password,
		Readonly:    req.Readonly,
		Description: strings.TrimSpace(req.Description),
	}, nil
}

func normalizeDBConnectionMode(dbType string, mode string) string {
	if dbType != "redis" {
		return "standalone"
	}
	switch strings.ToLower(strings.TrimSpace(mode)) {
	case "", "single", "standalone":
		return "standalone"
	case "sentinel":
		return "sentinel"
	case "cluster":
		return "cluster"
	case "masterslave", "master-slave", "master_slave":
		return "masterSlave"
	default:
		return strings.TrimSpace(mode)
	}
}

func validateRedisConnectionReq(mode string, host string, port int, addresses string, masterName string) error {
	switch mode {
	case "standalone":
		if host == "" || port <= 0 {
			return httpError("standalone redis requires host and port")
		}
		return nil
	case "sentinel":
		if addresses == "" {
			return httpError("sentinel redis requires node addresses")
		}
		if masterName == "" {
			return httpError("sentinel redis requires master name")
		}
		return nil
	case "cluster":
		if addresses == "" {
			return httpError("redis cluster requires node addresses")
		}
		return nil
	case "masterSlave":
		if addresses == "" {
			return httpError("redis master/slave requires node addresses")
		}
		return nil
	default:
		return httpError("unsupported redis mode")
	}
}

func normalizeRedisAddressesInput(raw string) string {
	text := strings.TrimSpace(raw)
	if text == "" {
		return ""
	}
	text = strings.ReplaceAll(text, "\r\n", "\n")
	lines := strings.Split(text, "\n")
	parts := make([]string, 0, len(lines))
	for _, line := range lines {
		item := strings.TrimSpace(line)
		if item == "" {
			continue
		}
		lower := strings.ToLower(item)
		if strings.HasPrefix(lower, "nodes:") {
			item = strings.TrimSpace(item[len("nodes:"):])
		} else if strings.HasPrefix(lower, "- ") {
			item = strings.TrimSpace(item[2:])
		}
		if item != "" {
			parts = append(parts, item)
		}
	}
	return strings.Join(parts, ",")
}

func normalizeRedisMasterNameInput(raw string) string {
	text := strings.TrimSpace(raw)
	lower := strings.ToLower(text)
	if strings.HasPrefix(lower, "master:") {
		return strings.TrimSpace(text[len("master:"):])
	}
	return text
}

func httpError(message string) error {
	return &dbConnectionValidationError{message: message}
}

type dbConnectionValidationError struct {
	message string
}

func (e *dbConnectionValidationError) Error() string {
	return e.message
}
