import { describe, expect, it } from 'vitest'
import { htmlToPlainText, prepareWeChatClipboardHtml, wrapClipboardHtml } from '@/lib/clipboard'

describe('wechat clipboard html', () => {
  it('只保留公众号粘贴需要的内联样式和安全属性', () => {
    const html =
      '<section id="preview" class="card" data-x="1" style="margin:0;color:#333;box-shadow:0 1px 2px #000">' +
      '<style>.x{color:red}</style><p class="x" style="font-size:16px;line-height:1.8">正文</p>' +
      '<a href="https://mp.weixin.qq.com/s/test" onclick="bad()" style="color:#07c160;text-decoration:underline">链接</a>' +
      '</section>'

    const out = prepareWeChatClipboardHtml(html)
    expect(out).toContain('style="margin: 0px; color: rgb(51, 51, 51)"')
    expect(out).toContain('style="font-size: 16px; line-height: 1.8"')
    expect(out).toContain('href="https://mp.weixin.qq.com/s/test"')
    expect(out).not.toContain('class=')
    expect(out).not.toContain('data-x')
    expect(out).not.toContain('onclick')
    expect(out).not.toContain('box-shadow')
    expect(out).not.toContain('<style>')
  })

  it('写入剪贴板的 HTML 带 StartFragment 标记', () => {
    const out = wrapClipboardHtml('<p style="font-size:16px">正文</p>')
    expect(out).toContain('<!--StartFragment-->')
    expect(out).toContain('<!--EndFragment-->')
    expect(out).toContain('<meta charset="utf-8">')
  })

  it('text/plain 兜底使用渲染后的正文文本', () => {
    const text = htmlToPlainText(
      '<section><h2 style="font-size:18px">标题</h2><p>第一段<strong>重点</strong></p><p><img alt="配图" src="x"></p></section>',
    )
    expect(text).toBe('标题\n第一段重点\n[配图]')
  })
})
