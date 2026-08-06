# 静态产物 + node 抓取代理（「从公众号链接导入排版」需要 /api/ 反代）。dist/ 在本机 npm run build 生成。
FROM nginx:alpine

# node 跑抓取代理（nginx 反代 /api/ 到它）
RUN apk add --no-cache nodejs

# 静态产物
COPY dist/ /usr/share/nginx/html/

# 抓取代理 + 双进程入口
COPY server/ /app/server/
COPY docker-entrypoint.sh /app/docker-entrypoint.sh
RUN chmod +x /app/docker-entrypoint.sh

# 自定义 nginx 配置（gzip + 缓存 + SPA 回退 + /api/ 反代）
COPY nginx.conf /etc/nginx/conf.d/default.conf

ENTRYPOINT ["/app/docker-entrypoint.sh"]
EXPOSE 80
