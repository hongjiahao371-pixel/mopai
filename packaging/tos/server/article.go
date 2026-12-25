package main

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const (
	allowedArticleHost = "mp.weixin.qq.com"
	maxArticleBytes    = 10 * 1024 * 1024
	maxArticleRedirect = 3
	articleTimeout     = 10 * time.Second

	articleUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36"
)

var (
	errInvalidArticleURL    = errors.New("unsupported article url")
	errTooManyRedirects     = errors.New("too many redirects")
	errUnsupportedRedirect  = errors.New("redirected to unsupported address")
	errArticleTooLarge      = errors.New("article too large")
)

var articleContentPatterns = []*regexp.Regexp{
	regexp.MustCompile(`(?i)\bid\s*=\s*["']js_content["']`),
	regexp.MustCompile(`(?i)\bclass\s*=\s*["'][^"']*\brich_media_content\b`),
	regexp.MustCompile(`(?i)\bdata-role\s*=\s*["']outer["']`),
}

var wechatBlockedPattern = regexp.MustCompile(
	`(?i)访问过于频繁|环境异常|请在微信客户端打开|security[_-]?verify|wappoc_appmsgcaptcha|verify_msg`,
)

var (
	metaTagPattern = regexp.MustCompile(`(?is)<meta\b[^>]*>`)
	attrPattern    = regexp.MustCompile(`([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')`)
)

// ArticleProxy 复刻 server/handler.mjs 的文章抓取逻辑。
//
// Transport 与 AllowedHost 仅供单元测试注入，生产默认值严格限定 mp.weixin.qq.com。
type ArticleProxy struct {
	Transport    http.RoundTripper
	AllowedHost  string
	MaxBytes     int64
	MaxRedirects int
	Timeout      time.Duration
}

// NewArticleProxy 返回生产配置：严格只允许 mp.weixin.qq.com。
func NewArticleProxy() *ArticleProxy {
	return &ArticleProxy{
		MaxBytes:     maxArticleBytes,
		MaxRedirects: maxArticleRedirect,
		Timeout:      articleTimeout,
	}
}

func (p *ArticleProxy) allowedHost() string {
	if p != nil && p.AllowedHost != "" {
		return p.AllowedHost
	}
	return allowedArticleHost
}

func (p *ArticleProxy) maxBytes() int64 {
	if p != nil && p.MaxBytes > 0 {
		return p.MaxBytes
	}
	return maxArticleBytes
}

func (p *ArticleProxy) maxRedirects() int {
	if p != nil && p.MaxRedirects >= 0 && p.MaxRedirects != 0 {
		return p.MaxRedirects
	}
	return maxArticleRedirect
}

func (p *ArticleProxy) timeout() time.Duration {
	if p != nil && p.Timeout > 0 {
		return p.Timeout
	}
	return articleTimeout
}

func (p *ArticleProxy) transport() http.RoundTripper {
	if p != nil && p.Transport != nil {
		return p.Transport
	}
	return http.DefaultTransport
}

func (p *ArticleProxy) validate(u *url.URL) (*url.URL, error) {
	if u == nil {
		return nil, errInvalidArticleURL
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return nil, errInvalidArticleURL
	}
	if !strings.EqualFold(u.Hostname(), p.allowedHost()) {
		return nil, errInvalidArticleURL
	}
	// 仅允许默认端口：显式带端口一律拒绝，避免绕过域名限制。
	if port := u.Port(); port != "" && port != "80" && port != "443" {
		return nil, errInvalidArticleURL
	}
	return u, nil
}

// ValidateArticleURL 校验文章链接：仅 http/https、仅 mp.weixin.qq.com、仅默认端口。
func ValidateArticleURL(raw string) (*url.URL, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return nil, errInvalidArticleURL
	}
	return (&ArticleProxy{}).validate(u)
}

// InspectArticleHTML 判断抓到的 HTML 是否为正常正文。
func InspectArticleHTML(html string) (bool, string) {
	for _, re := range articleContentPatterns {
		if re.MatchString(html) {
			return true, ""
		}
	}
	if wechatBlockedPattern.MatchString(html) {
		return false, "微信要求验证，请改用墨排采集器导入"
	}
	return false, "没有找到文章正文，链接可能已失效"
}

// readMeta 从 <meta> 标签中按属性名/属性值取出 content。
func readMeta(html, key, value string) string {
	for _, tag := range metaTagPattern.FindAllString(html, -1) {
		attrs := make(map[string]string, 4)
		for _, m := range attrPattern.FindAllStringSubmatch(tag, -1) {
			name := strings.ToLower(m[1])
			val := m[2]
			if m[3] != "" {
				val = m[3]
			}
			attrs[name] = val
		}
		if attrs[key] == value {
			return attrs["content"]
		}
	}
	return ""
}

type articlePayload struct {
	Title  string `json:"title"`
	Author string `json:"author"`
	HTML   string `json:"html"`
}

// Handle 处理 GET /api/article。
func (p *ArticleProxy) Handle(w http.ResponseWriter, r *http.Request, store *AuthStore) {
	if !store.Authenticated(r) {
		writeJSON(w, http.StatusUnauthorized, errorPayload{Error: "请先登录墨排"})
		return
	}
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, errorPayload{Error: "不支持的请求方法"})
		return
	}

	target, err := p.validate(mustParseURL(r.URL.Query().Get("url")))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, errorPayload{Error: "仅支持 mp.weixin.qq.com 的文章链接"})
		return
	}

	client := &http.Client{
		Timeout:   p.timeout(),
		Transport: p.transport(),
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) > p.maxRedirects() {
				return errTooManyRedirects
			}
			if _, err := p.validate(req.URL); err != nil {
				return errUnsupportedRedirect
			}
			return nil
		},
	}

	req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, target.String(), nil)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, errorPayload{Error: "仅支持 mp.weixin.qq.com 的文章链接"})
		return
	}
	req.Header.Set("User-Agent", articleUserAgent)
	req.Header.Set("Accept", "text/html,application/xhtml+xml")
	req.Header.Set("Accept-Language", "zh-CN,zh;q=0.9")
	req.Header.Set("Accept-Encoding", "identity")

	resp, err := client.Do(req)
	if err != nil {
		if resp != nil && resp.Body != nil {
			resp.Body.Close()
		}
		switch {
		case errors.Is(err, errTooManyRedirects):
			writeJSON(w, http.StatusBadGateway, errorPayload{Error: "文章跳转次数过多，抓取失败"})
		case errors.Is(err, errUnsupportedRedirect):
			writeJSON(w, http.StatusBadGateway, errorPayload{Error: "文章跳转到了不受支持的地址"})
		case isTimeoutError(err):
			writeJSON(w, http.StatusGatewayTimeout, errorPayload{Error: "抓取超时，请稍后重试"})
		default:
			writeJSON(w, http.StatusBadGateway, errorPayload{Error: "抓取失败，请检查链接或稍后重试"})
		}
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 1<<16))
		status := "未知"
		if resp.StatusCode != 0 {
			status = strconv.Itoa(resp.StatusCode)
		}
		writeJSON(w, http.StatusBadGateway, errorPayload{
			Error: "微信返回异常状态（HTTP " + status + "）",
		})
		return
	}

	limit := p.maxBytes()
	body, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil {
		writeJSON(w, http.StatusBadGateway, errorPayload{Error: "读取文章失败，请稍后重试"})
		return
	}
	if int64(len(body)) > limit {
		writeJSON(w, http.StatusBadGateway, errorPayload{Error: "文章过大，抓取失败"})
		return
	}

	html := string(body)
	if ok, msg := InspectArticleHTML(html); !ok {
		writeJSON(w, http.StatusUnprocessableEntity, errorPayload{Error: msg})
		return
	}

	writeJSON(w, http.StatusOK, articlePayload{
		Title:  readMeta(html, "property", "og:title"),
		Author: readMeta(html, "name", "author"),
		HTML:   html,
	})
}

func mustParseURL(raw string) *url.URL {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return nil
	}
	return u
}

func isTimeoutError(err error) bool {
	var netErr net.Error
	if errors.As(err, &netErr) && netErr.Timeout() {
		return true
	}
	if errors.Is(err, context.DeadlineExceeded) || errors.Is(err, os.ErrDeadlineExceeded) {
		return true
	}
	return strings.Contains(err.Error(), "Client.Timeout")
}
