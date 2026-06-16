package service

import (
	"encoding/json"
	"fmt"
	"math"
	"strconv"
)

func ResolveScriptParamValues(values map[string]interface{}, input map[string]interface{}) error {
	for key, value := range values {
		if rule, ok := value.(map[string]interface{}); ok && rule["type"] == "script" {
			scriptID := toUint(rule["scriptId"])
			if scriptID == 0 {
				continue
			}
			result, err := ExecuteVariableScript(scriptID, input)
			if err != nil {
				return err
			}
			values[key] = normalizeScriptParamPrimitive(pickScriptParamValue(result, "", key))
			continue
		}
		if nested, ok := value.(map[string]interface{}); ok {
			if err := ResolveScriptParamValues(nested, input); err != nil {
				return err
			}
		}
	}
	return nil
}

func normalizeScriptParamPrimitive(value interface{}) interface{} {
	switch v := value.(type) {
	case json.Number:
		return v.String()
	case float64:
		if math.IsInf(v, 0) || math.IsNaN(v) {
			return v
		}
		if math.Trunc(v) == v {
			return strconv.FormatFloat(v, 'f', 0, 64)
		}
		return strconv.FormatFloat(v, 'f', -1, 64)
	default:
		return v
	}
}

func pickScriptParamValue(value interface{}, output string, paramName string) interface{} {
	if obj, ok := value.(map[string]interface{}); ok {
		if output != "" && output != "<nil>" {
			if v, exists := obj[output]; exists {
				return v
			}
		}
		if v, exists := obj[paramName]; exists {
			return v
		}
		if len(obj) == 1 {
			for _, v := range obj {
				return v
			}
		}
		return obj
	}
	return value
}

func toUint(value interface{}) uint {
	switch v := value.(type) {
	case uint:
		return v
	case int:
		return uint(v)
	case int64:
		return uint(v)
	case float64:
		return uint(v)
	case string:
		var id uint
		_, _ = fmt.Sscanf(v, "%d", &id)
		return id
	default:
		return 0
	}
}
