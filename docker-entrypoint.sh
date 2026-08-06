#!/bin/sh
set -e
# 抓取代理后台启动，nginx 把 /api/ 反代到 127.0.0.1:8787
node /app/server/index.mjs &
exec nginx -g 'daemon off;'
