# syntax=docker/dockerfile:1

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

# 静态产物
COPY --from=builder /app/dist/ /usr/share/nginx/html/

# 自定义 nginx 配置（gzip + 缓存 + SPA 回退）
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80
