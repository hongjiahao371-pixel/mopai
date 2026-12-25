package main

import (
	"compress/gzip"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

const (
	sessionCookieName = "mopai_sess"
	sessionTTL        = 30 * 24 * time.Hour
	cookieMaxAge      = 2592000 // 30 天

	passwordIterations = 100000
	saltBytesLen       = 16
	cookieSecretLen    = 32

	minPasswordLen = 8
	maxPasswordLen = 128

	loginFailWindow = time.Minute
	loginFailLimit  = 10
)

// authRecord 是 auth.json 的落盘结构。绝不保存明文口令。
type authRecord struct {
	Salt         string `json:"salt"`
	PasswordHash string `json:"password_hash"`
	CookieSecret string `json:"cookie_secret"`
	Iterations   int    `json:"iterations"`
	Algorithm    string `json:"algorithm"`
}

type failRecord struct {
	count int
	first time.Time
}

// AuthStore 负责口令落盘、会话签发与登录失败限流。
type AuthStore struct {
	mu       sync.Mutex
	dataDir  string
	filePath string
	record   *authRecord
	failures map[string]*failRecord
}

// NewAuthStore 读取（若存在）dataDir/auth.json。
func NewAuthStore(dataDir string) (*AuthStore, error) {
	s := &AuthStore{
		dataDir:  dataDir,
		filePath: filepath.Join(dataDir, "auth.json"),
		failures: make(map[string]*failRecord),
	}
	raw, err := os.ReadFile(s.filePath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return s, nil
		}
		return nil, err
	}
	var rec authRecord
	if err := json.Unmarshal(raw, &rec); err != nil {
		return nil, err
	}
	if rec.Salt == "" || rec.PasswordHash == "" || rec.CookieSecret == "" {
		return nil, errors.New("auth.json 内容不完整")
	}
	if rec.Iterations <= 0 {
		rec.Iterations = passwordIterations
	}
	s.record = &rec
	return s, nil
}

func (s *AuthStore) current() *authRecord {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.record
}

// Initialized 报告是否已设置访问口令。
func (s *AuthStore) Initialized() bool {
	return s.current() != nil
}

// derivePasswordHash 以 SHA-256 迭代派生口令摘要：
// 每轮 sum = sha256(sum || salt || password)，共 passwordIterations 轮。
func derivePasswordHash(password string, salt []byte, iterations int) string {
	sum := make([]byte, 0, sha256.Size)
	pw := []byte(password)
	for i := 0; i < iterations; i++ {
		h := sha256.New()
		h.Write(sum)
		h.Write(salt)
		h.Write(pw)
		sum = h.Sum(nil)
	}
	return hex.EncodeToString(sum)
}

func randomHex(n int) (string, error) {
	buf := make([]byte, n)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}

// Setup 首次设置访问口令并原子落盘为 0600。
func (s *AuthStore) Setup(password string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.record != nil {
		return errors.New("already initialized")
	}
	saltHex, err := randomHex(saltBytesLen)
	if err != nil {
		return err
	}
	secretHex, err := randomHex(cookieSecretLen)
	if err != nil {
		return err
	}
	salt, err := hex.DecodeString(saltHex)
	if err != nil {
		return err
	}
	rec := &authRecord{
		Salt:         saltHex,
		PasswordHash: derivePasswordHash(password, salt, passwordIterations),
		CookieSecret: secretHex,
		Iterations:   passwordIterations,
		Algorithm:    "sha256-iterated",
	}
	if err := s.persist(rec); err != nil {
		return err
	}
	s.record = rec
	return nil
}

// persist 以 0700 数据目录 + 临时文件 + rename 的方式原子写入 0600 auth.json。
func (s *AuthStore) persist(rec *authRecord) error {
	if err := os.MkdirAll(s.dataDir, 0o700); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(rec, "", "  ")
	if err != nil {
		return err
	}
	raw = append(raw, '\n')

	tmp, err := os.CreateTemp(s.dataDir, ".auth-*.json")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	cleanup := func() {
		tmp.Close()
		os.Remove(tmpName)
	}
	if _, err := tmp.Write(raw); err != nil {
		cleanup()
		return err
	}
	if err := tmp.Sync(); err != nil {
		cleanup()
		return err
	}
	if err := tmp.Close(); err != nil {
		os.Remove(tmpName)
		return err
	}
	if err := os.Chmod(tmpName, 0o600); err != nil {
		os.Remove(tmpName)
		return err
	}
	if err := os.Rename(tmpName, s.filePath); err != nil {
		os.Remove(tmpName)
		return err
	}
	return nil
}

// Verify 以常量时间比对口令。
func (s *AuthStore) Verify(password string) bool {
	rec := s.current()
	if rec == nil {
		return false
	}
	salt, err := hex.DecodeString(rec.Salt)
	if err != nil {
		return false
	}
	iterations := rec.Iterations
	if iterations <= 0 {
		iterations = passwordIterations
	}
	got := derivePasswordHash(password, salt, iterations)
	return subtle.ConstantTimeCompare([]byte(got), []byte(rec.PasswordHash)) == 1
}

// IssueSession 签发 `<expiryUnix>.<hmacHex>` 形式的会话令牌。
func (s *AuthStore) IssueSession() (string, error) {
	rec := s.current()
	if rec == nil {
		return "", errors.New("not initialized")
	}
	secret, err := hex.DecodeString(rec.CookieSecret)
	if err != nil {
		return "", err
	}
	exp := strconv.FormatInt(time.Now().Add(sessionTTL).Unix(), 10)
	mac := hmac.New(sha256.New, secret)
	mac.Write([]byte(exp))
	return exp + "." + hex.EncodeToString(mac.Sum(nil)), nil
}

// ValidateSession 校验令牌签名与有效期。
func (s *AuthStore) ValidateSession(token string) bool {
	rec := s.current()
	if rec == nil || token == "" {
		return false
	}
	parts := strings.SplitN(token, ".", 2)
	if len(parts) != 2 {
		return false
	}
	exp, err := strconv.ParseInt(parts[0], 10, 64)
	if err != nil {
		return false
	}
	if time.Now().Unix() > exp {
		return false
	}
	secret, err := hex.DecodeString(rec.CookieSecret)
	if err != nil {
		return false
	}
	sig, err := hex.DecodeString(parts[1])
	if err != nil {
		return false
	}
	mac := hmac.New(sha256.New, secret)
	mac.Write([]byte(parts[0]))
	return subtle.ConstantTimeCompare(mac.Sum(nil), sig) == 1
}

// Authenticated 判断请求是否携带有效会话 Cookie。
func (s *AuthStore) Authenticated(r *http.Request) bool {
	c, err := r.Cookie(sessionCookieName)
	if err != nil {
		return false
	}
	return s.ValidateSession(c.Value)
}

// clientIP 只信任连接层地址，绝不采信可伪造的 X-Forwarded-For。
func clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// TooManyFailures 报告该 IP 在窗口内是否已连续失败达到上限。
func (s *AuthStore) TooManyFailures(ip string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	rec, ok := s.failures[ip]
	if !ok {
		return false
	}
	if time.Since(rec.first) > loginFailWindow {
		delete(s.failures, ip)
		return false
	}
	return rec.count >= loginFailLimit
}

// RecordFailure 记录一次失败尝试。
func (s *AuthStore) RecordFailure(ip string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now()
	rec, ok := s.failures[ip]
	if !ok || now.Sub(rec.first) > loginFailWindow {
		s.failures[ip] = &failRecord{count: 1, first: now}
		return
	}
	rec.count++
}

// ClearFailures 清空该 IP 的失败计数。
func (s *AuthStore) ClearFailures(ip string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.failures, ip)
}

// ---------------------------------------------------------------- JSON 响应

type errorPayload struct {
	Error string `json:"error"`
}

type okPayload struct {
	OK bool `json:"ok"`
}

type healthPayload struct {
	OK          bool   `json:"ok"`
	App         string `json:"app"`
	Version     string `json:"version"`
	Initialized bool   `json:"initialized"`
}

type authStatePayload struct {
	Initialized  bool `json:"initialized"`
	Authenticated bool `json:"authenticated"`
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	enc := json.NewEncoder(w)
	_ = enc.Encode(payload)
}

func setSessionCookie(w http.ResponseWriter, token string) {
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookieName,
		Value:    token,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   cookieMaxAge,
		Expires:  time.Now().Add(sessionTTL),
	})
}

func clearSessionCookie(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookieName,
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   -1,
	})
}

func decodePassword(r *http.Request) (string, error) {
	var body struct {
		Password string `json:"password"`
	}
	dec := json.NewDecoder(io.LimitReader(r.Body, 1<<16))
	if err := dec.Decode(&body); err != nil {
		return "", err
	}
	return strings.TrimSpace(body.Password), nil
}

// ---------------------------------------------------------------- API 路由

func handleHealth(w http.ResponseWriter, r *http.Request, store *AuthStore) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		writeJSON(w, http.StatusMethodNotAllowed, errorPayload{Error: "不支持的请求方法"})
		return
	}
	writeJSON(w, http.StatusOK, healthPayload{
		OK:          true,
		App:         appID,
		Version:     appVersion,
		Initialized: store.Initialized(),
	})
}

func handleAuthState(w http.ResponseWriter, r *http.Request, store *AuthStore) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		writeJSON(w, http.StatusMethodNotAllowed, errorPayload{Error: "不支持的请求方法"})
		return
	}
	writeJSON(w, http.StatusOK, authStatePayload{
		Initialized:   store.Initialized(),
		Authenticated: store.Authenticated(r),
	})
}

func handleAuthSetup(w http.ResponseWriter, r *http.Request, store *AuthStore) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, errorPayload{Error: "不支持的请求方法"})
		return
	}
	if store.Initialized() {
		writeJSON(w, http.StatusConflict, errorPayload{Error: "访问口令已设置，请直接登录"})
		return
	}
	password, err := decodePassword(r)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, errorPayload{Error: "请求格式不正确"})
		return
	}
	if n := utf8.RuneCountInString(password); n < minPasswordLen || n > maxPasswordLen {
		writeJSON(w, http.StatusBadRequest, errorPayload{Error: "访问口令长度需为 8–128 个字符"})
		return
	}
	if err := store.Setup(password); err != nil {
		writeJSON(w, http.StatusInternalServerError, errorPayload{Error: "保存访问口令失败"})
		return
	}
	token, err := store.IssueSession()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, errorPayload{Error: "签发会话失败"})
		return
	}
	setSessionCookie(w, token)
	writeJSON(w, http.StatusOK, okPayload{OK: true})
}

func handleAuthLogin(w http.ResponseWriter, r *http.Request, store *AuthStore) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, errorPayload{Error: "不支持的请求方法"})
		return
	}
	if !store.Initialized() {
		writeJSON(w, http.StatusBadRequest, errorPayload{Error: "尚未设置访问口令，请先完成初始化"})
		return
	}
	ip := clientIP(r)
	if store.TooManyFailures(ip) {
		writeJSON(w, http.StatusTooManyRequests, errorPayload{Error: "尝试次数过多，请 1 分钟后再试"})
		return
	}
	password, err := decodePassword(r)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, errorPayload{Error: "请求格式不正确"})
		return
	}
	if !store.Verify(password) {
		store.RecordFailure(ip)
		writeJSON(w, http.StatusUnauthorized, errorPayload{Error: "访问口令不正确"})
		return
	}
	store.ClearFailures(ip)
	token, err := store.IssueSession()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, errorPayload{Error: "签发会话失败"})
		return
	}
	setSessionCookie(w, token)
	writeJSON(w, http.StatusOK, okPayload{OK: true})
}

func handleAuthLogout(w http.ResponseWriter, r *http.Request, store *AuthStore) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, errorPayload{Error: "不支持的请求方法"})
		return
	}
	_ = store
	clearSessionCookie(w)
	writeJSON(w, http.StatusOK, okPayload{OK: true})
}

// ---------------------------------------------------------------- 零侵入网关

func serveGateway(w http.ResponseWriter, r *http.Request, store *AuthStore, siteDir string) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		writeJSON(w, http.StatusMethodNotAllowed, errorPayload{Error: "不支持的请求方法"})
		return
	}
	if !store.Authenticated(r) {
		writeAuthPage(w, r, store.Initialized())
		return
	}
	serveStatic(w, r, siteDir)
}

func serveStatic(w http.ResponseWriter, r *http.Request, siteDir string) {
	rawPath := r.URL.Path
	if rawPath == "" {
		rawPath = "/"
	}
	// 任何含 `..` 段的路径一律拒绝，杜绝目录穿越。
	for _, seg := range strings.Split(rawPath, "/") {
		if seg == ".." {
			http.NotFound(w, r)
			return
		}
	}
	cleaned := path.Clean(rawPath)
	if !strings.HasPrefix(cleaned, "/") {
		cleaned = "/" + cleaned
	}
	rel := strings.TrimPrefix(cleaned, "/")

	absSite, errSite := filepath.Abs(siteDir)
	full := filepath.Join(siteDir, filepath.FromSlash(rel))
	absFull, errFull := filepath.Abs(full)
	if errSite != nil || errFull != nil {
		http.NotFound(w, r)
		return
	}
	if absFull != absSite && !strings.HasPrefix(absFull, absSite+string(os.PathSeparator)) {
		http.NotFound(w, r)
		return
	}

	if info, err := os.Stat(full); err == nil && !info.IsDir() {
		serveFile(w, r, full)
		return
	}
	// 无对应文件：无扩展名视为 SPA 路由，回退 index.html；否则 404。
	if path.Ext(cleaned) == "" {
		serveFile(w, r, filepath.Join(siteDir, "index.html"))
		return
	}
	http.NotFound(w, r)
}

var compressibleExts = map[string]bool{
	".html": true, ".htm": true, ".js": true, ".mjs": true,
	".css": true, ".svg": true, ".json": true,
}

func acceptsGzip(r *http.Request) bool {
	for _, part := range strings.Split(r.Header.Get("Accept-Encoding"), ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		name := part
		if i := strings.IndexByte(part, ';'); i >= 0 {
			name = strings.TrimSpace(part[:i])
		}
		if strings.EqualFold(name, "gzip") {
			return true
		}
	}
	return false
}

func contentTypeFor(ext string) string {
	switch ext {
	case ".html", ".htm":
		return "text/html; charset=utf-8"
	case ".js", ".mjs":
		return "text/javascript; charset=utf-8"
	case ".css":
		return "text/css; charset=utf-8"
	case ".svg":
		return "image/svg+xml"
	case ".json":
		return "application/json; charset=utf-8"
	case ".zip":
		return "application/zip"
	}
	if ct := mime.TypeByExtension(ext); ct != "" {
		return ct
	}
	return "application/octet-stream"
}

func serveFile(w http.ResponseWriter, r *http.Request, full string) {
	data, err := os.ReadFile(full)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	name := filepath.Base(full)
	ext := strings.ToLower(filepath.Ext(name))

	w.Header().Set("Content-Type", contentTypeFor(ext))
	if strings.HasPrefix(r.URL.Path, "/assets/") {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	} else if ext == ".html" || ext == ".htm" {
		w.Header().Set("Cache-Control", "no-store")
	}
	if name == "mopai-collector.zip" {
		w.Header().Set("Content-Disposition", `attachment; filename="mopai-collector.zip"`)
	}
	w.Header().Add("Vary", "Accept-Encoding")

	if compressibleExts[ext] && acceptsGzip(r) {
		w.Header().Set("Content-Encoding", "gzip")
		w.Header().Del("Content-Length")
		w.WriteHeader(http.StatusOK)
		if r.Method == http.MethodHead {
			return
		}
		gz := gzip.NewWriter(w)
		if _, err := gz.Write(data); err != nil {
			gz.Close()
			return
		}
		if err := gz.Close(); err != nil {
			return
		}
		return
	}

	w.Header().Set("Content-Length", strconv.Itoa(len(data)))
	w.WriteHeader(http.StatusOK)
	if r.Method == http.MethodHead {
		return
	}
	_, _ = w.Write(data)
}

// ---------------------------------------------------------------- 水墨鉴权页

func writeAuthPage(w http.ResponseWriter, r *http.Request, initialized bool) {
	modeTitle := "首次使用 · 设置访问口令"
	subtitle := "设置后同一浏览器 30 天内免重复登录，文稿与配图仍仅保存在你的浏览器本地。"
	endpoint := "/api/auth/setup"
	submitText := "设置口令并进入墨排"
	autocomplete := "new-password"
	placeholder := "设置 8–128 位访问口令"
	if initialized {
		modeTitle = "输入访问口令进入墨排"
		subtitle = "同一浏览器 30 天内免重复登录"
		endpoint = "/api/auth/login"
		submitText = "进入墨排"
		autocomplete = "current-password"
		placeholder = "请输入访问口令"
	}

	page := authPageTemplate
	for _, kv := range [][2]string{
		{"__MODE_TITLE__", modeTitle},
		{"__SUBTITLE__", subtitle},
		{"__ENDPOINT__", endpoint},
		{"__SUBMIT_TEXT__", submitText},
		{"__AUTOCOMPLETE__", autocomplete},
		{"__PLACEHOLDER__", placeholder},
	} {
		page = strings.ReplaceAll(page, kv[0], kv[1])
	}

	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Add("Vary", "Accept-Encoding")

	if acceptsGzip(r) {
		w.Header().Set("Content-Encoding", "gzip")
		w.WriteHeader(http.StatusOK)
		if r.Method == http.MethodHead {
			return
		}
		gz := gzip.NewWriter(w)
		_, _ = gz.Write([]byte(page))
		_ = gz.Close()
		return
	}

	w.Header().Set("Content-Length", strconv.Itoa(len(page)))
	w.WriteHeader(http.StatusOK)
	if r.Method == http.MethodHead {
		return
	}
	_, _ = io.WriteString(w, page)
}

const authPageTemplate = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>墨排公众号排版</title>
<style>
:root{
  --paper:#F7F5F0; --card:#FFFDF9; --ink:#1F2328; --ink-soft:#4A515A;
  --ink-faint:#737B84; --line:#E6DFD2; --cinnabar:#C83C23; --jade:#1E7F5C;
}
*{box-sizing:border-box}
html,body{height:100%}
body{
  margin:0; background:var(--paper); color:var(--ink);
  font-family:"Songti SC","STSong","Noto Serif CJK SC","Source Han Serif SC","SimSun",serif;
  display:flex; align-items:center; justify-content:center; padding:24px;
  -webkit-font-smoothing:antialiased;
}
.card{
  width:100%; max-width:420px; background:var(--card);
  border:1px solid var(--line); border-radius:16px; padding:40px 36px 34px;
  box-shadow:0 18px 48px rgba(31,35,40,.08), 0 2px 6px rgba(31,35,40,.04);
  text-align:center;
}
.seal{width:46px;height:46px;margin:0 auto 20px;display:block}
h1{margin:0 0 10px;font-size:22px;font-weight:600;letter-spacing:.12em}
.mode{margin:0 0 8px;font-size:15px;color:var(--ink-soft);letter-spacing:.04em}
.sub{margin:0 0 28px;font-size:13px;line-height:1.7;color:var(--ink-faint)}
.field{display:block;text-align:left}
.field input{
  width:100%; padding:12px 14px; font-size:15px; color:var(--ink);
  background:#FFFFFF; border:1px solid var(--line); border-radius:10px;
  font-family:inherit; outline:none; transition:border-color .18s ease;
}
.field input:focus{border-color:var(--jade)}
button{
  width:100%; margin-top:16px; padding:12px 14px; font-size:15px; letter-spacing:.08em;
  color:#FFFDF9; background:var(--ink); border:0; border-radius:10px; cursor:pointer;
  font-family:inherit; transition:opacity .18s ease;
}
button:hover{opacity:.88}
button:disabled{opacity:.5;cursor:progress}
.err{
  min-height:20px; margin:14px 0 0; font-size:13px; color:var(--cinnabar);
  line-height:1.5;
}
.foot{margin:22px 0 0;font-size:12px;color:var(--ink-faint);letter-spacing:.06em}
</style>
</head>
<body>
<main class="card">
  <svg class="seal" viewBox="0 0 46 46" aria-hidden="true">
    <rect x="1" y="1" width="44" height="44" rx="10" fill="#C83C23"/>
    <rect x="8.5" y="8.5" width="29" height="29" rx="5" fill="none" stroke="#FFFDF9" stroke-width="1.6"/>
    <path d="M15.5 17.5h15M15.5 23h15M15.5 28.5h15M23 14v18" stroke="#FFFDF9" stroke-width="1.6" stroke-linecap="round" fill="none"/>
  </svg>
  <h1>墨排公众号排版</h1>
  <p class="mode" id="auth-mode-title">__MODE_TITLE__</p>
  <p class="sub">__SUBTITLE__</p>
  <form id="auth-form" autocomplete="off" novalidate>
    <label class="field">
      <input id="auth-password" name="password" type="password"
             autocomplete="__AUTOCOMPLETE__" placeholder="__PLACEHOLDER__" required>
    </label>
    <button id="auth-submit" type="submit">__SUBMIT_TEXT__</button>
    <p class="err" id="auth-error" role="alert"></p>
  </form>
  <p class="foot">本地优先 · 文稿保存在你的浏览器</p>
</main>
<script>
(function () {
  var form = document.getElementById('auth-form');
  var input = document.getElementById('auth-password');
  var button = document.getElementById('auth-submit');
  var errBox = document.getElementById('auth-error');
  var endpoint = '__ENDPOINT__';

  function showError(msg) { errBox.textContent = msg || ''; }

  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    showError('');
    var password = (input.value || '').trim();
    if (!password) { showError('请输入访问口令'); return; }
    button.disabled = true;
    fetch(endpoint, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: password })
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (res.ok) { window.location.reload(); return; }
        showError(data && data.error ? data.error : '操作失败，请重试');
        button.disabled = false;
      });
    }).catch(function () {
      showError('网络异常，请稍后重试');
      button.disabled = false;
    });
  });

  input.focus();
})();
</script>
</body>
</html>
`
