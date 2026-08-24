// 共享的文章抓取 handler：dev 的 Vite 中间件和生产代理都复用它。
import { request as httpsRequest } from 'node:https'
import { request as httpRequest } from 'node:http'

const ALLOWED_HOST = 'mp.weixin.qq.com'
const MAX_BYTES = 10 * 1024 * 1024
const MAX_REDIRECTS = 3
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

export function inspectArticleHtml(html) {
  const hasContent =
    /\bid\s*=\s*["']js_content["']/i.test(html) ||
    /\bclass\s*=\s*["'][^"']*\brich_media_content\b/i.test(html) ||
    /\bdata-role\s*=\s*["']outer["']/i.test(html)
  if (hasContent) return { ok: true }

  const looksBlocked =
    /访问过于频繁|环境异常|请在微信客户端打开|security[_-]?verify|wappoc_appmsgcaptcha|verify_msg/i.test(
      html,
    )
  return {
    ok: false,
    error: looksBlocked
      ? '微信要求验证，请改用墨排采集器导入'
      : '没有找到文章正文，链接可能已失效',
  }
}

function readMeta(html, key, value) {
  const tags = html.match(/<meta\b[^>]*>/gi) ?? []
  for (const tag of tags) {
    const attrs = new Map()
    for (const match of tag.matchAll(/([\w:-]+)\s*=\s*(["'])(.*?)\2/g)) {
      attrs.set(match[1].toLowerCase(), match[3])
    }
    if (attrs.get(key) === value) return attrs.get('content') ?? ''
  }
  return ''
}

function sendJson(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(value))
}

export function handleArticleFetch(req, res) {
  const params = new URL(req.url, 'http://localhost').searchParams
  const u = validateArticleUrl(params.get('url') ?? '')
  if (!u) {
    sendJson(res, 400, { error: '仅支持 mp.weixin.qq.com 的文章链接' })
    return
  }

  let settled = false
  const finish = (status, value) => {
    if (settled || res.headersSent) return
    settled = true
    sendJson(res, status, value)
  }

  const fetchUrl = (target, redirects) => {
    const doRequest = target.protocol === 'http:' ? httpRequest : httpsRequest
    const upstream = doRequest(
      target,
      {
        method: 'GET',
        headers: {
          'user-agent': UA,
          accept: 'text/html,application/xhtml+xml',
          'accept-language': 'zh-CN,zh;q=0.9',
          'accept-encoding': 'identity',
        },
        timeout: TIMEOUT_MS,
      },
      (response) => {
        const status = response.statusCode ?? 0
        if (status >= 300 && status < 400 && response.headers.location) {
          response.resume()
          if (redirects >= MAX_REDIRECTS) {
            finish(502, { error: '文章跳转次数过多，抓取失败' })
            return
          }
          let next = null
          try {
            next = validateArticleUrl(new URL(response.headers.location, target).href)
          } catch {
            // 交给下面的统一错误提示
          }
          if (!next) {
            finish(502, { error: '文章跳转到了不受支持的地址' })
            return
          }
          fetchUrl(next, redirects + 1)
          return
        }

        if (status < 200 || status >= 300) {
          response.resume()
          finish(502, { error: `微信返回异常状态（HTTP ${status || '未知'}）` })
          return
        }

        const chunks = []
        let total = 0
        response.on('data', (chunk) => {
          if (settled) return
          total += chunk.length
          if (total > MAX_BYTES) {
            response.destroy()
            finish(502, { error: '文章过大，抓取失败' })
            return
          }
          chunks.push(chunk)
        })
        response.on('end', () => {
          if (settled) return
          const html = Buffer.concat(chunks).toString('utf-8')
          const inspection = inspectArticleHtml(html)
          if (!inspection.ok) {
            finish(422, { error: inspection.error })
            return
          }
          finish(200, {
            title: readMeta(html, 'property', 'og:title'),
            author: readMeta(html, 'name', 'author'),
            html,
          })
        })
        response.on('error', () => finish(502, { error: '读取文章失败，请稍后重试' }))
      },
    )

    upstream.on('timeout', () => {
      upstream.destroy()
      finish(504, { error: '抓取超时，请稍后重试' })
    })
    upstream.on('error', () => finish(502, { error: '抓取失败，请检查链接或稍后重试' }))
    upstream.end()
  }

  fetchUrl(u, 0)
}
