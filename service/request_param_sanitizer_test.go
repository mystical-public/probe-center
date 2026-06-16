package service

import "testing"

func TestSanitizeParamValuesFormatsIntegerFloatWithoutScientificNotation(t *testing.T) {
	params := map[string]map[string]interface{}{
		"query": {
			"timestamp": float64(1777350157272),
		},
	}

	sanitizeParamValues(params)

	got := params["query"]["timestamp"]
	if got != "1777350157272" {
		t.Fatalf("expected decimal timestamp string, got %#v", got)
	}
}
