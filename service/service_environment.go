package service

import (
	"strings"

	"probe-center/model"
)

func ResolveServiceBaseURL(svc *model.Service, envName string) string {
	if svc == nil {
		return ""
	}

	target := strings.TrimSpace(envName)
	if target != "" {
		for _, env := range svc.Environments {
			if strings.EqualFold(strings.TrimSpace(env.Name), target) && strings.TrimSpace(env.BaseURL) != "" {
				return strings.TrimSpace(env.BaseURL)
			}
		}
	}

	for _, env := range svc.Environments {
		if strings.TrimSpace(env.BaseURL) != "" {
			return strings.TrimSpace(env.BaseURL)
		}
	}

	if strings.TrimSpace(svc.TestBaseURL) != "" {
		return strings.TrimSpace(svc.TestBaseURL)
	}

	return strings.TrimSpace(svc.BaseURL)
}
