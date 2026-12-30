#!/bin/sh
set -e

# 抓取与健康检查代理后台启动，nginx 把 /api/ 反代到 127.0.0.1:8787
node /app/server/index.mjs &
NODE_PID=$!

nginx -g 'daemon off;' &
NGINX_PID=$!

STOPPING=0
cleanup() {
  STOPPING=1
  kill -TERM "$NGINX_PID" "$NODE_PID" 2>/dev/null || true
  wait "$NGINX_PID" "$NODE_PID" 2>/dev/null || true
}
trap 'cleanup; exit 0' INT TERM

while kill -0 "$NODE_PID" 2>/dev/null && kill -0 "$NGINX_PID" 2>/dev/null; do
  sleep 1
done

if [ "$STOPPING" -eq 0 ]; then
  echo "[mopai] a child process exited unexpectedly, shutting down" >&2
  cleanup
  exit 1
fi
