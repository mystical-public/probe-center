package observability

import (
	"bytes"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"time"

	"probe-center/config"
)

type alertPayload struct {
	Title   string                 `json:"title"`
	Service string                 `json:"service"`
	Time    string                 `json:"time"`
	Fields  map[string]interface{} `json:"fields,omitempty"`
}

func Notify(title string, fields map[string]interface{}) {
	log.Printf("[ALERT] title=%s fields=%s", title, marshal(fields))

	if !config.C.Alert.Enabled || config.C.Alert.WebhookURL == "" {
		return
	}

	timeout := config.C.Alert.TimeoutSec
	if timeout <= 0 {
		timeout = 3
	}

	body, err := json.Marshal(alertPayload{
		Title:   title,
		Service: "probe-center",
		Time:    time.Now().Format(time.RFC3339),
		Fields:  fields,
	})
	if err != nil {
		log.Printf("[ALERT] marshal failed: %v", err)
		return
	}

	req, err := http.NewRequest(http.MethodPost, config.C.Alert.WebhookURL, bytes.NewReader(body))
	if err != nil {
		log.Printf("[ALERT] build request failed: %v", err)
		return
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := (&http.Client{Timeout: time.Duration(timeout) * time.Second}).Do(req)
	if err != nil {
		log.Printf("[ALERT] send failed: %v", err)
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode >= http.StatusBadRequest {
		log.Printf("[ALERT] webhook status=%d", resp.StatusCode)
	}
}

func NotifyError(title string, err error, fields map[string]interface{}) {
	if fields == nil {
		fields = map[string]interface{}{}
	}
	if err != nil {
		fields["error"] = err.Error()
	}
	Notify(title, fields)
}

func marshal(v interface{}) string {
	if v == nil {
		return "{}"
	}
	b, err := json.Marshal(v)
	if err != nil {
		return fmt.Sprintf("%v", v)
	}
	return string(b)
}
