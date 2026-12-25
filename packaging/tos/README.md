# 墨排公众号排版 · TerraMaster TOS 7 原生应用包

墨排（Mopai）是一款**本地优先**的 Markdown → 微信公众号排版工作台。本目录（`packaging/tos/`）是它的
铁威马 TOS 7 原生单包 `.deb` 打包工程，产出 `mopai_x86_64.deb` 与 `mopai_aarch64.deb` 双架构安装包。

## 1. 产品说明

- 内置 8 套精选排版风格与自定义换色预设（默认主题为「经典绿」，另有「国风朱砂」「商务蓝」等）。
- 所见即所得实时预览，中英文自动盘古留白。
- Word（`.docx`）图文一键拖入解析。
- 粘贴公众号文章链接反推排版样式（服务端 `/api/article` 受口令保护，严格只允许 `mp.weixin.qq.com`）。
- 三种剪贴板复制策略 + 配图打包导出。
- 随包附带 `mopai-collector.zip`（墨排采集器），可在应用内直接下载。

**文稿与配图只保存在你的浏览器本地**，服务端不存储任何文章内容。

## 2. 首次使用：设置访问口令

首次打开 `http://<NAS IP>:8310/` 会看到水墨风初始化页：

1. 在「首次使用 · 设置访问口令」中设置一个 8–128 位的访问口令。
2. 提交后自动登录并进入墨排主界面；**同一浏览器 30 天内免重复登录**（HMAC-SHA256 签名 Cookie `mopai_sess`）。

安全实现要点：

| 项目 | 实现 |
| --- | --- |
| 口令存储 | 随机 16 字节 salt + SHA-256 迭代 100,000 次派生的 hex 摘要，**绝不保存明文** |
| 比对方式 | `crypto/subtle.ConstantTimeCompare` 常量时间比对 |
| 落盘权限 | `${MOPAI_DATA_DIR}/auth.json`，目录 `0700`、文件 `0600`，临时文件 + `rename` 原子写入 |
| 登录限流 | 基于真实客户端 IP，1 分钟内连续失败 ≥ 10 次返回 `429`（不信任 `X-Forwarded-For`） |
| 默认口令 | **不存在任何硬编码默认密码**，未初始化时无法登录 |

忘记口令时：在 NAS 上删除 `/usr/local/mopai/data/auth.json` 后刷新页面即可重新设置。
升级与普通 `remove` **不会**删除 `data/`，口令保留；仅 `purge` 才清理。

## 3. TOS 7 §12.9.6 运行时文件清单

| 路径 | 权限 | 说明 |
| --- | --- | --- |
| `/usr/local/mopai/` | `0755` | 应用根目录 |
| `/usr/local/mopai/config.ini` | `0644` | TOS 应用元数据（JSON，`open_path=true`，无 `type` 字段） |
| `/usr/local/mopai/mopai.lang` | `0644` | 26 个语言节的名称与描述 |
| `/usr/local/mopai/mopai.env` | `0644` | 运行环境变量（地址、站点目录、数据目录、时区） |
| `/usr/local/mopai/images/icons/mopai.svg` | `0644` | 应用图标（纯矢量，≤ 14 个标签） |
| `/usr/local/mopai/init.d/mopai.service` | `0644` | systemd 单元（TOS 安装时接管） |
| `/usr/local/mopai/bin/mopai` | `0755` | 零 CGO、零第三方依赖的静态 Go 服务端 |
| `/usr/local/mopai/webui.bz2` | `0644` | WebUI 模板占位包，仅用于通过 `TOSAppSelfTestingTool [F22]` 校验 |
| `/usr/local/mopai/site/` | `0755` | **真实的 Vite 构建前端**（`index.html`、`assets/*`、`mopai-collector.zip`） |
| `/usr/local/mopai/data/` | `0700` | 持久化数据（`auth.json`），升级保留 |
| `/usr/local/mopai/logs/` | `0750` | 运行日志目录 |

> `postinst` **刻意不**把 `webui.bz2` 解压覆盖到 `site/` —— `site/` 里已经是打包进来的真实墨排前端。

## 4. 构建

```bash
# 1) 前端
npm ci && npm test && npm run build

# 2) 服务端测试与交叉编译
cd packaging/tos/server
go test -race ./... && go vet ./...
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -ldflags "-s -w" -o /tmp/gobin/mopai-x86_64 .
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -ldflags "-s -w" -o /tmp/gobin/mopai-aarch64 .

# 3) 打包 + Chapter 16 校验
python3 packaging/tos/build_tos_deb.py \
  --platforms x86_64 aarch64 \
  --go-bin-dir /tmp/gobin \
  --site-dir dist \
  --out-dir dist/tos
```

产物：`dist/tos/mopai_x86_64.deb`、`dist/tos/mopai_aarch64.deb`、`dist/tos/SHA256SUMS`。
完整流程见 `.github/workflows/build-tos-deb.yml`。

## 5. 许可证

本打包工程与墨排服务端采用 **MIT 许可证**发布，详见仓库根目录 `LICENSE`。
