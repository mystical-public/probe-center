package service

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"

	"probe-center/model"
)

const (
	ScriptTypeSign     = "sign"
	ScriptTypeVariable = "variable"
)

type calculationScriptSource struct {
	Imports      string
	Declarations string
	Body         string
	Type         string
}

// CompileCalculationScript compiles a user Go snippet into a standalone executable.
// The old public API still calls these records "sign algorithms", but this engine is
// intentionally generic so it can run signing, string processing, timestamps, and
// other parameter calculation scripts.
func CompileCalculationScript(script *model.SignAlgorithm) (*CompileResult, error) {
	if strings.TrimSpace(script.GoCode) == "" {
		return nil, fmt.Errorf("Go代码为空")
	}

	dir := filepath.Join("data", "script-runners", fmt.Sprintf("script_%d", script.ID))
	if err := os.MkdirAll(dir, 0755); err != nil {
		return nil, fmt.Errorf("创建脚本目录失败: %w", err)
	}
	absDir, err := filepath.Abs(dir)
	if err != nil {
		return nil, fmt.Errorf("解析脚本目录失败: %w", err)
	}

	goFile := filepath.Join(absDir, "script.go")
	binaryFile := filepath.Join(absDir, "script_runner")
	if runtime.GOOS == "windows" {
		binaryFile += ".exe"
	}

	src, err := generateCalculationScriptSource(script)
	if err != nil {
		return nil, err
	}
	if err := os.WriteFile(goFile, []byte(src), 0644); err != nil {
		return nil, fmt.Errorf("写入脚本源码失败: %w", err)
	}

	cmd := exec.Command("go", "build", "-o", filepath.Base(binaryFile), filepath.Base(goFile))
	cmd.Dir = absDir
	output, err := cmd.CombinedOutput()
	if err != nil {
		var pathErr *exec.Error
		if errors.As(err, &pathErr) && pathErr.Err == exec.ErrNotFound {
			return &CompileResult{Output: string(output)}, fmt.Errorf("编译失败: 运行环境未找到 go 命令，请安装 Go 编译器或把 go 加入服务进程 PATH")
		}
		return &CompileResult{Output: string(output)}, fmt.Errorf("编译失败: %s\n%s", err.Error(), formatScriptCompileOutput(string(output)))
	}

	return &CompileResult{PluginPath: binaryFile, Output: string(output)}, nil
}

func generateCalculationScriptSource(script *model.SignAlgorithm) (string, error) {
	prepared, err := prepareCalculationScriptSource(script.GoCode, script.ScriptType)
	if err != nil {
		return "", err
	}

	return `package main

import (
` + buildCalculationScriptImports(prepared.Imports) + `
)

` + prepared.Declarations + `

func main() {
	inputBytes, _ := io.ReadAll(os.Stdin)
	var context map[string]interface{}
	_ = json.Unmarshal(inputBytes, &context)
	if context == nil {
		context = map[string]interface{}{}
	}
	input := context
	params := normalizeParams(context["params"])
	if len(params) == 0 {
		params = normalizeParams(context["paramValues"])
	}
	secret := toString(context["secret"])
	debug := func(format string, args ...interface{}) {
		fmt.Fprintf(os.Stderr, format+"\n", args...)
	}
	_ = input
	_ = params
	_ = secret
	_ = debug
	var result interface{}
` + indentScriptBody(prepared.Body) + `
	writeScriptResult("` + prepared.Type + `", result)
}

func normalizeParams(value interface{}) map[string]string {
	result := map[string]string{}
	switch typed := value.(type) {
	case map[string]string:
		for key, item := range typed {
			result[key] = item
		}
	case map[string]interface{}:
		for key, item := range typed {
			result[key] = toString(item)
		}
	}
	return result
}

func writeScriptResult(scriptType string, value interface{}) {
	if scriptType == "` + ScriptTypeVariable + `" {
		output, err := json.Marshal(value)
		if err != nil {
			fmt.Print(toString(value))
			return
		}
		fmt.Print(string(output))
		return
	}
	fmt.Print(toString(value))
}

func toString(value interface{}) string {
	switch typed := value.(type) {
	case nil:
		return ""
	case string:
		return typed
	case []byte:
		return string(typed)
	case fmt.Stringer:
		return typed.String()
	case json.Number:
		return typed.String()
	case int:
		return strconv.Itoa(typed)
	case int64:
		return strconv.FormatInt(typed, 10)
	case float64:
		return strconv.FormatFloat(typed, 'f', -1, 64)
	case bool:
		return strconv.FormatBool(typed)
	}
	output, err := json.Marshal(value)
	if err == nil && string(output) != "null" {
		return string(output)
	}
	return fmt.Sprintf("%v", value)
}

func substr(value string, start int, length int) string {
	runes := []rune(value)
	if start < 0 {
		start = len(runes) + start
	}
	if start < 0 {
		start = 0
	}
	if start > len(runes) {
		return ""
	}
	end := len(runes)
	if length >= 0 && start+length < end {
		end = start + length
	}
	return string(runes[start:end])
}

func sortedKeys(params map[string]string) []string {
	keys := make([]string, 0, len(params))
	for key := range params {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

func sortedParamString(params map[string]string, itemSep string, kvSep string) string {
	if itemSep == "" {
		itemSep = "&"
	}
	if kvSep == "" {
		kvSep = "="
	}
	parts := make([]string, 0, len(params))
	for _, key := range sortedKeys(params) {
		parts = append(parts, key+kvSep+params[key])
	}
	return strings.Join(parts, itemSep)
}

func md5Hex(value string) string {
	sum := md5.Sum([]byte(value))
	return hex.EncodeToString(sum[:])
}

func sha1Hex(value string) string {
	sum := sha1.Sum([]byte(value))
	return hex.EncodeToString(sum[:])
}

func sha256Hex(value string) string {
	sum := sha256.Sum256([]byte(value))
	return hex.EncodeToString(sum[:])
}

func hmacHex(value string, secret string, newHash func() hash.Hash) string {
	mac := hmac.New(newHash, []byte(secret))
	mac.Write([]byte(value))
	return hex.EncodeToString(mac.Sum(nil))
}

func hmacMD5Hex(value string, secret string) string {
	return hmacHex(value, secret, md5.New)
}

func hmacSHA1Hex(value string, secret string) string {
	return hmacHex(value, secret, sha1.New)
}

func hmacSHA256Hex(value string, secret string) string {
	return hmacHex(value, secret, sha256.New)
}

func base64Encode(value string) string {
	return base64.StdEncoding.EncodeToString([]byte(value))
}

func urlEncode(value string) string {
	return url.QueryEscape(value)
}

func nowSeconds() int64 {
	return time.Now().Unix()
}

func nowMilliseconds() int64 {
	return time.Now().UnixMilli()
}
`, nil
}

func prepareCalculationScriptSource(code string, scriptType string) (calculationScriptSource, error) {
	normalizedType := normalizeCalculationScriptType(scriptType)
	if normalizedType == "" {
		return calculationScriptSource{}, fmt.Errorf("unknown script type: %s", scriptType)
	}

	code = normalizeScriptCode(code)
	userImports, body := splitCalculationScriptImports(code)
	declarations, body := extractTopLevelFuncDeclarations(body)

	return calculationScriptSource{
		Imports:      userImports,
		Declarations: strings.TrimSpace(declarations),
		Body:         strings.TrimSpace(body),
		Type:         normalizedType,
	}, nil
}

func normalizeCalculationScriptType(scriptType string) string {
	switch strings.TrimSpace(scriptType) {
	case "", ScriptTypeSign:
		return ScriptTypeSign
	case ScriptTypeVariable:
		return ScriptTypeVariable
	default:
		return ""
	}
}

func normalizeScriptCode(code string) string {
	code = strings.ReplaceAll(code, "\r\n", "\n")
	code = strings.ReplaceAll(code, "\r", "\n")
	code = strings.TrimSpace(code)
	if strings.HasPrefix(code, "package ") {
		if idx := strings.Index(code, "\n"); idx >= 0 {
			code = strings.TrimSpace(code[idx+1:])
		} else {
			return ""
		}
	}
	return code
}

func splitCalculationScriptImports(code string) (string, string) {
	var imports []string
	rest := strings.TrimSpace(stripLeadingScriptComments(code))
	for strings.HasPrefix(rest, "import ") {
		if strings.HasPrefix(rest, "import (") {
			end := strings.Index(rest, "\n)")
			if end < 0 {
				break
			}
			imports = append(imports, strings.TrimSpace(rest[len("import ("):end]))
			rest = strings.TrimSpace(rest[end+len("\n)"):])
			continue
		}
		newline := strings.Index(rest, "\n")
		if newline < 0 {
			imports = append(imports, strings.TrimSpace(strings.TrimPrefix(rest, "import ")))
			return strings.Join(imports, "\n"), ""
		}
		imports = append(imports, strings.TrimSpace(strings.TrimPrefix(rest[:newline], "import ")))
		rest = strings.TrimSpace(rest[newline+1:])
	}
	return strings.Join(imports, "\n"), rest
}

func extractTopLevelFuncDeclarations(code string) (string, string) {
	var declarations []string
	var body bytes.Buffer

	for len(code) > 0 {
		index := nextTopLevelFuncIndex(code)
		if index < 0 {
			body.WriteString(code)
			break
		}
		body.WriteString(code[:index])
		end := endOfFuncDeclaration(code[index:])
		if end < 0 {
			body.WriteString(code[index:])
			break
		}
		declarations = append(declarations, strings.TrimSpace(code[index:index+end]))
		code = code[index+end:]
	}

	return strings.Join(declarations, "\n\n"), body.String()
}

func nextTopLevelFuncIndex(code string) int {
	lines := strings.SplitAfter(code, "\n")
	offset := 0
	for _, line := range lines {
		trimmed := strings.TrimLeft(line, " \t")
		if strings.HasPrefix(trimmed, "func ") {
			return offset + len(line) - len(trimmed)
		}
		offset += len(line)
	}
	return -1
}

func endOfFuncDeclaration(code string) int {
	brace := strings.Index(code, "{")
	if brace < 0 {
		return -1
	}
	depth := 0
	inString := rune(0)
	escaped := false
	for index, ch := range code[brace:] {
		absolute := brace + index
		if inString != 0 {
			if escaped {
				escaped = false
				continue
			}
			if ch == '\\' {
				escaped = true
				continue
			}
			if ch == inString {
				inString = 0
			}
			continue
		}
		if ch == '"' || ch == '\'' || ch == '`' {
			inString = ch
			continue
		}
		switch ch {
		case '{':
			depth++
		case '}':
			depth--
			if depth == 0 {
				return absolute + 1
			}
		}
	}
	return -1
}

func buildCalculationScriptImports(userImports string) string {
	defaultImports := []string{
		`"crypto/hmac"`,
		`"crypto/md5"`,
		`"crypto/sha1"`,
		`"crypto/sha256"`,
		`"encoding/base64"`,
		`"encoding/hex"`,
		`"encoding/json"`,
		`"fmt"`,
		`"hash"`,
		`"io"`,
		`"net/url"`,
		`"os"`,
		`"sort"`,
		`"strconv"`,
		`"strings"`,
		`"time"`,
	}
	return buildPluginImports(defaultImports, userImports)
}

func indentScriptBody(body string) string {
	if strings.TrimSpace(body) == "" {
		return "\t_ = result"
	}
	lines := strings.Split(body, "\n")
	for i, line := range lines {
		lines[i] = "\t" + line
	}
	return strings.Join(lines, "\n")
}

func formatScriptCompileOutput(output string) string {
	output = strings.TrimSpace(output)
	if output == "" {
		return "Go 编译器没有返回详细错误。"
	}
	return output + "\n提示: 脚本会被包装进 main 函数中执行；可在顶部写 import，也可以声明 helper func。运行结果请赋值给 result。"
}
