// 共享的文章抓取 handler：dev 的 Vite 中间件和生产代理都复用它，避免两套实现。
// 只做一件事：校验链接是指定域名、抓回全文 HTML。正文解析全在浏览器端。
import { request as httpsRequest } from 'node:https'
import { request as httpRequest } from 'node:http'

const ALLOWED_HOST = 'mp.weixin.qq.com'
const MAX_BYTES = 10 * 1024 * 1024 // 10MB，超出即视为异常
const TIMEOUT_MS = 10_000
const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36'

export function validateArticleUrl(raw) {
  try {
    const u = new URL(raw)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    if (u.hostname !== ALLOWED_HOST) return null
    return u
  } catch {
    return null
  }
}

export function handleArticleFetch(req, res) {
  const params = new URL(req.url, 'http://localhost').searchParams
  const rawUrl = params.get('url') ?? ''
  const u = validateArticleUrl(rawUrl)
  if (!u) {
    res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ error: '仅支持 mp.weixin.qq.com 的文章链接' }))
    return
  }

  const doRequest = u.protocol === 'http:' ? httpRequest : httpsRequest
  const r = doRequest(
    u,
    {
      method: 'GET',
      headers: {
        'user-agent': UA,
        accept: 'text/html,application/xhtml+xml',
        'accept-language': 'zh-CN,zh;q=0.9',
      },
      timeout: TIMEOUT_MS,
    },
    (up) => {
      const chunks = []
      let total = 0
      up.on('data', (c) => {
        total += c.length
        if (total > MAX_BYTES) {
          up.destroy()
          r.destroy()
          if (!res.headersSent) {
            res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' })
            res.end(JSON.stringify({ error: '文章过大，抓取失败' }))
          }
          return
        }
        chunks.push(c)
      })
      up.on('end', () => {
        const html = Buffer.concat(chunks).toString('utf-8')
        const title = (html.match(/<meta property="og:title" content="([^"]*)"/) ?? [])[1] ?? ''
        const author = (html.match(/<meta name="author" content="([^"]*)"/) ?? [])[1] ?? ''
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ title, author, html }))
      })
    },
  )

  r.on('timeout', () => {
    r.destroy()
    if (!res.headersSent) {
      res.writeHead(504, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ error: '抓取超时，请稍后重试' }))
    }
  })
  r.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ error: '抓取失败，请检查链接或稍后重试' }))
    }
  })
  r.end()
}
