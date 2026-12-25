// mopai-tos —— 墨排公众号排版的 TerraMaster TOS 7 原生服务端。
//
// 纯标准库、零 CGO、零第三方依赖，静态编译后可同时服务 x86_64 与 aarch64。
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"
)

const (
	appID      = "mopai"
	appVersion = "1.0.0"

	defaultAddr    = "0.0.0.0:8310"
	defaultSiteDir = "/usr/local/mopai/site"
	defaultDataDir = "/usr/local/mopai/data"
)

// envOr 读取环境变量，空白值视为未设置并回落到默认值。
func envOr(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

// buildHandler 组装完整路由。所有请求统一附加安全响应头。
//
// 这里刻意不使用 http.ServeMux：ServeMux 会先对路径做 clean 并对 `..` 发起 301，
// 使「禁止目录穿越」退化成一次跳转。直接按原始 r.URL.Path 分发，鉴权网关才能
// 对任何含 `..` 段的路径直接返回 404。
func buildHandler(store *AuthStore, proxy *ArticleProxy, siteDir string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		setSecurityHeaders(w)

		switch r.URL.Path {
		case "/api/health":
			handleHealth(w, r, store)
		case "/api/auth/state":
			handleAuthState(w, r, store)
		case "/api/auth/setup":
			handleAuthSetup(w, r, store)
		case "/api/auth/login":
			handleAuthLogin(w, r, store)
		case "/api/auth/logout":
			handleAuthLogout(w, r, store)
		case "/api/article":
			proxy.Handle(w, r, store)
		default:
			if strings.HasPrefix(r.URL.Path, "/api/") {
				writeJSON(w, http.StatusNotFound, errorPayload{Error: "接口不存在"})
				return
			}
			serveGateway(w, r, store, siteDir)
		}
	})
}

func setSecurityHeaders(w http.ResponseWriter) {
	h := w.Header()
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Referrer-Policy", "no-referrer")
}

func main() {
	versionFlag := flag.Bool("version", false, "打印版本号并退出")
	flag.Parse()
	if *versionFlag {
		fmt.Printf("mopai-tos %s\n", appVersion)
		return
	}

	addr := envOr("MOPAI_ADDR", defaultAddr)
	siteDir := envOr("MOPAI_SITE_DIR", defaultSiteDir)
	dataDir := envOr("MOPAI_DATA_DIR", defaultDataDir)

	store, err := NewAuthStore(dataDir)
	if err != nil {
		log.Fatalf("mopai-tos: 初始化鉴权存储失败: %v", err)
	}
	proxy := NewArticleProxy()

	srv := &http.Server{
		Handler:           buildHandler(store, proxy, siteDir),
		ReadHeaderTimeout: 15 * time.Second,
		ReadTimeout:       60 * time.Second,
		WriteTimeout:      120 * time.Second,
		IdleTimeout:       120 * time.Second,
	}

	ln, err := net.Listen("tcp", addr)
	if err != nil {
		log.Fatalf("mopai-tos: 监听 %s 失败: %v", addr, err)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	go func() {
		<-ctx.Done()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := srv.Shutdown(shutdownCtx); err != nil {
			log.Printf("mopai-tos: 优雅关闭出错: %v", err)
		}
	}()

	log.Printf("mopai-tos %s 已启动 addr=%s site=%s data=%s", appVersion, addr, siteDir, dataDir)
	if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatalf("mopai-tos: 服务异常退出: %v", err)
	}
	log.Printf("mopai-tos: 已停止")
}
