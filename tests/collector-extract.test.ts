import { readFileSync } from 'node:fs'
import path from 'node:path'
import { JSDOM } from 'jsdom'
import { describe, expect, it } from 'vitest'

const extractor = readFileSync(path.resolve('collector/extract.js'), 'utf8')

describe('collector DOM extractor', () => {
  it('从真实页面 DOM 采集正文并清理可执行内容', () => {
    const dom = new JSDOM(
      `<!doctype html><html><head><meta property="og:title" content="测试文章"></head><body>
        <strong id="js_name">测试公众号</strong>
        <div id="js_content" style="font-size:15px;line-height:1.8">
          <section style="border-left:3px solid #0066cc" onclick="bad()">
            <img data-src="https://mmbiz.qpic.cn/test.jpg" onerror="bad()">
            <p style="color:#243447">正文</p><script>bad()</script>
          </section>
        </div>
      </body></html>`,
      { url: 'https://mp.weixin.qq.com/s/test', runScripts: 'outside-only' },
    )

    const result = dom.window.eval(extractor)
    expect(result).toMatchObject({
      ok: true,
      type: 'mopai-article',
      version: 1,
      title: '测试文章',
      author: '测试公众号',
      sourceUrl: 'https://mp.weixin.qq.com/s/test',
    })
    expect(result.html).toContain('id="js_content"')
    expect(result.html).toContain('src="https://mmbiz.qpic.cn/test.jpg"')
    expect(result.html).not.toContain('onclick=')
    expect(result.html).not.toContain('onerror=')
    expect(result.html).not.toContain('<script')
  })
})
