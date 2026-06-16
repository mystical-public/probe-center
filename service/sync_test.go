package service

import "testing"

func TestParseProbeSnapshotTextAcceptsRawProbeJSON(t *testing.T) {
	result, snapshot, err := ParseProbeSnapshotText(`{
		"title": "Demo",
		"groups": [
			{
				"name": "UserController",
				"apis": [
					{
						"url": "/users",
						"httpMethod": "post",
						"params": [],
						"returnFields": [],
						"requestBodyFields": []
					}
				]
			}
		]
	}`)
	if err != nil {
		t.Fatalf("ParseProbeSnapshotText returned error: %v", err)
	}
	if result.TotalApiCount != 1 {
		t.Fatalf("TotalApiCount = %d, want 1", result.TotalApiCount)
	}
	if got := result.Groups[0].Apis[0].HttpMethod; got != "POST" {
		t.Fatalf("HttpMethod = %q, want POST", got)
	}
	if got := result.Groups[0].Apis[0].ControllerName; got != "UserController" {
		t.Fatalf("ControllerName = %q, want UserController", got)
	}
	if snapshot == "" {
		t.Fatal("snapshot should not be empty")
	}
}

func TestParseProbeSnapshotTextAcceptsWrappedAndFencedJSON(t *testing.T) {
	text := "```json\n{\"data\":{\"groups\":[{\"name\":\"Demo\",\"apis\":[{\"url\":\"/ping\"}]}]}}\n```"
	result, _, err := ParseProbeSnapshotText(text)
	if err != nil {
		t.Fatalf("ParseProbeSnapshotText returned error: %v", err)
	}
	if got := result.Groups[0].Apis[0].HttpMethod; got != "GET" {
		t.Fatalf("HttpMethod = %q, want GET", got)
	}
}

func TestParseProbeSnapshotTextRejectsMissingApis(t *testing.T) {
	_, _, err := ParseProbeSnapshotText(`{"title":"Demo","groups":[{"name":"Empty","apis":[]}]}`)
	if err == nil {
		t.Fatal("expected error")
	}
}

func TestParseSwaggerSnapshotTextConvertsSwagger2(t *testing.T) {
	result, snapshot, err := ParseAPIDocSnapshotText(`{
		"swagger": "2.0",
		"info": {"title": "User API", "version": "1.0"},
		"host": "api.example.com",
		"basePath": "/aw_user",
		"paths": {
			"/users/{id}": {
				"post": {
					"tags": ["user-controller"],
					"summary": "update user",
					"operationId": "updateUserUsingPOST",
					"consumes": ["application/json"],
					"produces": ["application/json"],
					"parameters": [
						{"name": "id", "in": "path", "required": true, "type": "integer", "format": "int64"},
						{"name": "trace", "in": "header", "required": false, "type": "string"},
						{"name": "req", "in": "body", "required": true, "schema": {"$ref": "#/definitions/UserReq"}}
					],
					"responses": {
						"200": {"description": "OK", "schema": {"$ref": "#/definitions/UserResp"}}
					}
				}
			}
		},
		"definitions": {
			"UserReq": {
				"type": "object",
				"required": ["name"],
				"properties": {
					"name": {"type": "string", "description": "user name"},
					"age": {"type": "integer", "format": "int32"}
				}
			},
			"UserResp": {
				"type": "object",
				"properties": {
					"code": {"type": "integer", "format": "int32"},
					"data": {"$ref": "#/definitions/UserReq"}
				}
			}
		}
	}`, "swagger")
	if err != nil {
		t.Fatalf("ParseAPIDocSnapshotText returned error: %v", err)
	}
	if result.TotalApiCount != 1 {
		t.Fatalf("TotalApiCount = %d, want 1", result.TotalApiCount)
	}
	api := result.Groups[0].Apis[0]
	if api.URL != "/users/{id}" || api.HttpMethod != "POST" {
		t.Fatalf("unexpected api: %#v", api)
	}
	if len(api.Params) != 2 || api.Params[0].ParamType != "path" || api.Params[1].ParamType != "header" {
		t.Fatalf("unexpected params: %#v", api.Params)
	}
	if len(api.RequestBodyFields) != 1 || len(api.RequestBodyFields[0].Children) != 2 {
		t.Fatalf("unexpected request body fields: %#v", api.RequestBodyFields)
	}
	if len(api.ReturnFields) != 1 || len(api.ReturnFields[0].Children) != 2 {
		t.Fatalf("unexpected return fields: %#v", api.ReturnFields)
	}
	if snapshot == "" {
		t.Fatal("snapshot should not be empty")
	}
}
