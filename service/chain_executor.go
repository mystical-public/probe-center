package service

import (
	"encoding/json"
	"fmt"
	"gorm.io/gorm"
	"log"
	"probe-center/model"
	"strings"
)

// ChainExecutor 测试链执行器
type ChainExecutor struct {
	db       *gorm.DB
	executor *TestExecutor
}

func NewChainExecutor(db *gorm.DB) *ChainExecutor {
	return &ChainExecutor{
		db:       db,
		executor: NewTestExecutor(),
	}
}

// ExecuteChain 执行测试链
func (c *ChainExecutor) ExecuteChain(chainID uint) error {
	// 获取测试链
	var chain model.TestChain
	if err := c.db.First(&chain, chainID).Error; err != nil {
		return fmt.Errorf("测试链不存在: %w", err)
	}

	// 获取所有步骤（按顺序）
	var steps []model.TestChainStep
	if err := c.db.Where("chain_id = ?", chainID).Order("step_order").Find(&steps).Error; err != nil {
		return fmt.Errorf("获取测试步骤失败: %w", err)
	}

	if len(steps) == 0 {
		return fmt.Errorf("测试链没有步骤")
	}

	log.Printf("[ChainExecutor] 开始执行测试链: %s (ID: %d), 共 %d 个步骤", chain.Name, chain.ID, len(steps))

	// 变量存储（用于步骤间传递数据）
	variables := make(map[string]interface{})

	// 逐步执行
	for i, step := range steps {
		log.Printf("[ChainExecutor] 执行步骤 %d/%d (TestCase ID: %d)", i+1, len(steps), step.TestCaseID)

		// 获取测试用例
		var testCase model.TestCase
		if err := c.db.First(&testCase, step.TestCaseID).Error; err != nil {
			log.Printf("[ChainExecutor] 步骤 %d 失败: 测试用例不存在", i+1)
			return fmt.Errorf("步骤 %d: 测试用例不存在", i+1)
		}

		// 获取 API 信息
		var api model.ApiRecord
		if err := c.db.First(&api, testCase.ApiID).Error; err != nil {
			log.Printf("[ChainExecutor] 步骤 %d 失败: API 不存在", i+1)
			return fmt.Errorf("步骤 %d: API 不存在", i+1)
		}

		// 获取服务信息
		var service model.Service
		if err := c.db.First(&service, testCase.ServiceID).Error; err != nil {
			log.Printf("[ChainExecutor] 步骤 %d 失败: 服务不存在", i+1)
			return fmt.Errorf("步骤 %d: 服务不存在", i+1)
		}

		// 应用变量映射（将链变量映射到测试用例参数）
		if step.VarMapping != "" {
			c.applyVarMapping(&testCase, step.VarMapping, variables)
		}

		// 执行测试用例
		execution, respData, err := c.executor.ExecuteTestCase(&testCase, &api, &service, "", variables, nil)
		execution.TestChainID = chainID

		// 保存执行记录
		c.db.Create(execution)

		if err != nil || execution.Status != "success" {
			log.Printf("[ChainExecutor] 步骤 %d 失败: %s", i+1, execution.ErrorMsg)
			return fmt.Errorf("步骤 %d 失败: %s", i+1, execution.ErrorMsg)
		}

		log.Printf("[ChainExecutor] 步骤 %d 成功，耗时 %dms", i+1, execution.Duration)

		// 提取变量（用于后续步骤）
		if step.VarExtract != "" {
			extractedVars := c.extractVariables(respData, step.VarExtract)
			for k, v := range extractedVars {
				variables[k] = v
				log.Printf("[ChainExecutor] 提取变量: %s = %v", k, v)
			}
		}
	}

	log.Printf("[ChainExecutor] 测试链执行完成: %s", chain.Name)
	return nil
}

// applyVarMapping 应用变量映射
func (c *ChainExecutor) applyVarMapping(testCase *model.TestCase, mappingJSON string, variables map[string]interface{}) {
	var mapping map[string]string
	if err := json.Unmarshal([]byte(mappingJSON), &mapping); err != nil {
		return
	}

	// 解析当前参数值
	var paramValues map[string]map[string]interface{}
	if err := json.Unmarshal([]byte(testCase.ParamValues), &paramValues); err != nil {
		return
	}

	// 应用映射
	for targetKey, varName := range mapping {
		if varValue, ok := variables[varName]; ok {
			parts := strings.Split(targetKey, ".")
			if len(parts) >= 2 {
				paramType := parts[0] // header, query, body, path
				paramName := strings.Join(parts[1:], ".")

				if paramValues[paramType] == nil {
					paramValues[paramType] = make(map[string]interface{})
				}
				paramValues[paramType][paramName] = varValue
			}
		}
	}

	// 保存回 testCase
	paramJSON, _ := json.Marshal(paramValues)
	testCase.ParamValues = string(paramJSON)
}

// extractVariables 从响应中提取变量
func (c *ChainExecutor) extractVariables(respData map[string]interface{}, extractJSON string) map[string]interface{} {
	var extractRules map[string]string
	if err := json.Unmarshal([]byte(extractJSON), &extractRules); err != nil {
		return nil
	}

	variables := make(map[string]interface{})

	for varName, jsonPath := range extractRules {
		value := c.executor.getFieldValue(respData, jsonPath)
		if value != nil {
			variables[varName] = value
		}
	}

	return variables
}
