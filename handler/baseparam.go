package handler

import (
	"net/http"

	"probe-center/model"
	"probe-center/store"

	"github.com/gin-gonic/gin"
)

// AddBaseParam 为服务补充基础参数（切面感知不到的，如 token、traceId）
func AddBaseParam(c *gin.Context) {
	var p model.BaseParam
	if err := c.ShouldBindJSON(&p); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	p.ServiceID = parseID(c.Param("serviceId"))
	if err := store.DB.Create(&p).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, p)
}

// ListBaseParams 查看服务的基础参数
func ListBaseParams(c *gin.Context) {
	serviceID := c.Param("serviceId")
	var list []model.BaseParam
	store.DB.Where("service_id = ?", serviceID).Find(&list)
	c.JSON(http.StatusOK, list)
}

// UpdateBaseParam 更新基础参数
func UpdateBaseParam(c *gin.Context) {
	id := c.Param("id")
	var p model.BaseParam
	if err := store.DB.First(&p, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "参数不存在"})
		return
	}
	if err := c.ShouldBindJSON(&p); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	store.DB.Save(&p)
	c.JSON(http.StatusOK, p)
}

// DeleteBaseParam 删除基础参数
func DeleteBaseParam(c *gin.Context) {
	id := c.Param("id")
	store.DB.Delete(&model.BaseParam{}, id)
	c.JSON(http.StatusOK, gin.H{"msg": "ok"})
}

func parseID(s string) uint {
	var id uint
	for _, c := range s {
		if c >= '0' && c <= '9' {
			id = id*10 + uint(c-'0')
		}
	}
	return id
}
