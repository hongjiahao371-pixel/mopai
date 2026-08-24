import { describe, expect, it } from 'vitest'
import { inspectArticleHtml, validateArticleUrl } from '../server/handler.mjs'

describe('article proxy validation', () => {
  it('只允许微信文章域名', () => {
    expect(validateArticleUrl('https://mp.weixin.qq.com/s/test')?.hostname).toBe('mp.weixin.qq.com')
    expect(validateArticleUrl('javascript:alert(1)')).toBeNull()
    expect(validateArticleUrl('https://mp.weixin.qq.com.evil.example/s/test')).toBeNull()
    expect(validateArticleUrl('https://example.com/?next=mp.weixin.qq.com')).toBeNull()
  })

  it('识别正文和微信验证页面', () => {
    expect(inspectArticleHtml('<div id="js_content"><p>正文</p></div>')).toEqual({ ok: true })
    expect(inspectArticleHtml('<main><p>环境异常，请完成验证</p></main>')).toEqual({
      ok: false,
      error: '微信要求验证，请改用墨排采集器导入',
    })
    expect(inspectArticleHtml('<main><p>not found</p></main>')).toEqual({
      ok: false,
      error: '没有找到文章正文，链接可能已失效',
    })
  })
})
