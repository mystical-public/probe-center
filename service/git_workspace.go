package service

import (
	"context"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"probe-center/config"
	"probe-center/model"

	"gorm.io/gorm"
)

const gitCommandTimeout = 2 * time.Minute

func GitRuntimeVersion() (string, error) {
	path, err := exec.LookPath("git")
	if err != nil {
		return "", fmt.Errorf("Git executable is unavailable: %w", err)
	}
	cmd := exec.Command(path, "--version")
	output, err := cmd.CombinedOutput()
	if err != nil {
		return "", fmt.Errorf("check Git version failed: %w", err)
	}
	return strings.TrimSpace(string(output)), nil
}

type GitConfigPayload struct {
	RepositoryURL string `json:"repositoryUrl"`
	Username      string `json:"username"`
	Password      string `json:"password"`
	DefaultBranch string `json:"defaultBranch"`
	ClearPassword bool   `json:"clearPassword"`
}

type GitConfigView struct {
	ServiceID      uint   `json:"serviceId"`
	RepositoryURL  string `json:"repositoryUrl"`
	Username       string `json:"username"`
	DefaultBranch  string `json:"defaultBranch"`
	WorkspacePath  string `json:"workspacePath"`
	HasPassword    bool   `json:"hasPassword"`
	MaskedPassword string `json:"maskedPassword"`
	Cloned         bool   `json:"cloned"`
}

type GitWorkspaceStatus struct {
	GitConfigView
	CurrentBranch string   `json:"currentBranch"`
	Branches      []string `json:"branches"`
	Changes       []string `json:"changes"`
}

type GitCommitSummary struct {
	Hash         string `json:"hash"`
	ShortHash    string `json:"shortHash"`
	Author       string `json:"author"`
	Subject      string `json:"subject"`
	RelativeTime string `json:"relativeTime"`
	CommittedAt  string `json:"committedAt"`
}

type CodeTreeEntry struct {
	Name  string `json:"name"`
	Path  string `json:"path"`
	IsDir bool   `json:"isDir"`
	Size  int64  `json:"size"`
}

type CodeFileView struct {
	Path    string `json:"path"`
	Content string `json:"content"`
	Size    int64  `json:"size"`
}

type CodeFilePayload struct {
	Path    string `json:"path"`
	Content string `json:"content"`
}

func GetServiceGitConfig(db *gorm.DB, serviceID uint) (GitConfigView, error) {
	record, err := loadServiceGitConfig(db, serviceID)
	if err != nil {
		return GitConfigView{}, err
	}
	return buildGitConfigView(record), nil
}

func SaveServiceGitConfig(db *gorm.DB, serviceID uint, payload GitConfigPayload) (GitConfigView, error) {
	repositoryURL := strings.TrimSpace(payload.RepositoryURL)
	if repositoryURL != "" {
		if err := validateGitRepositoryURL(repositoryURL); err != nil {
			return GitConfigView{}, err
		}
	}
	branch := strings.TrimSpace(payload.DefaultBranch)
	if branch != "" {
		if err := validateGitBranch(branch); err != nil {
			return GitConfigView{}, err
		}
	}
	record, err := loadServiceGitConfig(db, serviceID)
	if err != nil {
		return GitConfigView{}, err
	}
	record.ServiceID = serviceID
	record.RepositoryURL = repositoryURL
	record.Username = strings.TrimSpace(payload.Username)
	record.DefaultBranch = branch
	if payload.ClearPassword {
		record.PasswordCiphertext = ""
	}
	if strings.TrimSpace(payload.Password) != "" {
		record.PasswordCiphertext, err = encryptAISecret(payload.Password)
		if err != nil {
			return GitConfigView{}, fmt.Errorf("encrypt Git password failed: %w", err)
		}
	}
	if err := db.Save(&record).Error; err != nil {
		return GitConfigView{}, err
	}
	return buildGitConfigView(record), nil
}

func CloneServiceRepository(db *gorm.DB, serviceID uint) (GitWorkspaceStatus, error) {
	record, password, err := loadGitCredentials(db, serviceID)
	if err != nil {
		return GitWorkspaceStatus{}, err
	}
	if strings.TrimSpace(record.RepositoryURL) == "" {
		return GitWorkspaceStatus{}, fmt.Errorf("Git repository URL is not configured")
	}
	workspace := serviceGitWorkspacePath(serviceID)
	if isGitRepository(workspace) {
		return GitWorkspaceStatus{}, fmt.Errorf("repository is already cloned")
	}
	if _, err := os.Stat(workspace); err == nil {
		return GitWorkspaceStatus{}, fmt.Errorf("workspace already exists but is not a Git repository")
	} else if !os.IsNotExist(err) {
		return GitWorkspaceStatus{}, err
	}
	if err := os.MkdirAll(filepath.Dir(workspace), 0755); err != nil {
		return GitWorkspaceStatus{}, err
	}
	args := []string{"clone"}
	if record.DefaultBranch != "" {
		args = append(args, "--branch", record.DefaultBranch)
	}
	args = append(args, record.RepositoryURL, workspace)
	if _, err := runGit("", record.Username, password, args...); err != nil {
		return GitWorkspaceStatus{}, err
	}
	return GetServiceGitStatus(db, serviceID)
}

func GetServiceGitStatus(db *gorm.DB, serviceID uint) (GitWorkspaceStatus, error) {
	record, err := loadServiceGitConfig(db, serviceID)
	if err != nil {
		return GitWorkspaceStatus{}, err
	}
	view := buildGitConfigView(record)
	result := GitWorkspaceStatus{GitConfigView: view, Branches: []string{}, Changes: []string{}}
	if !view.Cloned {
		return result, nil
	}
	branch, err := runGit(view.WorkspacePath, "", "", "branch", "--show-current")
	if err != nil {
		return GitWorkspaceStatus{}, err
	}
	result.CurrentBranch = strings.TrimSpace(branch)
	branches, err := runGit(view.WorkspacePath, "", "", "branch", "--format=%(refname:short)")
	if err != nil {
		return GitWorkspaceStatus{}, err
	}
	for _, item := range strings.Split(branches, "\n") {
		if name := strings.TrimSpace(item); name != "" {
			result.Branches = append(result.Branches, name)
		}
	}
	remoteBranches, err := runGit(view.WorkspacePath, "", "", "branch", "-r", "--format=%(refname:short)")
	if err == nil {
		seen := make(map[string]bool, len(result.Branches))
		for _, name := range result.Branches {
			seen[name] = true
		}
		for _, item := range strings.Split(remoteBranches, "\n") {
			name := strings.TrimSpace(item)
			name = strings.TrimPrefix(name, "origin/")
			if name == "" || name == "HEAD" || seen[name] {
				continue
			}
			seen[name] = true
			result.Branches = append(result.Branches, name)
		}
	}
	sort.Strings(result.Branches)
	status, err := runGit(view.WorkspacePath, "", "", "status", "--short")
	if err != nil {
		return GitWorkspaceStatus{}, err
	}
	for _, item := range strings.Split(status, "\n") {
		if text := strings.TrimSpace(item); text != "" {
			result.Changes = append(result.Changes, text)
		}
	}
	return result, nil
}

func CheckoutServiceGitBranch(db *gorm.DB, serviceID uint, branch string) (GitWorkspaceStatus, error) {
	branch = strings.TrimSpace(branch)
	if err := validateGitBranch(branch); err != nil {
		return GitWorkspaceStatus{}, err
	}
	record, password, err := loadGitCredentials(db, serviceID)
	if err != nil {
		return GitWorkspaceStatus{}, err
	}
	workspace := serviceGitWorkspacePath(serviceID)
	if !isGitRepository(workspace) {
		return GitWorkspaceStatus{}, fmt.Errorf("repository is not cloned")
	}
	_, _ = runGit(workspace, record.Username, password, "fetch", "origin")
	if _, err := runGit(workspace, "", "", "checkout", branch); err != nil {
		if _, createErr := runGit(workspace, "", "", "checkout", "-b", branch, "origin/"+branch); createErr != nil {
			return GitWorkspaceStatus{}, err
		}
	}
	record.DefaultBranch = branch
	if err := db.Save(&record).Error; err != nil {
		return GitWorkspaceStatus{}, err
	}
	return GetServiceGitStatus(db, serviceID)
}

func PullServiceRepository(db *gorm.DB, serviceID uint) (GitWorkspaceStatus, error) {
	return runServiceRemoteGitAction(db, serviceID, "pull", "--ff-only")
}

func PushServiceRepository(db *gorm.DB, serviceID uint) (GitWorkspaceStatus, error) {
	return runServiceRemoteGitAction(db, serviceID, "push", "origin", "HEAD")
}

func ListServiceGitCommits(serviceID uint, limit int) ([]GitCommitSummary, error) {
	workspace := serviceGitWorkspacePath(serviceID)
	if !isGitRepository(workspace) {
		return nil, fmt.Errorf("repository is not cloned")
	}
	if limit <= 0 {
		limit = 12
	}
	if limit > 50 {
		limit = 50
	}
	output, err := runGit(
		workspace,
		"",
		"",
		"log",
		"-n",
		strconv.Itoa(limit),
		"--date=iso-strict",
		"--pretty=format:%H%x1f%h%x1f%an%x1f%s%x1f%ar%x1f%aI%x1e",
	)
	if err != nil {
		if strings.Contains(err.Error(), "does not have any commits yet") || strings.Contains(err.Error(), "ambiguous argument 'HEAD'") {
			return []GitCommitSummary{}, nil
		}
		return nil, err
	}
	result := make([]GitCommitSummary, 0, limit)
	for _, record := range strings.Split(output, "\x1e") {
		fields := strings.Split(strings.TrimSpace(record), "\x1f")
		if len(fields) != 6 {
			continue
		}
		result = append(result, GitCommitSummary{
			Hash:         fields[0],
			ShortHash:    fields[1],
			Author:       fields[2],
			Subject:      fields[3],
			RelativeTime: fields[4],
			CommittedAt:  fields[5],
		})
	}
	return result, nil
}

func ListServiceCodeTree(serviceID uint, relativePath string) ([]CodeTreeEntry, error) {
	base, target, err := resolveServiceCodePath(serviceID, relativePath)
	if err != nil {
		return nil, err
	}
	info, err := os.Stat(target)
	if err != nil {
		return nil, err
	}
	if !info.IsDir() {
		return nil, fmt.Errorf("path is not a directory")
	}
	items, err := os.ReadDir(target)
	if err != nil {
		return nil, err
	}
	result := make([]CodeTreeEntry, 0, len(items))
	for _, item := range items {
		if item.Name() == ".git" {
			continue
		}
		itemInfo, err := item.Info()
		if err != nil {
			continue
		}
		path, _ := filepath.Rel(base, filepath.Join(target, item.Name()))
		result = append(result, CodeTreeEntry{
			Name:  item.Name(),
			Path:  filepath.ToSlash(path),
			IsDir: item.IsDir(),
			Size:  itemInfo.Size(),
		})
	}
	sort.Slice(result, func(i, j int) bool {
		if result[i].IsDir != result[j].IsDir {
			return result[i].IsDir
		}
		return strings.ToLower(result[i].Name) < strings.ToLower(result[j].Name)
	})
	return result, nil
}

func ReadServiceCodeFile(serviceID uint, relativePath string) (CodeFileView, error) {
	_, target, err := resolveServiceCodePath(serviceID, relativePath)
	if err != nil {
		return CodeFileView{}, err
	}
	info, err := os.Stat(target)
	if err != nil {
		return CodeFileView{}, err
	}
	if info.IsDir() {
		return CodeFileView{}, fmt.Errorf("path is a directory")
	}
	if info.Size() > 1024*1024 {
		return CodeFileView{}, fmt.Errorf("file is too large to edit")
	}
	content, err := os.ReadFile(target)
	if err != nil {
		return CodeFileView{}, err
	}
	if !utf8.Valid(content) {
		return CodeFileView{}, fmt.Errorf("binary or non-UTF-8 files cannot be edited")
	}
	return CodeFileView{Path: filepath.ToSlash(strings.TrimSpace(relativePath)), Content: string(content), Size: info.Size()}, nil
}

func SaveServiceCodeFile(serviceID uint, payload CodeFilePayload) (CodeFileView, error) {
	_, target, err := resolveServiceCodePath(serviceID, payload.Path)
	if err != nil {
		return CodeFileView{}, err
	}
	if len(payload.Content) > 1024*1024 {
		return CodeFileView{}, fmt.Errorf("file content is too large")
	}
	if err := os.MkdirAll(filepath.Dir(target), 0755); err != nil {
		return CodeFileView{}, err
	}
	if err := os.WriteFile(target, []byte(payload.Content), 0644); err != nil {
		return CodeFileView{}, err
	}
	return ReadServiceCodeFile(serviceID, payload.Path)
}

func runServiceRemoteGitAction(db *gorm.DB, serviceID uint, args ...string) (GitWorkspaceStatus, error) {
	record, password, err := loadGitCredentials(db, serviceID)
	if err != nil {
		return GitWorkspaceStatus{}, err
	}
	workspace := serviceGitWorkspacePath(serviceID)
	if !isGitRepository(workspace) {
		return GitWorkspaceStatus{}, fmt.Errorf("repository is not cloned")
	}
	if _, err := runGit(workspace, record.Username, password, args...); err != nil {
		return GitWorkspaceStatus{}, err
	}
	return GetServiceGitStatus(db, serviceID)
}

func loadServiceGitConfig(db *gorm.DB, serviceID uint) (model.ServiceGitConfig, error) {
	var record model.ServiceGitConfig
	err := db.Where("service_id = ?", serviceID).First(&record).Error
	if err == nil {
		return record, nil
	}
	if err != gorm.ErrRecordNotFound {
		return model.ServiceGitConfig{}, err
	}
	return model.ServiceGitConfig{ServiceID: serviceID}, nil
}

func loadGitCredentials(db *gorm.DB, serviceID uint) (model.ServiceGitConfig, string, error) {
	record, err := loadServiceGitConfig(db, serviceID)
	if err != nil {
		return model.ServiceGitConfig{}, "", err
	}
	password, err := decryptAISecret(record.PasswordCiphertext)
	if err != nil {
		return model.ServiceGitConfig{}, "", fmt.Errorf("decrypt Git password failed: %w", err)
	}
	return record, password, nil
}

func buildGitConfigView(record model.ServiceGitConfig) GitConfigView {
	hasPassword := strings.TrimSpace(record.PasswordCiphertext) != ""
	workspace := serviceGitWorkspacePath(record.ServiceID)
	return GitConfigView{
		ServiceID:      record.ServiceID,
		RepositoryURL:  record.RepositoryURL,
		Username:       record.Username,
		DefaultBranch:  record.DefaultBranch,
		WorkspacePath:  workspace,
		HasPassword:    hasPassword,
		MaskedPassword: maskAISecret(hasPassword),
		Cloned:         isGitRepository(workspace),
	}
}

func serviceGitWorkspacePath(serviceID uint) string {
	root := strings.TrimSpace(config.C.Code.WorkspaceRoot)
	if root == "" {
		root = "data/workspaces"
	}
	path, err := filepath.Abs(filepath.Join(root, "service-"+strconv.FormatUint(uint64(serviceID), 10)))
	if err != nil {
		return filepath.Clean(filepath.Join(root, "service-"+strconv.FormatUint(uint64(serviceID), 10)))
	}
	return path
}

func isGitRepository(path string) bool {
	info, err := os.Stat(filepath.Join(path, ".git"))
	return err == nil && info.IsDir()
}

func resolveServiceCodePath(serviceID uint, relativePath string) (string, string, error) {
	base := serviceGitWorkspacePath(serviceID)
	if !isGitRepository(base) {
		return "", "", fmt.Errorf("repository is not cloned")
	}
	rel := strings.TrimSpace(relativePath)
	rel = strings.TrimPrefix(filepath.ToSlash(rel), "/")
	if rel == "" || rel == "." {
		return base, base, nil
	}
	for _, part := range strings.Split(rel, "/") {
		if part == "" || part == "." || part == ".." || part == ".git" {
			return "", "", fmt.Errorf("invalid repository path")
		}
	}
	target, err := filepath.Abs(filepath.Join(base, filepath.FromSlash(rel)))
	if err != nil {
		return "", "", err
	}
	baseWithSep := base + string(os.PathSeparator)
	if target != base && !strings.HasPrefix(target, baseWithSep) {
		return "", "", fmt.Errorf("path escapes repository workspace")
	}
	return base, target, nil
}

func validateGitRepositoryURL(repositoryURL string) error {
	if strings.ContainsAny(repositoryURL, "\r\n") {
		return fmt.Errorf("invalid Git repository URL")
	}
	if strings.HasPrefix(repositoryURL, "git@") || strings.HasPrefix(repositoryURL, "ssh://") {
		return nil
	}
	parsed, err := url.Parse(repositoryURL)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return fmt.Errorf("Git repository URL must use HTTPS or SSH")
	}
	return nil
}

func validateGitBranch(branch string) error {
	if branch == "" || strings.HasPrefix(branch, "-") || strings.ContainsAny(branch, " \t\r\n~^:?*[\\") || strings.Contains(branch, "..") {
		return fmt.Errorf("invalid Git branch name")
	}
	return nil
}

func runGit(workdir string, username string, password string, args ...string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), gitCommandTimeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, "git", args...)
	if workdir != "" {
		cmd.Dir = workdir
	}
	cleanup, err := configureGitCredentials(cmd, username, password)
	if err != nil {
		return "", err
	}
	defer cleanup()
	output, err := cmd.CombinedOutput()
	text := strings.TrimSpace(string(output))
	if ctx.Err() == context.DeadlineExceeded {
		return "", fmt.Errorf("Git command timed out")
	}
	if err != nil {
		if len(text) > 4000 {
			text = text[len(text)-4000:]
		}
		if text == "" {
			text = err.Error()
		}
		return "", fmt.Errorf("Git command failed: %s", text)
	}
	return text, nil
}

func configureGitCredentials(cmd *exec.Cmd, username string, password string) (func(), error) {
	cmd.Env = append(os.Environ(), "GIT_TERMINAL_PROMPT=0")
	if username == "" && password == "" {
		return func() {}, nil
	}
	dir, err := os.MkdirTemp("", "probe-git-askpass-")
	if err != nil {
		return nil, err
	}
	askpass := filepath.Join(dir, "askpass.sh")
	content := "#!/bin/sh\ncase \"$1\" in *Username*) printf '%s' \"$PROBE_GIT_USERNAME\" ;; *) printf '%s' \"$PROBE_GIT_PASSWORD\" ;; esac\n"
	if runtime.GOOS == "windows" {
		askpass = filepath.Join(dir, "askpass.bat")
		content = "@echo off\r\necho %1 | findstr /I \"Username\" >nul\r\nif %errorlevel%==0 (echo %PROBE_GIT_USERNAME%) else (echo %PROBE_GIT_PASSWORD%)\r\n"
	}
	if err := os.WriteFile(askpass, []byte(content), 0700); err != nil {
		_ = os.RemoveAll(dir)
		return nil, err
	}
	cmd.Env = append(cmd.Env,
		"GIT_ASKPASS="+askpass,
		"PROBE_GIT_USERNAME="+username,
		"PROBE_GIT_PASSWORD="+password,
	)
	return func() { _ = os.RemoveAll(dir) }, nil
}
