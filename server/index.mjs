// 生产代理进程：Docker 容器内 nginx 把 /api/ 反代到 127.0.0.1:8787
import { createServer } from 'node:http'
import { handleArticleFetch } from './handler.mjs'

const PORT = Number(process.env.MOPAI_PROXY_PORT ?? 8787)
const VERSION = process.env.MOPAI_VERSION ?? '1.0.1'

createServer((req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname
  if (req.method === 'GET' && path === '/api/health') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ ok: true, app: 'mopai', version: VERSION }))
    return
  }
  if (req.method === 'GET' && path === '/api/article') {
    handleArticleFetch(req, res)
    return
  }
  res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify({ error: 'not found' }))
}).listen(PORT, '127.0.0.1', () => {
  console.log(`[mopai proxy] listening on http://127.0.0.1:${PORT}`)
})
