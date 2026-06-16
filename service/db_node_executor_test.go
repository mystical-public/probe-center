package service

import "testing"

func TestBuildRedisExecutionArgsAutoAdjustsGetForHash(t *testing.T) {
	command, args, autoAdjusted, err := buildRedisExecutionArgs("GET", "user:1", nil, "hash")
	if err != nil {
		t.Fatalf("buildRedisExecutionArgs error: %v", err)
	}
	if command != "HGETALL" {
		t.Fatalf("command = %q, want HGETALL", command)
	}
	if !autoAdjusted {
		t.Fatal("expected autoAdjusted to be true")
	}
	if len(args) != 2 || args[0] != "HGETALL" || args[1] != "user:1" {
		t.Fatalf("unexpected args: %#v", args)
	}
}

func TestBuildRedisExecutionArgsAutoAdjustsGetForList(t *testing.T) {
	command, args, autoAdjusted, err := buildRedisExecutionArgs("GET", "queue:1", nil, "list")
	if err != nil {
		t.Fatalf("buildRedisExecutionArgs error: %v", err)
	}
	if command != "LRANGE" {
		t.Fatalf("command = %q, want LRANGE", command)
	}
	if !autoAdjusted {
		t.Fatal("expected autoAdjusted to be true")
	}
	if len(args) != 4 || args[0] != "LRANGE" || args[2] != "0" || args[3] != "-1" {
		t.Fatalf("unexpected args: %#v", args)
	}
}

func TestBuildRedisExecutionArgsRejectsTypedMismatchWithExtraArgs(t *testing.T) {
	_, _, _, err := buildRedisExecutionArgs("HGET", "user:1", []interface{}{"name"}, "string")
	if err == nil {
		t.Fatal("expected type mismatch with extra args to fail")
	}
}

func TestBuildRedisExecutionArgsRejectsWriteMismatch(t *testing.T) {
	_, _, _, err := buildRedisExecutionArgs("SADD", "user:1", []interface{}{"a"}, "hash")
	if err == nil {
		t.Fatal("expected typed write mismatch to fail")
	}
}

func TestBuildRedisExecutionArgsSupportsAutoAlias(t *testing.T) {
	command, args, autoAdjusted, err := buildRedisExecutionArgs("AUTO", "z:1", nil, "zset")
	if err != nil {
		t.Fatalf("buildRedisExecutionArgs error: %v", err)
	}
	if command != "ZRANGE" {
		t.Fatalf("command = %q, want ZRANGE", command)
	}
	if !autoAdjusted {
		t.Fatal("expected autoAdjusted to be true")
	}
	if len(args) != 5 || args[4] != "WITHSCORES" {
		t.Fatalf("unexpected args: %#v", args)
	}
}
