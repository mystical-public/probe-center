package service

import (
	"bufio"
	"database/sql"
	"encoding/json"
	"fmt"
	"net"
	"reflect"
	"strconv"
	"strings"
	"time"

	"probe-center/model"

	_ "github.com/go-sql-driver/mysql"
)

type DBNodeExecuteRequest struct {
	SQL        string                   `json:"sql"`
	Params     []interface{}            `json:"params"`
	Command    string                   `json:"command"`
	Key        string                   `json:"key"`
	Args       []interface{}            `json:"args"`
	Assertions []map[string]interface{} `json:"assertions"`
	TimeoutMs  int                      `json:"timeoutMs"`
}

type DBNodeExecuteResult struct {
	Status       string                   `json:"status"`
	DBType       string                   `json:"dbType"`
	RequestData  string                   `json:"requestData"`
	ResponseData string                   `json:"responseData"`
	StatusCode   int                      `json:"statusCode"`
	Duration     int64                    `json:"duration"`
	ErrorMsg     string                   `json:"errorMsg"`
	Assertions   []map[string]interface{} `json:"assertions"`
}

func ExecuteDBNode(conn model.DBConnection, req DBNodeExecuteRequest) DBNodeExecuteResult {
	started := time.Now()
	result := DBNodeExecuteResult{Status: "success", DBType: strings.ToLower(conn.DBType), StatusCode: 200}
	requestBytes, _ := json.Marshal(req)
	result.RequestData = string(requestBytes)

	var payload map[string]interface{}
	var err error
	switch strings.ToLower(conn.DBType) {
	case "mysql":
		payload, err = executeMySQLNode(conn, req)
	case "redis":
		payload, err = executeRedisNode(conn, req)
	default:
		err = fmt.Errorf("unsupported dbType: %s", conn.DBType)
	}

	result.Duration = time.Since(started).Milliseconds()
	if err != nil {
		result.Status = "failed"
		result.StatusCode = 500
		result.ErrorMsg = err.Error()
		payload = map[string]interface{}{"error": err.Error()}
	}
	responseBytes, _ := json.Marshal(payload)
	result.ResponseData = string(responseBytes)
	result.Assertions = ExecuteDBAssertions(req.Assertions, payload)
	for _, item := range result.Assertions {
		if passed, _ := item["passed"].(bool); !passed {
			result.Status = "failed"
			result.StatusCode = 500
			break
		}
	}
	return result
}

func executeMySQLNode(conn model.DBConnection, req DBNodeExecuteRequest) (map[string]interface{}, error) {
	sqlText := strings.TrimSpace(req.SQL)
	if sqlText == "" {
		return nil, fmt.Errorf("sql is required")
	}
	if conn.Readonly && !isReadonlySQL(sqlText) {
		return nil, fmt.Errorf("readonly connection only allows SELECT/SHOW/DESC/EXPLAIN")
	}
	if err := validateMySQLPlaceholderParams(sqlText, req.Params); err != nil {
		return nil, err
	}
	dsn := fmt.Sprintf("%s:%s@tcp(%s:%d)/%s?charset=utf8mb4&parseTime=True&loc=Local&timeout=%s",
		conn.Username, conn.Password, conn.Host, conn.Port, conn.Database, timeoutDuration(req.TimeoutMs))
	db, err := sql.Open("mysql", dsn)
	if err != nil {
		return nil, err
	}
	defer db.Close()
	if err := db.Ping(); err != nil {
		return nil, err
	}
	if isQuerySQL(sqlText) {
		rows, err := db.Query(sqlText, req.Params...)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		return scanSQLRows(rows)
	}
	res, err := db.Exec(sqlText, req.Params...)
	if err != nil {
		return nil, err
	}
	affected, _ := res.RowsAffected()
	lastID, _ := res.LastInsertId()
	return map[string]interface{}{"affectedRows": affected, "lastInsertId": lastID}, nil
}

func executeRedisNode(conn model.DBConnection, req DBNodeExecuteRequest) (map[string]interface{}, error) {
	command := strings.ToUpper(strings.TrimSpace(req.Command))
	if command == "" {
		return nil, fmt.Errorf("redis command is required")
	}
	addr, err := resolveRedisAddress(conn, req.TimeoutMs)
	if err != nil {
		return nil, err
	}
	timeout := parseTimeout(req.TimeoutMs)
	nc, err := net.DialTimeout("tcp", addr, timeout)
	if err != nil {
		return nil, err
	}
	defer nc.Close()
	_ = nc.SetDeadline(time.Now().Add(timeout))
	reader := bufio.NewReader(nc)
	if err := authorizeRedisConnection(nc, reader, conn.Username, conn.Password); err != nil {
		return nil, err
	}
	if conn.Database != "" && conn.Database != "0" {
		if err := writeRedisCommand(nc, []string{"SELECT", conn.Database}); err != nil {
			return nil, err
		}
		if _, err := readRedisValue(reader); err != nil {
			return nil, err
		}
	}
	keyType := ""
	if strings.TrimSpace(req.Key) != "" {
		keyType, err = detectRedisKeyType(nc, reader, req.Key)
		if err != nil {
			return nil, err
		}
	}
	execCommand, args, autoAdjusted, err := buildRedisExecutionArgs(command, req.Key, req.Args, keyType)
	if err != nil {
		return nil, err
	}
	if conn.Readonly && !isReadonlyRedis(execCommand) {
		return nil, fmt.Errorf("readonly redis connection does not allow %s", execCommand)
	}
	if err := writeRedisCommand(nc, args); err != nil {
		return nil, err
	}
	value, err := readRedisValue(reader)
	if err != nil {
		if redirectAddr := parseRedisMovedTarget(err.Error()); redirectAddr != "" && redirectAddr != addr {
			return executeRedisRedirectCommand(conn, req, args, execCommand, keyType, autoAdjusted, redirectAddr)
		}
		return nil, err
	}
	result := map[string]interface{}{
		"command": execCommand,
		"key":     req.Key,
		"result":  normalizeRedisResultValue(value),
	}
	if keyType != "" {
		result["keyType"] = keyType
	}
	if autoAdjusted {
		result["requestedCommand"] = command
		result["autoAdjusted"] = true
	}
	return result, nil
}

func resolveRedisAddress(conn model.DBConnection, timeoutMs int) (string, error) {
	mode := normalizeStoredRedisMode(conn.Mode)
	switch mode {
	case "standalone":
		return fmt.Sprintf("%s:%d", conn.Host, conn.Port), nil
	case "sentinel":
		addrs := parseRedisAddresses(conn.Addresses)
		if len(addrs) == 0 {
			return "", fmt.Errorf("redis sentinel addresses are required")
		}
		if strings.TrimSpace(conn.MasterName) == "" {
			return "", fmt.Errorf("redis sentinel masterName is required")
		}
		return resolveRedisSentinelMaster(addrs, strings.TrimSpace(conn.MasterName), conn.Username, conn.Password, timeoutMs)
	case "cluster":
		addrs := parseRedisAddresses(conn.Addresses)
		if len(addrs) == 0 {
			return "", fmt.Errorf("redis cluster addresses are required")
		}
		return addrs[0], nil
	case "masterSlave":
		addrs := parseRedisAddresses(conn.Addresses)
		if len(addrs) == 0 {
			return "", fmt.Errorf("redis master/slave addresses are required")
		}
		target := addrs[0]
		if conn.Readonly && len(addrs) > 1 {
			target = addrs[1]
		}
		return target, nil
	default:
		return "", fmt.Errorf("unsupported redis mode: %s", conn.Mode)
	}
}

func normalizeStoredRedisMode(mode string) string {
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

func parseRedisAddresses(raw string) []string {
	fields := strings.FieldsFunc(raw, func(r rune) bool {
		return r == '\n' || r == '\r' || r == ',' || r == ';'
	})
	result := make([]string, 0, len(fields))
	for _, field := range fields {
		item := strings.TrimSpace(field)
		if item != "" {
			result = append(result, item)
		}
	}
	return result
}

func resolveRedisSentinelMaster(addrs []string, masterName string, username string, password string, timeoutMs int) (string, error) {
	for _, addr := range addrs {
		masterAddr, err := queryRedisSentinelMaster(addr, masterName, username, password, timeoutMs)
		if err == nil && strings.TrimSpace(masterAddr) != "" {
			return masterAddr, nil
		}
	}
	return "", fmt.Errorf("failed to resolve redis sentinel master %s", masterName)
}

func queryRedisSentinelMaster(addr string, masterName string, username string, password string, timeoutMs int) (string, error) {
	timeout := parseTimeout(timeoutMs)
	nc, err := net.DialTimeout("tcp", addr, timeout)
	if err != nil {
		return "", err
	}
	defer nc.Close()
	_ = nc.SetDeadline(time.Now().Add(timeout))
	reader := bufio.NewReader(nc)
	if err := authorizeRedisConnection(nc, reader, username, password); err != nil {
		return "", err
	}
	if err := writeRedisCommand(nc, []string{"SENTINEL", "get-master-addr-by-name", masterName}); err != nil {
		return "", err
	}
	value, err := readRedisValue(reader)
	if err != nil {
		return "", err
	}
	items, ok := value.([]interface{})
	if !ok || len(items) < 2 {
		return "", fmt.Errorf("unexpected sentinel response")
	}
	host := strings.TrimSpace(fmt.Sprint(items[0]))
	port := strings.TrimSpace(fmt.Sprint(items[1]))
	if host == "" || port == "" {
		return "", fmt.Errorf("empty sentinel master address")
	}
	return host + ":" + port, nil
}

func authorizeRedisConnection(conn net.Conn, reader *bufio.Reader, username string, password string) error {
	if strings.TrimSpace(password) == "" {
		return nil
	}
	args := []string{"AUTH"}
	if strings.TrimSpace(username) != "" {
		args = append(args, strings.TrimSpace(username))
	}
	args = append(args, password)
	if err := writeRedisCommand(conn, args); err != nil {
		return err
	}
	_, err := readRedisValue(reader)
	return err
}

func detectRedisKeyType(conn net.Conn, reader *bufio.Reader, key string) (string, error) {
	if strings.TrimSpace(key) == "" {
		return "", nil
	}
	if err := writeRedisCommand(conn, []string{"TYPE", key}); err != nil {
		return "", err
	}
	value, err := readRedisValue(reader)
	if err != nil {
		return "", err
	}
	return strings.ToLower(strings.TrimSpace(fmt.Sprint(value))), nil
}

func buildRedisExecutionArgs(command string, key string, rawArgs []interface{}, keyType string) (string, []string, bool, error) {
	normalizedCommand := strings.ToUpper(strings.TrimSpace(command))
	argStrings := make([]string, 0, len(rawArgs))
	for _, arg := range rawArgs {
		argStrings = append(argStrings, fmt.Sprint(arg))
	}
	if normalizedCommand == "AUTO" || normalizedCommand == "READ" || normalizedCommand == "VIEW" {
		args, err := buildRedisAutoReadArgs(key, keyType)
		if err != nil {
			return "", nil, false, err
		}
		return strings.ToUpper(args[0]), args, true, nil
	}
	targetType := redisCommandTargetType(normalizedCommand)
	if key != "" && keyType != "" && keyType != "none" && targetType != "" && targetType != keyType {
		if len(argStrings) == 0 {
			args, err := buildRedisAutoReadArgs(key, keyType)
			if err != nil {
				return "", nil, false, fmt.Errorf("redis key %s has type %s, command %s is not compatible", key, keyType, normalizedCommand)
			}
			return strings.ToUpper(args[0]), args, true, nil
		}
		return "", nil, false, fmt.Errorf("redis key %s has type %s, command %s is not compatible", key, keyType, normalizedCommand)
	}
	args := []string{normalizedCommand}
	if strings.TrimSpace(key) != "" {
		args = append(args, key)
	}
	args = append(args, argStrings...)
	return normalizedCommand, args, false, nil
}

func buildRedisAutoReadArgs(key string, keyType string) ([]string, error) {
	switch strings.ToLower(strings.TrimSpace(keyType)) {
	case "", "none":
		return []string{"GET", key}, nil
	case "string":
		return []string{"GET", key}, nil
	case "hash":
		return []string{"HGETALL", key}, nil
	case "list":
		return []string{"LRANGE", key, "0", "-1"}, nil
	case "set":
		return []string{"SMEMBERS", key}, nil
	case "zset":
		return []string{"ZRANGE", key, "0", "-1", "WITHSCORES"}, nil
	case "stream":
		return []string{"XRANGE", key, "-", "+", "COUNT", "100"}, nil
	default:
		return nil, fmt.Errorf("redis key type %s is not supported for auto read", keyType)
	}
}

func redisCommandTargetType(command string) string {
	switch strings.ToUpper(strings.TrimSpace(command)) {
	case "GET", "GETRANGE", "STRLEN", "APPEND", "INCR", "DECR", "MGET", "SET":
		return "string"
	case "HGET", "HGETALL", "HKEYS", "HVALS", "HLEN", "HEXISTS", "HSET", "HDEL":
		return "hash"
	case "LRANGE", "LLEN", "LINDEX", "LPUSH", "RPUSH", "LPOP", "RPOP":
		return "list"
	case "SMEMBERS", "SISMEMBER", "SCARD", "SADD", "SREM":
		return "set"
	case "ZRANGE", "ZCARD", "ZSCORE", "ZADD", "ZREM":
		return "zset"
	case "XRANGE", "XLEN", "XADD":
		return "stream"
	default:
		return ""
	}
}

func executeRedisRedirectCommand(conn model.DBConnection, req DBNodeExecuteRequest, args []string, execCommand string, keyType string, autoAdjusted bool, addr string) (map[string]interface{}, error) {
	timeout := parseTimeout(req.TimeoutMs)
	nc, err := net.DialTimeout("tcp", addr, timeout)
	if err != nil {
		return nil, err
	}
	defer nc.Close()
	_ = nc.SetDeadline(time.Now().Add(timeout))
	reader := bufio.NewReader(nc)
	if err := authorizeRedisConnection(nc, reader, conn.Username, conn.Password); err != nil {
		return nil, err
	}
	if err := writeRedisCommand(nc, args); err != nil {
		return nil, err
	}
	value, err := readRedisValue(reader)
	if err != nil {
		return nil, err
	}
	result := map[string]interface{}{
		"command": execCommand,
		"key":     req.Key,
		"result":  normalizeRedisResultValue(value),
	}
	if keyType != "" {
		result["keyType"] = keyType
	}
	if autoAdjusted {
		result["requestedCommand"] = strings.ToUpper(strings.TrimSpace(req.Command))
		result["autoAdjusted"] = true
	}
	return result, nil
}

func parseRedisMovedTarget(message string) string {
	text := strings.TrimSpace(message)
	if !strings.HasPrefix(text, "MOVED ") && !strings.HasPrefix(text, "ASK ") {
		return ""
	}
	fields := strings.Fields(text)
	if len(fields) < 3 {
		return ""
	}
	return strings.TrimSpace(fields[len(fields)-1])
}

func normalizeRedisResultValue(value interface{}) interface{} {
	switch v := value.(type) {
	case []interface{}:
		items := make([]interface{}, 0, len(v))
		for _, item := range v {
			items = append(items, normalizeRedisResultValue(item))
		}
		return items
	case []string:
		items := make([]interface{}, 0, len(v))
		for _, item := range v {
			items = append(items, item)
		}
		return items
	case map[string]interface{}:
		result := make(map[string]interface{}, len(v))
		for key, item := range v {
			result[key] = normalizeRedisResultValue(item)
		}
		return result
	default:
		return v
	}
}

func scanSQLRows(rows *sql.Rows) (map[string]interface{}, error) {
	cols, err := rows.Columns()
	if err != nil {
		return nil, err
	}
	items := make([]map[string]interface{}, 0)
	for rows.Next() {
		values := make([]interface{}, len(cols))
		ptrs := make([]interface{}, len(cols))
		for i := range values {
			ptrs[i] = &values[i]
		}
		if err := rows.Scan(ptrs...); err != nil {
			return nil, err
		}
		item := make(map[string]interface{}, len(cols))
		for i, col := range cols {
			item[col] = normalizeSQLValue(values[i])
		}
		items = append(items, item)
	}
	return map[string]interface{}{"rows": items, "rowCount": len(items)}, rows.Err()
}

func normalizeSQLValue(value interface{}) interface{} {
	switch v := value.(type) {
	case []byte:
		return string(v)
	case time.Time:
		return v.Format(time.RFC3339Nano)
	default:
		return v
	}
}

func isReadonlySQL(sqlText string) bool {
	return isQuerySQL(sqlText)
}

func validateMySQLPlaceholderParams(sqlText string, params []interface{}) error {
	placeholderCount := countMySQLPlaceholders(sqlText)
	paramCount := len(params)
	if placeholderCount != paramCount {
		return fmt.Errorf("mysql sql placeholder count mismatch: SQL has %d '?' placeholders, params has %d values. Use '?' in SQL and fill params in the same order", placeholderCount, paramCount)
	}
	return nil
}

func countMySQLPlaceholders(sqlText string) int {
	count := 0
	quote := rune(0)
	for i, r := range sqlText {
		prev := rune(0)
		if i > 0 {
			prev = rune(sqlText[i-1])
		}
		if (r == '\'' || r == '"') && prev != '\\' {
			if quote == r {
				quote = 0
			} else if quote == 0 {
				quote = r
			}
			continue
		}
		if quote == 0 && r == '?' {
			count++
		}
	}
	return count
}

func isQuerySQL(sqlText string) bool {
	fields := strings.Fields(strings.TrimSpace(sqlText))
	if len(fields) == 0 {
		return false
	}
	first := strings.ToUpper(fields[0])
	return first == "SELECT" || first == "SHOW" || first == "DESC" || first == "DESCRIBE" || first == "EXPLAIN"
}

func isReadonlyRedis(command string) bool {
	switch strings.ToUpper(command) {
	case "GET", "MGET", "HGET", "HGETALL", "EXISTS", "TTL", "PTTL", "TYPE", "KEYS", "SCAN", "SMEMBERS", "SISMEMBER", "LRANGE", "ZRANGE":
		return true
	default:
		return false
	}
}

func timeoutDuration(ms int) string {
	return parseTimeout(ms).String()
}

func parseTimeout(ms int) time.Duration {
	if ms <= 0 {
		ms = 5000
	}
	return time.Duration(ms) * time.Millisecond
}

func writeRedisCommand(conn net.Conn, args []string) error {
	var b strings.Builder
	b.WriteString("*")
	b.WriteString(strconv.Itoa(len(args)))
	b.WriteString("\r\n")
	for _, arg := range args {
		b.WriteString("$")
		b.WriteString(strconv.Itoa(len(arg)))
		b.WriteString("\r\n")
		b.WriteString(arg)
		b.WriteString("\r\n")
	}
	_, err := conn.Write([]byte(b.String()))
	return err
}

func readRedisValue(reader *bufio.Reader) (interface{}, error) {
	prefix, err := reader.ReadByte()
	if err != nil {
		return nil, err
	}
	line, err := reader.ReadString('\n')
	if err != nil {
		return nil, err
	}
	line = strings.TrimSuffix(strings.TrimSuffix(line, "\n"), "\r")
	switch prefix {
	case '+':
		return line, nil
	case '-':
		return nil, fmt.Errorf("%s", line)
	case ':':
		return strconv.ParseInt(line, 10, 64)
	case '$':
		size, _ := strconv.Atoi(line)
		if size < 0 {
			return nil, nil
		}
		buf := make([]byte, size+2)
		if _, err := reader.Read(buf); err != nil {
			return nil, err
		}
		return string(buf[:size]), nil
	case '*':
		count, _ := strconv.Atoi(line)
		items := make([]interface{}, 0, count)
		for i := 0; i < count; i++ {
			item, err := readRedisValue(reader)
			if err != nil {
				return nil, err
			}
			items = append(items, item)
		}
		return items, nil
	default:
		return nil, fmt.Errorf("unsupported redis response prefix: %q", prefix)
	}
}

func ExecuteDBAssertions(assertions []map[string]interface{}, data map[string]interface{}) []map[string]interface{} {
	results := make([]map[string]interface{}, 0, len(assertions))
	for _, assertion := range assertions {
		item := map[string]interface{}{"type": assertion["type"], "field": assertion["field"], "expect": assertion["expect"], "passed": false}
		t, _ := assertion["type"].(string)
		field, _ := assertion["field"].(string)
		actual := getDBFieldValue(data, field)
		item["actual"] = actual
		switch t {
		case "fieldExists":
			item["passed"] = actual != nil
		case "fieldEquals":
			item["passed"] = fmt.Sprint(actual) == fmt.Sprint(assertion["expect"])
		case "fieldContains":
			item["passed"] = strings.Contains(fmt.Sprint(actual), fmt.Sprint(assertion["expect"]))
		case "fieldType":
			item["passed"] = dbValueTypeName(actual) == strings.ToLower(fmt.Sprint(assertion["expect"]))
		default:
			item["passed"] = true
		}
		results = append(results, item)
	}
	return results
}

func dbValueTypeName(value interface{}) string {
	switch value.(type) {
	case nil:
		return "null"
	case bool:
		return "boolean"
	case int, int8, int16, int32, int64, uint, uint8, uint16, uint32, uint64, float32, float64:
		return "number"
	case string:
		return "string"
	case []interface{}:
		return "array"
	case map[string]interface{}:
		return "object"
	default:
		return strings.ToLower(reflect.TypeOf(value).Kind().String())
	}
}

func getDBFieldValue(data interface{}, path string) interface{} {
	current := data
	for _, part := range parseDBFieldPath(path) {
		if current == nil {
			return nil
		}
		if idx, ok := part.(int); ok {
			rv := reflect.ValueOf(current)
			if rv.Kind() != reflect.Slice && rv.Kind() != reflect.Array {
				return nil
			}
			if idx < 0 {
				idx = rv.Len() + idx
			}
			if idx < 0 || idx >= rv.Len() {
				return nil
			}
			current = rv.Index(idx).Interface()
			continue
		}
		key := part.(string)
		if m, ok := current.(map[string]interface{}); ok {
			current = m[key]
		} else {
			return nil
		}
	}
	return current
}

func parseDBFieldPath(path string) []interface{} {
	parts := make([]interface{}, 0)
	for _, segment := range strings.Split(strings.TrimPrefix(strings.TrimSpace(path), "$."), ".") {
		for segment != "" {
			i := strings.Index(segment, "[")
			if i < 0 {
				parts = append(parts, segment)
				break
			}
			if i > 0 {
				parts = append(parts, segment[:i])
			}
			j := strings.Index(segment[i:], "]")
			if j < 0 {
				break
			}
			n, _ := strconv.Atoi(segment[i+1 : i+j])
			parts = append(parts, n)
			segment = segment[i+j+1:]
		}
	}
	return parts
}
