package main

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"
)

// ---------------------------------------------------------------- 测试脚手架

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func fakeResp(status int, body, location string) *http.Response {
	h := http.Header{}
	if location != "" {
		h.Set("Location", location)
	}
	return &http.Response{
		StatusCode:    status,
		Status:        strconv.Itoa(status) + " " + http.StatusText(status),
		Header:        h,
		Body:          io.NopCloser(strings.NewReader(body)),
		ContentLength: int64(len(body)),
	}
}

type testEnv struct {
	t       *testing.T
	handler http.Handler
	store   *AuthStore
	proxy   *ArticleProxy
	dataDir string
	siteDir string
	root    string
	cookie  string
}

func mustWrite(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatalf("创建目录失败 %s: %v", path, err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatalf("写入文件失败 %s: %v", path, err)
	}
}

func writeZip(t *testing.T, path string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatalf("创建目录失败 %s: %v", path, err)
	}
	buf := new(bytes.Buffer)
	zw := zip.NewWriter(buf)
	w, err := zw.Create("mopai-collector/manifest.json")
	if err != nil {
		t.Fatalf("创建 zip 条目失败: %v", err)
	}
	if _, err := w.Write([]byte(`{"name":"mopai-collector"}`)); err != nil {
		t.Fatalf("写入 zip 条目失败: %v", err)
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("关闭 zip 失败: %v", err)
	}
	if err := os.WriteFile(path, buf.Bytes(), 0o644); err != nil {
		t.Fatalf("写入 zip 失败: %v", err)
	}
}

func newTestEnv(t *testing.T) *testEnv {
	t.Helper()
	root := t.TempDir()
	dataDir := filepath.Join(root, "data")
	siteDir := filepath.Join(root, "site")

	mustWrite(t, filepath.Join(siteDir, "index.html"),
		"<!doctype html><html><body>MOPAI-INDEX-MARKER</body></html>")
	mustWrite(t, filepath.Join(siteDir, "assets", "app.js"), "console.log('mopai')")
	mustWrite(t, filepath.Join(root, "secret.txt"), "TOP-SECRET-OUTSIDE-SITE")
	writeZip(t, filepath.Join(siteDir, "mopai-collector.zip"))

	store, err := NewAuthStore(dataDir)
	if err != nil {
		t.Fatalf("NewAuthStore: %v", err)
	}
	proxy := NewArticleProxy()

	return &testEnv{
		t:       t,
		handler: buildHandler(store, proxy, siteDir),
		store:   store,
		proxy:   proxy,
		dataDir: dataDir,
		siteDir: siteDir,
		root:    root,
	}
}

func (e *testEnv) request(method, target string, body io.Reader) *http.Request {
	e.t.Helper()
	req := httptest.NewRequest(method, target, body)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if e.cookie != "" {
		req.AddCookie(&http.Cookie{Name: sessionCookieName, Value: e.cookie})
	}
	return req
}

func (e *testEnv) do(method, target string, body io.Reader) *httptest.ResponseRecorder {
	e.t.Helper()
	rec := httptest.NewRecorder()
	e.handler.ServeHTTP(rec, e.request(method, target, body))
	return rec
}

func (e *testEnv) postJSON(target, payload string) *httptest.ResponseRecorder {
	e.t.Helper()
	return e.do(http.MethodPost, target, strings.NewReader(payload))
}

// captureCookie 从 Set-Cookie 中提取 mopai_sess 的值。
func (e *testEnv) captureCookie(rec *httptest.ResponseRecorder) string {
	e.t.Helper()
	for _, c := range rec.Result().Cookies() {
		if c.Name == sessionCookieName && c.Value != "" {
			return c.Value
		}
	}
	return ""
}

func (e *testEnv) setup(password string) {
	e.t.Helper()
	rec := e.postJSON("/api/auth/setup", `{"password":"`+password+`"}`)
	if rec.Code != http.StatusOK {
		e.t.Fatalf("setup 期望 200，实际 %d: %s", rec.Code, rec.Body.String())
	}
	e.cookie = e.captureCookie(rec)
	if e.cookie == "" {
		e.t.Fatal("setup 未下发 mopai_sess Cookie")
	}
}

func decodeJSON(t *testing.T, rec *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var out map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("解析 JSON 失败: %v (body=%s)", err, rec.Body.String())
	}
	return out
}

func articleTarget(raw string) string {
	return "/api/article?url=" + url.QueryEscape(raw)
}

// ---------------------------------------------------------------- 用例 1

func TestInitialState(t *testing.T) {
	e := newTestEnv(t)

	rec := e.do(http.MethodGet, "/api/health", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("health 期望 200，实际 %d", rec.Code)
	}
	body := decodeJSON(t, rec)
	if body["ok"] != true || body["app"] != "mopai" || body["version"] != "1.0.0" {
		t.Fatalf("health 字段不符: %v", body)
	}
	if body["initialized"] != false {
		t.Fatalf("未初始化时 initialized 应为 false，实际 %v", body["initialized"])
	}

	rec = e.do(http.MethodGet, "/", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET / 期望 200，实际 %d", rec.Code)
	}
	page := rec.Body.String()
	for _, marker := range []string{
		`id="auth-form"`, `id="auth-password"`, `id="auth-submit"`,
		`id="auth-error"`, `id="auth-mode-title"`, "首次使用 · 设置访问口令",
		"墨排公众号排版",
	} {
		if !strings.Contains(page, marker) {
			t.Errorf("鉴权页缺少 %q", marker)
		}
	}
	if rec.Header().Get("Cache-Control") != "no-store" {
		t.Errorf("鉴权页 Cache-Control 应为 no-store，实际 %q", rec.Header().Get("Cache-Control"))
	}

	rec = e.do(http.MethodGet, articleTarget("https://mp.weixin.qq.com/s/test"), nil)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("未登录 /api/article 期望 401，实际 %d", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), "请先登录墨排") {
		t.Errorf("401 响应文案不符: %s", rec.Body.String())
	}
}

// ---------------------------------------------------------------- 用例 2

func TestSetupValidationAndPersistence(t *testing.T) {
	e := newTestEnv(t)

	rec := e.postJSON("/api/auth/setup", `{"password":"short"}`)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("过短口令期望 400，实际 %d", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), "访问口令长度需为 8–128 个字符") {
		t.Errorf("400 文案不符: %s", rec.Body.String())
	}

	password := "MopaiTest!2026"
	rec = e.postJSON("/api/auth/setup", `{"password":"`+password+`"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("合法口令期望 200，实际 %d: %s", rec.Code, rec.Body.String())
	}
	if decodeJSON(t, rec)["ok"] != true {
		t.Error("setup 响应缺少 ok:true")
	}

	setCookie := rec.Header().Get("Set-Cookie")
	if !strings.Contains(setCookie, "mopai_sess=") {
		t.Fatalf("未下发 mopai_sess: %q", setCookie)
	}
	if !strings.Contains(setCookie, "HttpOnly") {
		t.Errorf("Cookie 缺少 HttpOnly: %q", setCookie)
	}
	if !strings.Contains(setCookie, "Max-Age=2592000") {
		t.Errorf("Cookie 缺少 Max-Age=2592000: %q", setCookie)
	}

	authPath := filepath.Join(e.dataDir, "auth.json")
	info, err := os.Stat(authPath)
	if err != nil {
		t.Fatalf("auth.json 未落盘: %v", err)
	}
	if runtime.GOOS != "windows" {
		if perm := info.Mode().Perm(); perm != 0o600 {
			t.Errorf("auth.json 权限期望 0600，实际 %04o", perm)
		}
	}
	raw, err := os.ReadFile(authPath)
	if err != nil {
		t.Fatalf("读取 auth.json 失败: %v", err)
	}
	if strings.Contains(string(raw), password) {
		t.Error("auth.json 不得包含明文口令")
	}
	var stored authRecord
	if err := json.Unmarshal(raw, &stored); err != nil {
		t.Fatalf("auth.json 非合法 JSON: %v", err)
	}
	if stored.Salt == "" || stored.PasswordHash == "" || stored.CookieSecret == "" {
		t.Error("auth.json 缺少 salt / password_hash / cookie_secret")
	}
}

// ---------------------------------------------------------------- 用例 3

func TestDuplicateSetupConflict(t *testing.T) {
	e := newTestEnv(t)
	e.setup("MopaiTest!2026")

	rec := e.postJSON("/api/auth/setup", `{"password":"AnotherPass!2026"}`)
	if rec.Code != http.StatusConflict {
		t.Fatalf("重复 setup 期望 409，实际 %d", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), "访问口令已设置，请直接登录") {
		t.Errorf("409 文案不符: %s", rec.Body.String())
	}
}

// ---------------------------------------------------------------- 用例 4

func TestStaticServingAfterLogin(t *testing.T) {
	e := newTestEnv(t)
	e.setup("MopaiTest!2026")

	rec := e.do(http.MethodGet, "/", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET / 期望 200，实际 %d", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), "MOPAI-INDEX-MARKER") {
		t.Errorf("已登录 GET / 未返回 site/index.html: %s", rec.Body.String())
	}

	rec = e.do(http.MethodGet, "/assets/app.js", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /assets/app.js 期望 200，实际 %d", rec.Code)
	}
	if cc := rec.Header().Get("Cache-Control"); cc != "public, max-age=31536000, immutable" {
		t.Errorf("assets 缓存头不符: %q", cc)
	}

	rec = e.do(http.MethodGet, "/mopai-collector.zip", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /mopai-collector.zip 期望 200，实际 %d", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); ct != "application/zip" {
		t.Errorf("zip Content-Type 期望 application/zip，实际 %q", ct)
	}
	if cd := rec.Header().Get("Content-Disposition"); !strings.Contains(cd, `filename="mopai-collector.zip"`) {
		t.Errorf("zip Content-Disposition 不符: %q", cd)
	}
	if !bytes.HasPrefix(rec.Body.Bytes(), []byte("PK")) {
		t.Error("mopai-collector.zip 不是有效 ZIP（未以 PK 开头）")
	}

	rec = e.do(http.MethodGet, "/some/spa/route", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("SPA 回退期望 200，实际 %d", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), "MOPAI-INDEX-MARKER") {
		t.Error("SPA 路由未回退到 index.html")
	}

	// 目录穿越：直接构造原始路径，绕过客户端归一化。
	for _, rawPath := range []string{"/../secret.txt", "/assets/../../secret.txt"} {
		req := httptest.NewRequest(http.MethodGet, "/", nil)
		req.URL.Path = rawPath
		req.AddCookie(&http.Cookie{Name: sessionCookieName, Value: e.cookie})
		rec := httptest.NewRecorder()
		e.handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusNotFound {
			t.Errorf("目录穿越 %q 期望 404，实际 %d", rawPath, rec.Code)
		}
		if strings.Contains(rec.Body.String(), "TOP-SECRET-OUTSIDE-SITE") {
			t.Errorf("目录穿越 %q 泄露了站点外文件", rawPath)
		}
	}
}

// ---------------------------------------------------------------- 用例 5

func TestLogoutRateLimitAndLogin(t *testing.T) {
	t.Run("logout 清除 Cookie", func(t *testing.T) {
		e := newTestEnv(t)
		e.setup("MopaiTest!2026")

		rec := e.postJSON("/api/auth/logout", `{}`)
		if rec.Code != http.StatusOK {
			t.Fatalf("logout 期望 200，实际 %d", rec.Code)
		}
		setCookie := rec.Header().Get("Set-Cookie")
		if !strings.Contains(setCookie, "mopai_sess=") {
			t.Fatalf("logout 未下发清除 Cookie: %q", setCookie)
		}
		if !strings.Contains(setCookie, "Max-Age=0") {
			t.Errorf("logout Cookie 应立即失效: %q", setCookie)
		}
	})

	t.Run("连续失败 10 次后限流", func(t *testing.T) {
		e := newTestEnv(t)
		e.setup("MopaiTest!2026")

		for i := 1; i <= loginFailLimit; i++ {
			rec := e.postJSON("/api/auth/login", `{"password":"WrongPassword!"}`)
			if rec.Code != http.StatusUnauthorized {
				t.Fatalf("第 %d 次错误登录期望 401，实际 %d", i, rec.Code)
			}
			if !strings.Contains(rec.Body.String(), "访问口令不正确") {
				t.Errorf("401 文案不符: %s", rec.Body.String())
			}
		}
		rec := e.postJSON("/api/auth/login", `{"password":"WrongPassword!"}`)
		if rec.Code != http.StatusTooManyRequests {
			t.Fatalf("第 %d 次期望 429，实际 %d", loginFailLimit+1, rec.Code)
		}
		if !strings.Contains(rec.Body.String(), "尝试次数过多，请 1 分钟后再试") {
			t.Errorf("429 文案不符: %s", rec.Body.String())
		}
	})

	t.Run("正确口令登录成功", func(t *testing.T) {
		e := newTestEnv(t)
		e.setup("MopaiTest!2026")
		e.cookie = ""

		rec := e.postJSON("/api/auth/login", `{"password":"MopaiTest!2026"}`)
		if rec.Code != http.StatusOK {
			t.Fatalf("正确登录期望 200，实际 %d: %s", rec.Code, rec.Body.String())
		}
		token := e.captureCookie(rec)
		if token == "" {
			t.Fatal("登录未下发 mopai_sess")
		}
		if !strings.Contains(token, ".") {
			t.Errorf("令牌格式应为 <expiryUnix>.<hmacHex>，实际 %q", token)
		}
		e.cookie = token

		rec = e.do(http.MethodGet, "/api/auth/state", nil)
		state := decodeJSON(t, rec)
		if state["authenticated"] != true || state["initialized"] != true {
			t.Errorf("auth/state 期望已登录，实际 %v", state)
		}
	})
}

// ---------------------------------------------------------------- 用例 6

func TestArticleURLValidation(t *testing.T) {
	e := newTestEnv(t)
	e.setup("MopaiTest!2026")

	cases := []struct {
		name string
		raw  string
	}{
		{"非微信域名", "https://example.com/"},
		{"子域欺骗", "https://mp.weixin.qq.com.evil.example/s/test"},
		{"查询串夹带域名", "https://example.com/?next=mp.weixin.qq.com"},
		{"自定义端口", "https://mp.weixin.qq.com:8080/s/test"},
		{"非 http 协议", "javascript:alert(1)"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rec := e.do(http.MethodGet, articleTarget(tc.raw), nil)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("期望 400，实际 %d: %s", rec.Code, rec.Body.String())
			}
			if !strings.Contains(rec.Body.String(), "仅支持 mp.weixin.qq.com 的文章链接") {
				t.Errorf("400 文案不符: %s", rec.Body.String())
			}
		})
	}

	if _, err := ValidateArticleURL("https://mp.weixin.qq.com/s/test"); err != nil {
		t.Errorf("合法微信链接应通过校验: %v", err)
	}
	if _, err := ValidateArticleURL("http://MP.WEIXIN.QQ.COM/s/test"); err != nil {
		t.Errorf("域名比较应忽略大小写: %v", err)
	}
	if _, err := ValidateArticleURL("https://mp.weixin.qq.com:443/s/test"); err != nil {
		t.Errorf("默认端口 443 应被允许: %v", err)
	}

	rec := e.do(http.MethodPost, articleTarget("https://mp.weixin.qq.com/s/test"), nil)
	if rec.Code != http.StatusMethodNotAllowed {
		t.Errorf("非 GET 期望 405，实际 %d", rec.Code)
	}
}

func TestInspectArticleHTML(t *testing.T) {
	if ok, _ := InspectArticleHTML(`<div id="js_content"><p>正文</p></div>`); !ok {
		t.Error("js_content 应判定为正文")
	}
	if ok, _ := InspectArticleHTML(`<div class="a rich_media_content b"></div>`); !ok {
		t.Error("rich_media_content 应判定为正文")
	}
	if ok, _ := InspectArticleHTML(`<div data-role="outer"></div>`); !ok {
		t.Error("data-role=outer 应判定为正文")
	}
	if ok, msg := InspectArticleHTML(`<main><p>环境异常，请完成验证</p></main>`); ok ||
		msg != "微信要求验证，请改用墨排采集器导入" {
		t.Errorf("验证页判定不符: ok=%v msg=%q", ok, msg)
	}
	if ok, msg := InspectArticleHTML(`<main><p>not found</p></main>`); ok ||
		msg != "没有找到文章正文，链接可能已失效" {
		t.Errorf("失效链接判定不符: ok=%v msg=%q", ok, msg)
	}
}

func TestArticleProxyUpstream(t *testing.T) {
	const goodHTML = `<html><head>` +
		`<meta property="og:title" content="墨排测试标题">` +
		`<meta name="author" content="测试作者">` +
		`</head><body><div id="js_content"><p>正文</p></div></body></html>`

	newEnv := func(t *testing.T, rt roundTripFunc) *testEnv {
		e := newTestEnv(t)
		e.proxy.Transport = rt
		e.setup("MopaiTest!2026")
		return e
	}

	t.Run("正常微信 HTML 返回 200", func(t *testing.T) {
		e := newEnv(t, func(r *http.Request) (*http.Response, error) {
			if got := r.Header.Get("User-Agent"); got != articleUserAgent {
				t.Errorf("User-Agent 不符: %q", got)
			}
			if got := r.Header.Get("Accept-Encoding"); got != "identity" {
				t.Errorf("Accept-Encoding 期望 identity，实际 %q", got)
			}
			return fakeResp(http.StatusOK, goodHTML, ""), nil
		})

		rec := e.do(http.MethodGet, articleTarget("https://mp.weixin.qq.com/s/test"), nil)
		if rec.Code != http.StatusOK {
			t.Fatalf("期望 200，实际 %d: %s", rec.Code, rec.Body.String())
		}
		body := decodeJSON(t, rec)
		if body["title"] != "墨排测试标题" {
			t.Errorf("title 不符: %v", body["title"])
		}
		if body["author"] != "测试作者" {
			t.Errorf("author 不符: %v", body["author"])
		}
		if s, _ := body["html"].(string); !strings.Contains(s, `id="js_content"`) {
			t.Error("html 字段未回传原文")
		}
	})

	t.Run("跳转到非微信域名返回 502", func(t *testing.T) {
		e := newEnv(t, func(r *http.Request) (*http.Response, error) {
			return fakeResp(http.StatusFound, "", "https://example.com/evil"), nil
		})
		rec := e.do(http.MethodGet, articleTarget("https://mp.weixin.qq.com/s/test"), nil)
		if rec.Code != http.StatusBadGateway {
			t.Fatalf("期望 502，实际 %d: %s", rec.Code, rec.Body.String())
		}
		if !strings.Contains(rec.Body.String(), "文章跳转到了不受支持的地址") {
			t.Errorf("502 文案不符: %s", rec.Body.String())
		}
	})

	t.Run("超过 3 次重定向返回 502", func(t *testing.T) {
		e := newEnv(t, func(r *http.Request) (*http.Response, error) {
			return fakeResp(http.StatusFound, "", "https://mp.weixin.qq.com/s/next"), nil
		})
		rec := e.do(http.MethodGet, articleTarget("https://mp.weixin.qq.com/s/test"), nil)
		if rec.Code != http.StatusBadGateway {
			t.Fatalf("期望 502，实际 %d: %s", rec.Code, rec.Body.String())
		}
		if !strings.Contains(rec.Body.String(), "文章跳转次数过多，抓取失败") {
			t.Errorf("502 文案不符: %s", rec.Body.String())
		}
	})

	t.Run("微信验证拦截页返回 422", func(t *testing.T) {
		e := newEnv(t, func(r *http.Request) (*http.Response, error) {
			return fakeResp(http.StatusOK, `<html><body><p>环境异常，请完成验证</p></body></html>`, ""), nil
		})
		rec := e.do(http.MethodGet, articleTarget("https://mp.weixin.qq.com/s/test"), nil)
		if rec.Code != http.StatusUnprocessableEntity {
			t.Fatalf("期望 422，实际 %d: %s", rec.Code, rec.Body.String())
		}
		if !strings.Contains(rec.Body.String(), "微信要求验证，请改用墨排采集器导入") {
			t.Errorf("422 文案不符: %s", rec.Body.String())
		}
	})

	t.Run("超过 10MB 返回 502", func(t *testing.T) {
		huge := strings.Repeat("a", maxArticleBytes+1)
		e := newEnv(t, func(r *http.Request) (*http.Response, error) {
			return fakeResp(http.StatusOK, huge, ""), nil
		})
		rec := e.do(http.MethodGet, articleTarget("https://mp.weixin.qq.com/s/test"), nil)
		if rec.Code != http.StatusBadGateway {
			t.Fatalf("期望 502，实际 %d: %s", rec.Code, rec.Body.String())
		}
		if !strings.Contains(rec.Body.String(), "文章过大，抓取失败") {
			t.Errorf("502 文案不符: %s", rec.Body.String())
		}
	})

	t.Run("上游非 2xx 返回 502", func(t *testing.T) {
		e := newEnv(t, func(r *http.Request) (*http.Response, error) {
			return fakeResp(http.StatusForbidden, "", ""), nil
		})
		rec := e.do(http.MethodGet, articleTarget("https://mp.weixin.qq.com/s/test"), nil)
		if rec.Code != http.StatusBadGateway {
			t.Fatalf("期望 502，实际 %d", rec.Code)
		}
		if !strings.Contains(rec.Body.String(), "微信返回异常状态（HTTP 403）") {
			t.Errorf("502 文案不符: %s", rec.Body.String())
		}
	})
}
