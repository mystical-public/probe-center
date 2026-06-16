package observability

import (
	"bytes"
	"fmt"
	"io"
	"log"
	"runtime/debug"
	"strings"
	"sync/atomic"
	"time"

	"github.com/gin-gonic/gin"
)

const maxLoggedBodyBytes = 2048

var requestSeq uint64

type bodyLogWriter struct {
	gin.ResponseWriter
	body bytes.Buffer
}

func (w *bodyLogWriter) Write(b []byte) (int, error) {
	if w.body.Len() < maxLoggedBodyBytes {
		remain := maxLoggedBodyBytes - w.body.Len()
		if len(b) > remain {
			w.body.Write(b[:remain])
		} else {
			w.body.Write(b)
		}
	}
	return w.ResponseWriter.Write(b)
}

func RequestIDMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		reqID := c.GetHeader("X-Request-Id")
		if reqID == "" {
			reqID = fmt.Sprintf("pc-%d-%06d", time.Now().Unix(), atomic.AddUint64(&requestSeq, 1)%1000000)
		}
		c.Set("request_id", reqID)
		c.Header("X-Request-Id", reqID)
		c.Next()
	}
}

func AccessLogMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		start := time.Now()
		reqBody := captureRequestBody(c)
		writer := &bodyLogWriter{ResponseWriter: c.Writer}
		c.Writer = writer

		c.Next()

		reqID := requestIDFromContext(c)
		status := c.Writer.Status()
		duration := time.Since(start)
		errs := c.Errors.ByType(gin.ErrorTypeAny).String()
		respBody := sanitizeBody(writer.body.String())

		log.Printf("[HTTP] req_id=%s method=%s path=%s raw_query=%s status=%d duration_ms=%d ip=%s req_body=%s resp_body=%s errors=%s",
			reqID,
			c.Request.Method,
			c.Request.URL.Path,
			c.Request.URL.RawQuery,
			status,
			duration.Milliseconds(),
			c.ClientIP(),
			reqBody,
			respBody,
			sanitizeBody(errs),
		)

		if status >= 500 && !wasAlerted(c) {
			Notify("http_5xx", map[string]interface{}{
				"requestId": reqID,
				"method":    c.Request.Method,
				"path":      c.Request.URL.Path,
				"query":     c.Request.URL.RawQuery,
				"status":    status,
				"duration":  duration.Milliseconds(),
				"ip":        c.ClientIP(),
				"reqBody":   reqBody,
				"respBody":  respBody,
				"errors":    sanitizeBody(errs),
			})
		}
	}
}

func RecoveryMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		defer func() {
			if rec := recover(); rec != nil {
				reqID := requestIDFromContext(c)
				stack := sanitizeBody(string(debug.Stack()))
				reqBody := captureRequestBody(c)

				log.Printf("[PANIC] req_id=%s method=%s path=%s panic=%v stack=%s", reqID, c.Request.Method, c.Request.URL.Path, rec, stack)
				c.Set("alerted", true)
				Notify("panic", map[string]interface{}{
					"requestId": reqID,
					"method":    c.Request.Method,
					"path":      c.Request.URL.Path,
					"query":     c.Request.URL.RawQuery,
					"ip":        c.ClientIP(),
					"panic":     fmt.Sprint(rec),
					"reqBody":   reqBody,
					"stack":     stack,
				})

				c.AbortWithStatusJSON(500, gin.H{
					"error":     "internal server error",
					"requestId": reqID,
				})
			}
		}()
		c.Next()
	}
}

func requestIDFromContext(c *gin.Context) string {
	if v, ok := c.Get("request_id"); ok {
		if s, ok := v.(string); ok && s != "" {
			return s
		}
	}
	return ""
}

func wasAlerted(c *gin.Context) bool {
	v, ok := c.Get("alerted")
	if !ok {
		return false
	}
	alerted, _ := v.(bool)
	return alerted
}

func captureRequestBody(c *gin.Context) string {
	if c.Request == nil || c.Request.Body == nil {
		return ""
	}
	contentType := strings.ToLower(c.GetHeader("Content-Type"))
	if contentType != "" && !strings.Contains(contentType, "json") && !strings.Contains(contentType, "text") && !strings.Contains(contentType, "x-www-form-urlencoded") {
		return "[skipped]"
	}

	body, err := io.ReadAll(c.Request.Body)
	if err != nil {
		return fmt.Sprintf("[read_body_failed:%v]", err)
	}
	c.Request.Body = io.NopCloser(bytes.NewBuffer(body))
	logBody := body
	if len(logBody) > maxLoggedBodyBytes {
		logBody = logBody[:maxLoggedBodyBytes]
	}
	return sanitizeBody(string(logBody))
}

func sanitizeBody(body string) string {
	body = strings.TrimSpace(body)
	if body == "" {
		return ""
	}
	body = strings.ReplaceAll(body, "\n", "\\n")
	body = strings.ReplaceAll(body, "\r", "\\r")
	if len(body) > maxLoggedBodyBytes {
		return body[:maxLoggedBodyBytes] + "...(truncated)"
	}
	return body
}
