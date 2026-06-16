package model

// 以下结构体对应 probe-api 返回的 JSON 结构

type ProbeResult struct {
	Title         string       `json:"title"`
	Description   string       `json:"description"`
	Version       string       `json:"version"`
	BaseURL       string       `json:"baseUrl"`
	Groups        []ProbeGroup `json:"groups"`
	TotalApiCount int          `json:"totalApiCount"`
}

type ProbeGroup struct {
	Name            string     `json:"name"`
	Description     string     `json:"description"`
	ControllerClass string     `json:"controllerClass"`
	Apis            []ProbeApi `json:"apis"`
}

type ProbeApi struct {
	URL               string       `json:"url"`
	HttpMethod        string       `json:"httpMethod"`
	Name              string       `json:"name"`
	Description       string       `json:"description"`
	Deprecated        bool         `json:"deprecated"`
	ControllerName    string       `json:"controllerName"`
	MethodName        string       `json:"methodName"`
	Produces          string       `json:"produces"`
	Consumes          string       `json:"consumes"`
	Params            []ProbeParam `json:"params"`
	ReturnType        string       `json:"returnType"`
	ReturnFields      []ProbeField `json:"returnFields"`
	RequestBodyFields []ProbeField `json:"requestBodyFields"`
}

type ProbeParam struct {
	Name      string `json:"name"`
	Type      string `json:"type"`
	Desc      string `json:"description"`
	Required  bool   `json:"required"`
	Example   string `json:"example"`
	ParamType string `json:"paramType"`
}

type ProbeField struct {
	Name     string       `json:"name"`
	Type     string       `json:"type"`
	Desc     string       `json:"description"`
	Required bool         `json:"required"`
	Children []ProbeField `json:"children"`
}
