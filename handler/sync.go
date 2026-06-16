package handler

import (
	"fmt"
	"io"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"

	"probe-center/service"

	"github.com/gin-gonic/gin"
)

type syncReq struct {
	Tag    string `json:"tag"` // 版本标签，可选
	Format string `json:"format"`
}

type importAPIReq struct {
	Tag     string `json:"tag"`
	Mode    string `json:"mode"`
	Format  string `json:"format"`
	URL     string `json:"url"`
	Text    string `json:"text"`
	Content string `json:"content"`
	JSON    string `json:"json"`
}

func fetchImportAPIText(rawURL string) (string, error) {
	url := strings.TrimSpace(rawURL)
	if url == "" {
		return "", fmt.Errorf("JSON API URL 必填")
	}
	lowerURL := strings.ToLower(url)
	if !strings.HasPrefix(lowerURL, "http://") && !strings.HasPrefix(lowerURL, "https://") {
		return "", fmt.Errorf("JSON API URL 必须以 http:// 或 https:// 开头")
	}

	resp, err := importAPIHTTPClient.Get(url)
	if err != nil {
		return "", fmt.Errorf("server 调用 API 失败: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("server 调用 API 返回 HTTP %d", resp.StatusCode)
	}

	const maxImportBodySize = 20 << 20
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxImportBodySize+1))
	if err != nil {
		return "", fmt.Errorf("读取 JSON API 响应失败: %w", err)
	}
	if len(body) > maxImportBodySize {
		return "", fmt.Errorf("JSON API 响应超过 20MB")
	}
	return strings.TrimSpace(string(body)), nil
}

var importAPIHTTPClient = &http.Client{
	Timeout: 30 * time.Second,
}

// SyncAPIs 拉取目标服务的 API 文档并落库
func SyncAPIs(c *gin.Context) {
	idStr := c.Param("serviceId")
	log.Printf("[handler] 收到同步请求 | serviceId: %s", idStr)
	serviceID, err := strconv.ParseUint(idStr, 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "无效的 serviceId"})
		return
	}

	var req syncReq
	c.ShouldBindJSON(&req)
	log.Printf("[handler] 同步参数 | tag: %s | format: %s", req.Tag, req.Format)

	ver, err := service.SyncAPIs(uint(serviceID), req.Tag, req.Format)
	if err != nil {
		log.Printf("[handler] 同步失败: %v", err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	log.Printf("[handler] 同步成功 | versionId: %d | apiCount: %d", ver.ID, ver.ApiCount)
	c.JSON(http.StatusOK, ver)
}

// ImportAPIs 从粘贴的 probe-api JSON 文本导入接口快照
func ImportAPIs(c *gin.Context) {
	idStr := c.Param("serviceId")
	log.Printf("[handler] 收到离线导入请求 | serviceId: %s", idStr)
	serviceID, err := strconv.ParseUint(idStr, 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "无效的 serviceId"})
		return
	}

	var req importAPIReq
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	text := req.Text
	if text == "" {
		text = req.Content
	}
	if text == "" {
		text = req.JSON
	}
	mode := strings.TrimSpace(strings.ToLower(req.Mode))
	if mode == "" {
		mode = "manual"
	}
	switch mode {
	case "server":
		text, err = fetchImportAPIText(req.URL)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
	case "web", "manual":
	default:
		c.JSON(http.StatusBadRequest, gin.H{"error": "不支持的导入模式"})
		return
	}
	if text == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "请粘贴 probe-api JSON 内容"})
		return
	}

	ver, err := service.ImportAPIsFromText(uint(serviceID), req.Tag, text, req.Format)
	if err != nil {
		log.Printf("[handler] 离线导入失败: %v", err)
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	log.Printf("[handler] 离线导入成功 | versionId: %d | apiCount: %d", ver.ID, ver.ApiCount)
	c.JSON(http.StatusOK, ver)
}
