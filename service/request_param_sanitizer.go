package service

import (
	"math"
	"strconv"
	"strings"
)

// sanitizeParamValues removes unconfigured values before building the request.
// Empty strings, nils, and empty nested objects are treated as "not configured".
func sanitizeParamValues(paramValues map[string]map[string]interface{}) map[string]map[string]interface{} {
	if paramValues == nil {
		return map[string]map[string]interface{}{}
	}

	for paramType, params := range paramValues {
		if len(params) == 0 {
			delete(paramValues, paramType)
			continue
		}

		for key, value := range params {
			cleaned, keep := sanitizeValue(value)
			if !keep {
				delete(params, key)
				continue
			}
			params[key] = cleaned
		}

		if len(params) == 0 {
			delete(paramValues, paramType)
		}
	}

	return paramValues
}

func sanitizeValue(value interface{}) (interface{}, bool) {
	switch v := value.(type) {
	case nil:
		return nil, false
	case string:
		if strings.TrimSpace(v) == "" {
			return nil, false
		}
		return v, true
	case float64:
		if math.IsInf(v, 0) || math.IsNaN(v) {
			return value, true
		}
		if math.Trunc(v) == v {
			return strconv.FormatFloat(v, 'f', 0, 64), true
		}
		return value, true
	case map[string]interface{}:
		for key, child := range v {
			cleaned, keep := sanitizeValue(child)
			if !keep {
				delete(v, key)
				continue
			}
			v[key] = cleaned
		}
		if len(v) == 0 {
			return nil, false
		}
		return v, true
	case []interface{}:
		result := make([]interface{}, 0, len(v))
		for _, item := range v {
			cleaned, keep := sanitizeValue(item)
			if keep {
				result = append(result, cleaned)
			}
		}
		if len(result) == 0 {
			return nil, false
		}
		return result, true
	default:
		return value, true
	}
}
