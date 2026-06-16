package store

import (
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
)

func mysqlOpen(dsn string) gorm.Dialector {
	return mysql.Open(dsn)
}
