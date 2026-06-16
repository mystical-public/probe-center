package service

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"sort"
	"strings"
	"unicode"
)

// Compatibility signing helpers kept for legacy integrations.
type SignConfig struct {
	H5Key     string
	AdminKey  string
	PayKey    string
	AppKey    string
	ServerKey string
}

type SignType string

const (
	SignTypeNull          SignType = ""
	SignTypeAPP           SignType = "app"
	SignTypeADMIN         SignType = "admin"
	SignTypeSERVER        SignType = "server"
	SignTypePAY           SignType = "pay"
	SignTypeH5            SignType = "h5"
	SignTypeServerOrAdmin SignType = "ServerOrAdmin"
)

type AccessConfig struct {
	AllSign           bool
	SignParam         []string
	SafeSignParam     []string
	OptionalSignParam []string
	SignType          SignType
}

var SIGN_IDX = [][2]int{{2, 4}, {8, 7}, {10, 3}, {25, 2}}

func ConcatParamsSingleValue(params map[string]string) string {
	if len(params) == 0 {
		return ""
	}
	keys := make([]string, 0, len(params))
	for k := range params {
		keys = append(keys, k)
	}
	sort.Strings(keys)

	var sb strings.Builder
	lastIdx := len(keys) - 1
	for i, k := range keys {
		v := params[k]
		sb.WriteString(k)
		sb.WriteString("=")
		sb.WriteString(v)
		if i < lastIdx {
			sb.WriteString("&")
		}
	}
	return sb.String()
}

func encKey(appkey string, appkeyidx [][2]int) string {
	var sb strings.Builder
	for _, v := range appkeyidx {
		start := v[0]
		end := v[0] + v[1]
		if end <= len(appkey) {
			sb.WriteString(appkey[start:end])
		}
	}
	return sb.String()
}

func CalSignH5(key, srcStr string) string {
	raw := key + srcStr
	h := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(h[:])
}

func CalSignSdk(appkey string, appkeyidx [][2]int, srcStr string) string {
	if len(appkey) < 32 {
		panic("sign key length less than 32")
	}
	ek := encKey(appkey, appkeyidx)
	raw := ek + srcStr
	h := sha256.Sum256([]byte(raw))
	return base64.StdEncoding.EncodeToString(h[:])
}

func CalSignApp(srcStr string) string {
	return ""
}

func IsLowerCase(s string) bool {
	for _, r := range s {
		if !unicode.IsLower(r) {
			return false
		}
	}
	return len(s) > 0
}

func MakeSignParamCollection(reqMap map[string][]string, access AccessConfig) map[string]string {
	h5Sign := false
	if v, ok := reqMap["sign_type"]; ok && len(v) == 1 && v[0] == "h5" {
		h5Sign = true
	}

	if access.AllSign || h5Sign {
		return allParam(reqMap)
	} else if _, hasSafeEmail := reqMap["safeemail"]; hasSafeEmail && len(access.SafeSignParam) > 0 {
		return safeEmailOrdinarySign(reqMap, access)
	}
	return ordinary(reqMap, access)
}

func allParam(reqMap map[string][]string) map[string]string {
	result := make(map[string]string)
	for key, ps := range reqMap {
		if key == "sign" || !IsLowerCase(key) {
			continue
		}
		if len(ps) == 1 {
			result[key] = ps[0]
		}
	}
	return result
}

func safeEmailOrdinarySign(reqMap map[string][]string, access AccessConfig) map[string]string {
	result := make(map[string]string)
	for _, param := range access.SafeSignParam {
		if ps, ok := reqMap[param]; ok && len(ps) == 1 {
			result[param] = ps[0]
		}
	}
	return result
}

func ordinary(reqMap map[string][]string, access AccessConfig) map[string]string {
	result := make(map[string]string)

	for _, param := range access.SignParam {
		if ps, ok := reqMap[param]; ok && len(ps) == 1 {
			result[param] = ps[0]
		}
	}

	for _, optional := range access.OptionalSignParam {
		options := strings.Split(optional, "#")
		allPresent := true
		for _, param := range options {
			ps, ok := reqMap[param]
			if !ok || len(ps) != 1 {
				allPresent = false
				break
			}
		}
		if allPresent {
			for _, param := range options {
				ps := reqMap[param]
				result[param] = ps[0]
			}
			break
		}
	}

	return result
}

func VerifySign(reqMap map[string][]string, access AccessConfig, config SignConfig) error {
	paramToVerifySign := MakeSignParamCollection(reqMap, access)

	signs, ok := reqMap["sign"]
	if !ok || len(signs) != 1 {
		return fmt.Errorf("invalid sign")
	}
	sign := signs[0]

	signType := access.SignType
	if signType == SignTypeServerOrAdmin {
		if _, hasAdmin := reqMap["admin"]; hasAdmin {
			signType = SignTypeADMIN
		} else {
			signType = SignTypeSERVER
		}
	}

	originStr := ConcatParamsSingleValue(paramToVerifySign)
	var exceptSign string

	h5Override := false
	if v, ok := reqMap["sign_type"]; ok && len(v) == 1 && v[0] == "h5" {
		h5Override = true
	}

	switch {
	case signType == SignTypeH5 || h5Override:
		exceptSign = CalSignH5(config.H5Key, originStr)
	case signType == SignTypeAPP:
		exceptSign = CalSignSdk(config.AppKey, SIGN_IDX, originStr)
	case signType == SignTypeADMIN:
		exceptSign = CalSignSdk(config.AdminKey, SIGN_IDX, originStr)
	case signType == SignTypePAY:
		exceptSign = CalSignSdk(config.PayKey, SIGN_IDX, originStr)
	case signType == SignTypeSERVER:
		exceptSign = CalSignSdk(config.ServerKey, SIGN_IDX, originStr)
	default:
		return fmt.Errorf("undefined sign type: %s", signType)
	}

	if exceptSign != sign {
		return fmt.Errorf("invalid sign: expected=%s actual=%s originStr=%s", exceptSign, sign, originStr)
	}
	return nil
}

func CalculateSign(reqMap map[string][]string, access AccessConfig, config SignConfig) (string, string, error) {
	paramToVerifySign := MakeSignParamCollection(reqMap, access)
	originStr := ConcatParamsSingleValue(paramToVerifySign)

	signType := access.SignType
	if signType == SignTypeServerOrAdmin {
		if _, hasAdmin := reqMap["admin"]; hasAdmin {
			signType = SignTypeADMIN
		} else {
			signType = SignTypeSERVER
		}
	}

	h5Override := false
	if v, ok := reqMap["sign_type"]; ok && len(v) == 1 && v[0] == "h5" {
		h5Override = true
	}

	switch {
	case signType == SignTypeH5 || h5Override:
		return CalSignH5(config.H5Key, originStr), originStr, nil
	case signType == SignTypeAPP:
		return CalSignSdk(config.AppKey, SIGN_IDX, originStr), originStr, nil
	case signType == SignTypeADMIN:
		return CalSignSdk(config.AdminKey, SIGN_IDX, originStr), originStr, nil
	case signType == SignTypePAY:
		return CalSignSdk(config.PayKey, SIGN_IDX, originStr), originStr, nil
	case signType == SignTypeSERVER:
		return CalSignSdk(config.ServerKey, SIGN_IDX, originStr), originStr, nil
	default:
		return "", originStr, fmt.Errorf("undefined sign type: %s", signType)
	}
}
