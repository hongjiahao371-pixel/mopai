# ---------- 构建阶段 ----------
FROM node:20-alpine AS builder
WORKDIR /app

# 先装依赖（利用层缓存：仅 package*.json 变化才重装）
COPY package.json package-lock.json ./
RUN npm ci

# 再拷源码并构建（产物在 dist/）
COPY . .
RUN npm run build

# ---------- 运行阶段 ----------
FROM nginx:alpine

# node 跑抓取代理（nginx 反代 /api/ 到它）
RUN apk add --no-cache nodejs

# 静态产物
COPY --from=builder /app/dist/ /usr/share/nginx/html/

# 抓取代理 + 双进程入口
COPY server/ /app/server/
COPY docker-entrypoint.sh /app/docker-entrypoint.sh
RUN chmod +x /app/docker-entrypoint.sh

# 自定义 nginx 配置（gzip + 缓存 + SPA 回退 + /api/ 反代）
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf

ENTRYPOINT ["/app/docker-entrypoint.sh"]
EXPOSE 80
