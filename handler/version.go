package handler

import (
	"net/http"
	"sort"

	"probe-center/model"
	"probe-center/store"

	"github.com/gin-gonic/gin"
)

func ListVersions(c *gin.Context) {
	serviceID := c.Param("serviceId")
	var list []model.Version
	store.DB.Where("service_id = ?", serviceID).Order("created desc").Find(&list)
	c.JSON(http.StatusOK, list)
}

type ApiRecordWithIdentity struct {
	model.ApiRecord
	Alias           string `json:"alias"`
	Description     string `json:"description"`
	SignEnabled     bool   `json:"signEnabled"`
	SignAlgorithmID *uint  `json:"signAlgorithmId"`
	SignScriptID    *uint  `json:"signScriptId"`
	SignParams      string `json:"signParams"`
	SignHeaderName  string `json:"signHeaderName"`
	SignSort        bool   `json:"signSort"`
	SignFieldMode   string `json:"signFieldMode"`
	SignFieldConfig string `json:"signFieldConfig"`
	SignTargetType  string `json:"signTargetType"`
	SignTargetField string `json:"signTargetField"`
}

func GetVersionAPIs(c *gin.Context) {
	versionID := c.Param("versionId")
	var records []model.ApiRecord
	store.DB.Where("version_id = ?", versionID).Find(&records)

	result := make([]ApiRecordWithIdentity, 0, len(records))
	for _, r := range records {
		var identity model.ApiIdentity
		store.DB.First(&identity, r.ApiIdentityID)
		result = append(result, ApiRecordWithIdentity{
			ApiRecord:       r,
			Alias:           identity.Alias,
			Description:     identity.Description,
			SignEnabled:     identity.SignEnabled,
			SignAlgorithmID: identity.SignAlgorithmID,
			SignScriptID:    identity.SignScriptID,
			SignParams:      identity.SignParams,
			SignHeaderName:  identity.SignHeaderName,
			SignSort:        identity.SignSort,
			SignFieldMode:   identity.SignFieldMode,
			SignFieldConfig: identity.SignFieldConfig,
			SignTargetType:  identity.SignTargetType,
			SignTargetField: identity.SignTargetField,
		})
	}

	groupMap := make(map[string][]ApiRecordWithIdentity)
	for _, r := range result {
		ctrl := r.Controller
		if ctrl == "" {
			ctrl = "(无分组)"
		}
		groupMap[ctrl] = append(groupMap[ctrl], r)
	}

	var controllers []string
	for ctrl := range groupMap {
		controllers = append(controllers, ctrl)
	}
	sort.Strings(controllers)

	groups := make([]ApiGroupWithRecords, 0, len(controllers))
	for _, ctrl := range controllers {
		recs := groupMap[ctrl]
		sort.Slice(recs, func(i, j int) bool {
			return recs[i].URL < recs[j].URL
		})
		groups = append(groups, ApiGroupWithRecords{
			Controller: ctrl,
			Count:      len(recs),
			Records:    recs,
		})
	}

	c.JSON(http.StatusOK, groups)
}

type ApiGroupWithRecords struct {
	Controller string                  `json:"controller"`
	Count      int                     `json:"count"`
	Records    []ApiRecordWithIdentity `json:"records"`
}

func GetVersionAPIsFlat(c *gin.Context) {
	versionID := c.Param("versionId")
	var records []model.ApiRecord
	store.DB.Where("version_id = ?", versionID).Find(&records)

	result := make([]ApiRecordWithIdentity, 0, len(records))
	for _, r := range records {
		var identity model.ApiIdentity
		store.DB.First(&identity, r.ApiIdentityID)
		result = append(result, ApiRecordWithIdentity{
			ApiRecord:       r,
			Alias:           identity.Alias,
			Description:     identity.Description,
			SignEnabled:     identity.SignEnabled,
			SignAlgorithmID: identity.SignAlgorithmID,
			SignScriptID:    identity.SignScriptID,
			SignParams:      identity.SignParams,
			SignHeaderName:  identity.SignHeaderName,
			SignSort:        identity.SignSort,
			SignFieldMode:   identity.SignFieldMode,
			SignFieldConfig: identity.SignFieldConfig,
			SignTargetType:  identity.SignTargetType,
			SignTargetField: identity.SignTargetField,
		})
	}

	sort.Slice(result, func(i, j int) bool {
		return result[i].URL < result[j].URL
	})

	c.JSON(http.StatusOK, result)
}

func DeleteVersion(c *gin.Context) {
	versionID := c.Param("versionId")
	store.DB.Where("version_id = ?", versionID).Delete(&model.ApiRecord{})
	store.DB.Delete(&model.Version{}, versionID)
	c.JSON(http.StatusOK, gin.H{"msg": "ok"})
}
