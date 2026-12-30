# ---------- 构建阶段 ----------
FROM node:24-alpine AS builder
WORKDIR /app

# 先装依赖（利用层缓存：仅 package*.json 变化才重装）
COPY package.json package-lock.json ./
RUN npm ci

# 再拷源码并构建（产物在 dist/）
COPY . .
RUN npm run build

# ---------- 运行阶段 ----------
FROM nginx:1.27-alpine

# 安全更新 + node 跑抓取代理 + curl 供健康检查
RUN apk upgrade --no-cache \
    && apk add --no-cache nodejs curl \
    && rm -rf /var/cache/apk/*

# 使用非特权用户 1000:1000（与铁威马 TOS 7 Docker 规范一致）
RUN addgroup -g 1000 -S mopai 2>/dev/null || true \
    && adduser -u 1000 -S -D -H -G mopai mopai 2>/dev/null || true

# 最小化 nginx 主配置（非 root 运行：pid 与临时目录均指向 /tmp，日志直出 stdout/stderr）
RUN printf '%s\n' \
  'worker_processes auto;' \
  'pid /tmp/nginx.pid;' \
  'error_log /dev/stderr notice;' \
  'events {' \
  '    worker_connections 512;' \
  '}' \
  'http {' \
  '    include /etc/nginx/mime.types;' \
  '    default_type application/octet-stream;' \
  '    server_tokens off;' \
  '    sendfile on;' \
  '    keepalive_timeout 65;' \
  '    access_log /dev/stdout;' \
  '    client_body_temp_path /tmp/client_temp;' \
  '    proxy_temp_path /tmp/proxy_temp;' \
  '    fastcgi_temp_path /tmp/fastcgi_temp;' \
  '    uwsgi_temp_path /tmp/uwsgi_temp;' \
  '    scgi_temp_path /tmp/scgi_temp;' \
  '    include /etc/nginx/conf.d/*.conf;' \
  '}' \
  > /etc/nginx/nginx.conf

# 静态产物
COPY --from=builder /app/dist/ /usr/share/nginx/html/

# 抓取代理 + 双进程入口 + 站点配置
COPY server/ /app/server/
COPY docker-entrypoint.sh /app/docker-entrypoint.sh
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf

# 最小化文件权限：程序与静态文件只读（移除组/其他写权限），/data 归 1000:1000
RUN mkdir -p /data \
    && chown -R 1000:1000 /app /data /usr/share/nginx/html /etc/nginx/conf.d \
    && find /app /usr/share/nginx/html /etc/nginx/conf.d -type d -exec chmod 755 {} + \
    && find /app /usr/share/nginx/html /etc/nginx/conf.d -type f -exec chmod 644 {} + \
    && chmod 755 /app/docker-entrypoint.sh \
    && chmod 644 /etc/nginx/nginx.conf \
    && chmod 750 /data

USER 1000:1000

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=10s --start-period=10s --retries=3 \
  CMD curl -sf http://127.0.0.1:8080/api/health || exit 1

ENTRYPOINT ["/app/docker-entrypoint.sh"]
