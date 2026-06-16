package service

import (
	"encoding/json"
	"testing"
)

func TestNormalizeScriptParamPrimitiveFormatsIntegerNumbersWithoutScientificNotation(t *testing.T) {
	got := normalizeScriptParamPrimitive(float64(1777350157272))
	if got != "1777350157272" {
		t.Fatalf("expected decimal timestamp string, got %#v", got)
	}
}

func TestNormalizeScriptParamPrimitiveKeepsJSONNumberText(t *testing.T) {
	got := normalizeScriptParamPrimitive(json.Number("1777350157272"))
	if got != "1777350157272" {
		t.Fatalf("expected json.Number text, got %#v", got)
	}
}
