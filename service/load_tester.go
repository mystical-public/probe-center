package service

import (
	"fmt"
	"log"
	"probe-center/model"
	"probe-center/observability"
	"sort"
	"sync"
	"sync/atomic"
	"time"

	"gorm.io/gorm"
)

const maxDurationSamples = 10000

// LoadTester 压测执行器
type LoadTester struct {
	db       *gorm.DB
	executor *TestExecutor
}

func NewLoadTester(db *gorm.DB) *LoadTester {
	return &LoadTester{
		db:       db,
		executor: NewTestExecutor(),
	}
}

// ExecuteLoadTest 执行压测
func (l *LoadTester) ExecuteLoadTest(loadTestID uint) error {
	var loadTest model.LoadTest
	if err := l.db.First(&loadTest, loadTestID).Error; err != nil {
		observability.NotifyError("load_test_load_failed", err, map[string]interface{}{
			"loadTestId": loadTestID,
		})
		return err
	}

	now := time.Now()
	loadTest.Status = "running"
	loadTest.Started = &now
	if err := l.db.Save(&loadTest).Error; err != nil {
		observability.NotifyError("load_test_mark_running_failed", err, map[string]interface{}{
			"loadTestId": loadTestID,
		})
		return err
	}

	log.Printf("[LoadTester] 开始压测: %s (并发: %d, 持续: %ds)", loadTest.Name, loadTest.Concurrency, loadTest.Duration)

	var testCase model.TestCase
	if err := l.db.First(&testCase, loadTest.TestCaseID).Error; err != nil {
		l.updateLoadTestStatus(&loadTest, "failed", "测试用例不存在")
		return err
	}

	var apiRecord model.ApiRecord
	var service model.Service
	if err := l.db.First(&apiRecord, testCase.ApiID).Error; err != nil {
		l.updateLoadTestStatus(&loadTest, "failed", "api_not_found")
		observability.NotifyError("load_test_api_load_failed", err, map[string]interface{}{
			"loadTestId": loadTestID,
			"apiId":      testCase.ApiID,
		})
		return fmt.Errorf("load api record failed: %w", err)
	}
	if err := l.db.First(&service, testCase.ServiceID).Error; err != nil {
		l.updateLoadTestStatus(&loadTest, "failed", "service_not_found")
		observability.NotifyError("load_test_service_load_failed", err, map[string]interface{}{
			"loadTestId": loadTestID,
			"serviceId":  testCase.ServiceID,
		})
		return fmt.Errorf("load service failed: %w", err)
	}

	var (
		totalReqs   int64
		successReqs int64
		failedReqs  int64
		durations   = make([]int64, 0, maxDurationSamples)
		mu          sync.Mutex
		sampleIdx   int64
	)

	var wg sync.WaitGroup
	stopChan := make(chan struct{})

	if loadTest.Duration > 0 {
		go func() {
			time.Sleep(time.Duration(loadTest.Duration) * time.Second)
			close(stopChan)
		}()
	}

	for i := 0; i < loadTest.Concurrency; i++ {
		wg.Add(1)
		go func(workerID int) {
			defer wg.Done()

			for {
				select {
				case <-stopChan:
					return
				default:
					if loadTest.TotalReqs > 0 && atomic.LoadInt64(&totalReqs) >= int64(loadTest.TotalReqs) {
						return
					}

					execution, _, err := l.executor.ExecuteTestCase(&testCase, &apiRecord, &service, "", nil, nil)

					atomic.AddInt64(&totalReqs, 1)
					dur := execution.Duration

					mu.Lock()
					if len(durations) < maxDurationSamples {
						durations = append(durations, dur)
					} else {
						idx := int(atomic.AddInt64(&sampleIdx, 1) % maxDurationSamples)
						durations[idx] = dur
					}
					mu.Unlock()

					if err != nil || execution.Status != "success" {
						atomic.AddInt64(&failedReqs, 1)
					} else {
						atomic.AddInt64(&successReqs, 1)
					}
				}
			}
		}(i)
	}

	wg.Wait()

	result := l.calculateStats(durations, totalReqs, successReqs, failedReqs, loadTest.Duration)
	result.LoadTestID = loadTest.ID

	if err := l.db.Create(&result).Error; err != nil {
		observability.NotifyError("load_test_result_save_failed", err, map[string]interface{}{
			"loadTestId": loadTest.ID,
		})
		return err
	}
	l.updateLoadTestStatus(&loadTest, "completed", "")

	log.Printf("[LoadTester] 压测完成: 总请求 %d, 成功 %d, 失败 %d, 平均耗时 %.2fms, QPS %.2f | 采样数: %d",
		result.TotalRequests, result.SuccessRequests, result.FailedRequests, result.AvgDuration, result.QPS, len(durations))

	return nil
}

// calculateStats 计算统计数据
func (l *LoadTester) calculateStats(durations []int64, total, success, failed int64, durationSec int) *model.LoadTestResult {
	result := &model.LoadTestResult{
		TotalRequests:   int(total),
		SuccessRequests: int(success),
		FailedRequests:  int(failed),
	}

	if len(durations) == 0 {
		return result
	}

	sort.Slice(durations, func(i, j int) bool {
		return durations[i] < durations[j]
	})

	result.MinDuration = durations[0]
	result.MaxDuration = durations[len(durations)-1]

	var sum int64
	for _, d := range durations {
		sum += d
	}
	result.AvgDuration = float64(sum) / float64(len(durations))

	result.P50Duration = durations[len(durations)*50/100]
	result.P90Duration = durations[len(durations)*90/100]
	result.P95Duration = durations[len(durations)*95/100]
	result.P99Duration = durations[len(durations)*99/100]

	if durationSec > 0 {
		result.QPS = float64(total) / float64(durationSec)
	}

	if total > 0 {
		result.ErrorRate = float64(failed) / float64(total) * 100
	}

	return result
}

// updateLoadTestStatus 更新压测状态
func (l *LoadTester) updateLoadTestStatus(loadTest *model.LoadTest, status, errorMsg string) {
	loadTest.Status = status
	if status == "completed" || status == "failed" {
		now := time.Now()
		loadTest.Finished = &now
	}
	if err := l.db.Save(loadTest).Error; err != nil {
		log.Printf("[LoadTester] update status failed | loadTestId=%d status=%s err=%v", loadTest.ID, status, err)
		observability.NotifyError("load_test_status_save_failed", err, map[string]interface{}{
			"loadTestId": loadTest.ID,
			"status":     status,
			"errorMsg":   errorMsg,
		})
	}
}
