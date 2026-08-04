FROM nginx:alpine

# 静态产物（npm run build 生成的 dist/）
COPY dist/ /usr/share/nginx/html/

# 自定义 nginx 配置（gzip + 缓存 + SPA 回退）
COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80
