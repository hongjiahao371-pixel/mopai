import { describe, expect, it } from 'vitest'
import { COLLECTOR_PREFIX, parseCollectorText } from '@/lib/articlecollector'

describe('article collector protocol', () => {
  it('解析采集器写入的文章 HTML', () => {
    const text =
      COLLECTOR_PREFIX +
      JSON.stringify({
        type: 'mopai-article',
        version: 1,
        title: '示例文章',
        author: '墨排',
        sourceUrl: 'https://mp.weixin.qq.com/s/test',
        html: '<div id="js_content"><p style="color:#123456">正文</p></div>',
      })

    expect(parseCollectorText(text)).toEqual({
      title: '示例文章',
      author: '墨排',
      html: '<div id="js_content"><p style="color:#123456">正文</p></div>',
    })
  })

  it('拒绝普通剪贴板文本和未知协议版本', () => {
    expect(() => parseCollectorText('普通文本')).toThrow('没有墨排采集结果')
    expect(() =>
      parseCollectorText(
        COLLECTOR_PREFIX +
          JSON.stringify({ type: 'mopai-article', version: 2, html: '<div id="js_content" />' }),
      ),
    ).toThrow('无法识别采集结果')
  })
})
