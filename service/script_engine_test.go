package service

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"probe-center/model"
)

func TestCalculationScriptVariableTimestampCompilesAndRuns(t *testing.T) {
	output := buildAndRunCalculationScript(t, model.SignAlgorithm{
		ScriptType: ScriptTypeVariable,
		GoCode: `import "time"

now := time.Now().Unix()
result = map[string]interface{}{
	"timestamp": now,
}`,
	}, `{}`)

	var result map[string]interface{}
	if err := json.Unmarshal([]byte(output), &result); err != nil {
		t.Fatalf("expected JSON object output, got %q: %v", output, err)
	}
	if _, ok := result["timestamp"]; !ok {
		t.Fatalf("expected timestamp in result, got %#v", result)
	}
}

func TestCalculationScriptSignAllowsStructuredIntermediateResult(t *testing.T) {
	output := buildAndRunCalculationScript(t, model.SignAlgorithm{
		ScriptType: ScriptTypeSign,
		GoCode: `origin := sortedParamString(params, "&", "=")
result = map[string]interface{}{
	"signature": sha256Hex(md5Hex(origin)),
}`,
	}, `{"params":{"b":"2","a":"1"}}`)

	if !strings.Contains(output, `"signature"`) {
		t.Fatalf("expected structured sign output to be stringified, got %q", output)
	}
}

func TestCalculationScriptSupportsHelperFunctionsAndStringProcessing(t *testing.T) {
	output := buildAndRunCalculationScript(t, model.SignAlgorithm{
		ScriptType: ScriptTypeSign,
		GoCode: `import "strings"

func normalize(value string) string {
	return substr(strings.ToUpper(strings.TrimSpace(value)), 0, 4)
}

result = normalize(params["name"])`,
	}, `{"params":{"name":"  abcdef  "}}`)

	if output != "ABCD" {
		t.Fatalf("expected processed string output, got %q", output)
	}
}

func buildAndRunCalculationScript(t *testing.T, script model.SignAlgorithm, input string) string {
	t.Helper()

	source, err := generateCalculationScriptSource(&script)
	if err != nil {
		t.Fatalf("generateCalculationScriptSource failed: %v", err)
	}

	dir := t.TempDir()
	sourcePath := filepath.Join(dir, "script.go")
	if err := os.WriteFile(sourcePath, []byte(source), 0644); err != nil {
		t.Fatalf("write generated source failed: %v", err)
	}

	binaryPath := filepath.Join(dir, "script_runner")
	if runtime.GOOS == "windows" {
		binaryPath += ".exe"
	}
	build := exec.Command("go", "build", "-o", binaryPath, sourcePath)
	build.Dir = dir
	if output, err := build.CombinedOutput(); err != nil {
		t.Fatalf("generated script failed to build: %v\n%s\nsource:\n%s", err, string(output), source)
	}

	run := exec.Command(binaryPath)
	run.Stdin = strings.NewReader(input)
	output, err := run.CombinedOutput()
	if err != nil {
		t.Fatalf("generated script failed to run: %v\n%s", err, string(output))
	}
	return strings.TrimSpace(string(output))
}
