import { describe, it, expect } from 'vitest'
import { extractPreset, normalizeColor } from '@/lib/styleimport'
import { renderMarkdown } from '@/lib/md2html'

/**
 * 把一段 innerHTML 包进公众号正文容器 #js_content。
 * 解析器只认这个 id（公众号正文真正的挂载点）。
 */
function article(innerHtml: string): string {
  return `<!DOCTYPE html><html><body><div id="js_content">${innerHtml}</div></body></html>`
}

describe('normalizeColor', () => {
  it('解析 #hex 三位/六位', () => {
    expect(normalizeColor('#fff')).toBe('#ffffff')
    expect(normalizeColor('#D6336C')).toBe('#d6336c')
  })

  it('解析 rgb()/rgba()', () => {
    expect(normalizeColor('rgb(7, 193, 96)')).toBe('#07c160')
    expect(normalizeColor('rgba(7,193,96,0.5)')).toBe('#07c160')
  })

  it('拒绝无效值和占位词', () => {
    expect(normalizeColor('transparent')).toBeNull()
    expect(normalizeColor('inherit')).toBeNull()
    expect(normalizeColor('')).toBeNull()
    expect(normalizeColor('#zzz')).toBeNull()
  })
})

describe('extractPreset - 基础提取', () => {
  it('找不到 #js_content 返回 null', () => {
    expect(extractPreset('<html><body><div id="other">x</div></body></html>', 'x')).toBeNull()
  })

  it('从居中加粗大标题识别 h1=center', () => {
    const html = article(
      '<h1 style="text-align:center;font-size:22px;font-weight:bold">大标题</h1>' +
        '<p style="font-size:16px;line-height:1.8">正文</p>',
    )
    const out = extractPreset(html, '测试')
    expect(out).not.toBeNull()
    expect(out!.preset.layout.h1).toBe('center')
  })

  it('从上下双实线边框识别 h1=chapter', () => {
    const html = article(
      '<section style="border-top:1px solid #333;border-bottom:1px solid #333;padding:8px 0;text-align:center">章节</section>' +
        '<p style="font-size:16px">正文</p>',
    )
    const out = extractPreset(html, '测试')
    expect(out!.preset.layout.h1).toBe('chapter')
  })
})

describe('extractPreset - 排版骨架分类', () => {
  it('左竖条 + 圆角背景 → h2=badge', () => {
    // badge 标题需满足 isHeadingLike（带字号/字重），且背景可见强调色 + 圆角 + 内边距
    const html = article(
      '<p style="font-size:16px">正文</p>' +
        '<section style="background:#07c160;border-radius:4px;padding:4px 8px;color:#fff;font-size:16px;font-weight:bold">徽章标题</section>',
    )
    const out = extractPreset(html, '测试')
    expect(out!.preset.layout.h2).toBe('badge')
  })

  it('左侧粗边框 → h2=bar', () => {
    const html = article(
      '<p style="font-size:16px">正文</p>' +
        '<section style="border-left:4px solid #07c160;padding-left:8px;font-size:17px;font-weight:bold">竖条标题</section>',
    )
    const out = extractPreset(html, '测试')
    expect(out!.preset.layout.h2).toBe('bar')
  })

  it('下边框 → h2=underline', () => {
    const html = article(
      '<p style="font-size:16px">正文</p>' +
        '<section style="border-bottom:2px solid #07c160;padding-bottom:4px;font-size:17px;font-weight:bold">下划线标题</section>',
    )
    const out = extractPreset(html, '测试')
    expect(out!.preset.layout.h2).toBe('underline')
  })

  it('引用块浅底圆角 → quote=card', () => {
    const html = article(
      '<blockquote style="background:#f6f6f6;border-radius:6px;padding:12px">引用</blockquote>' +
        '<p style="font-size:16px">正文</p>',
    )
    const out = extractPreset(html, '测试')
    expect(out!.preset.layout.quote).toBe('card')
  })

  it('引用块左竖线 → quote=border', () => {
    const html = article(
      '<blockquote style="border-left:3px solid #07c160;padding:8px 12px">引用</blockquote>' +
        '<p style="font-size:16px">正文</p>',
    )
    const out = extractPreset(html, '测试')
    expect(out!.preset.layout.quote).toBe('border')
  })
})

/**
 * 以下是记忆里专门记录过的「启发式坑」，每条对应一个曾经踩过的边界。
 * 这些用例是回归保险：防止重构解析器时把当初的修复改回去。
 */
describe('extractPreset - 启发式坑（来自踩坑经验）', () => {
  it('sans-serif 不应误判为衬线（/serif/ 正则的陷阱）', () => {
    // 字体栈以 sans-serif 结尾，是黑体不是衬线
    const html = article(
      '<p style="font-size:16px;font-family:-apple-system,BlinkMacSystemFont,sans-serif">正文内容足够长</p>',
    )
    const out = extractPreset(html, '测试')
    expect(out!.preset.serif).toBe(false)
  })

  it('真正的衬线字体族识别为 serif', () => {
    const html = article(
      '<p style="font-size:16px;font-family:Songti SC,STSong,serif">正文内容足够长</p>',
    )
    const out = extractPreset(html, '测试')
    expect(out!.preset.serif).toBe(true)
  })

  it('加粗的微信默认红 #fa5151 不当作设计主色（无意识默认）', () => {
    // 全文只有 strong 上的 #fa5151（加粗红），这是微信编辑器默认，
    // 不算设计意图，不应被采纳为主色。无强调色时主色回退到正文字色。
    const html = article(
      '<p style="font-size:16px;color:#3f3f3f">正文<strong style="color:#fa5151">强调</strong>继续</p>',
    )
    const out = extractPreset(html, '测试')
    expect(out!.preset.primary).toBe('#3f3f3f')
  })

  it('同样的红色出现在标题边框上则算刻意设计，要采纳为主色', () => {
    // #fa5151 出现在 h1 底部边框 → 刻意设计，采纳为主色
    const html = article(
      '<h1 style="text-align:center;font-size:20px;font-weight:bold;border-bottom:2px solid #fa5151;padding-bottom:4px">标题</h1>' +
        '<p style="font-size:16px">正文段落</p>',
    )
    const out = extractPreset(html, '测试')
    expect(out!.preset.primary).toBe('#fa5151')
  })

  it('浅色底（#fff3e0 奶油 / #e3f2fd 淡蓝）不当作强调色', () => {
    // 编辑器默认浅底，lightness>=0.85 过滤掉
    const html = article(
      '<section style="background:#fff3e0;padding:8px"><p style="font-size:16px">正文</p></section>',
    )
    const out = extractPreset(html, '测试')
    // 没有可见强调色，回退默认主色
    expect(out!.preset.primary).toBe('#07c160')
  })

  it('strong 上的彩色强调分类为 strong=color（不被 isText 早退吃掉）', () => {
    // strong 不在 TEXT_TAGS 里，但排版骨架分类必须在 isText 早退之前处理
    const html = article(
      '<p style="font-size:16px">正文<strong style="color:#07c160">强调字</strong>继续</p>',
    )
    const out = extractPreset(html, '测试')
    expect(out!.preset.layout.strong).toBe('color')
  })

  it('letterSpacing:normal 是假信号，h1 居中要靠 fontSize+居中+加粗 判定', () => {
    // letter-spacing: normal 不该让 h2 误判为 center；
    // 这里 h1 满足 居中+加粗+大字号，应判 h1=center
    const html = article(
      '<h1 style="text-align:center;font-size:20px;font-weight:bold;letter-spacing:normal">标题文字</h1>' +
        '<p style="font-size:16px">正文段落</p>',
    )
    const out = extractPreset(html, '测试')
    expect(out!.preset.layout.h1).toBe('center')
  })
})

describe('extractPreset - 配色与微调', () => {
  it('从正文众数提取字号/行距/段距', () => {
    const html = article(
      '<p style="font-size:15px;line-height:1.75;margin:0 0 1em 0">第一段</p>' +
        '<p style="font-size:15px;line-height:1.75;margin:0 0 1em 0">第二段</p>' +
        '<p style="font-size:15px;line-height:1.75;margin:0 0 1em 0">第三段</p>',
    )
    const out = extractPreset(html, '测试')
    expect(out!.tuning.fontSize).toBe(15)
    expect(out!.tuning.lineHeight).toBe(1.75)
    expect(out!.tuning.paraSpacing).toBe(1)
  })

  it('从边框/背景提取主色', () => {
    const html = article(
      '<section style="border-left:4px solid #d6336c;padding:4px 8px">标题</section>' +
        '<p style="font-size:16px">正文一</p>' +
        '<p style="font-size:16px">正文二</p>',
    )
    const out = extractPreset(html, '测试')
    expect(out!.preset.primary).toBe('#d6336c')
    expect(out!.preset.primarySoft).toBe('rgba(214, 51, 108, 0.08)')
  })

  it('字号被 clamp 到 [14,18] 区间', () => {
    const html = article('<p style="font-size:12px">过小字号</p>')
    const out = extractPreset(html, '测试')
    expect(out!.tuning.fontSize).toBeGreaterThanOrEqual(14)
  })
})

describe('extractPreset - plain 判定', () => {
  it('几乎无样式信号 → plain=true', () => {
    // 只有纯文本，没有任何颜色/边框/字号设计
    const html = article(
      '<p>这是一段没有任何内联样式的朴素正文。</p><p>第二段也很朴素。</p>',
    )
    const out = extractPreset(html, '测试')
    expect(out!.plain).toBe(true)
  })

  it('有明确排版设计 → plain=false', () => {
    const html = article(
      '<section style="border-left:4px solid #07c160;padding:4px 8px">标题</section>' +
        '<p style="font-size:16px;line-height:1.8">正文</p>',
    )
    const out = extractPreset(html, '测试')
    expect(out!.plain).toBe(false)
  })
})

describe('extractPreset - 微信默认标题红边（还原度修复）', () => {
  it('微信默认标题签名（data-heading + 灰灰红三色边框）的红边不采纳为主色', () => {
    // 真实微信编辑器默认 h1：居中加粗 + 底部 2px 红边，但红边是无意识默认
    const html = article(
      '<h1 data-heading="true" style="display:table;cursor:ew-resize !important;border-width:0px 0px 2px;border-style:solid;border-color:rgb(229,229,229) rgb(229,229,229) rgb(250,81,81);text-align:center;font-size:21px;font-weight:bold">一。Docker 管理</h1>' +
        '<p style="font-size:16px;color:#0a0a0a">正文段落</p>',
    )
    const out = extractPreset(html, '测试')
    // 主色应回退到正文字色，而不是被微信默认红污染
    expect(out!.preset.primary).toBe('#0a0a0a')
    // 但标题骨架仍正确识别为居中
    expect(out!.preset.layout.h1).toBe('center')
  })

  it('偏离默认签名的刻意红边仍采纳为主色', () => {
    // 全红边框（非灰灰红默认签名）+ 无编辑器伪属性 → 刻意设计
    const html = article(
      '<h1 style="text-align:center;font-size:20px;font-weight:bold;border-bottom:2px solid #fa5151;padding-bottom:4px">标题</h1>' +
        '<p style="font-size:16px">正文段落</p>',
    )
    const out = extractPreset(html, '测试')
    expect(out!.preset.primary).toBe('#fa5151')
  })
})

describe('extractPreset - 引用卡片底色（还原度修复）', () => {
  it('浅灰中性底引用卡 → quote=card + quoteNeutral=true', () => {
    const html = article(
      '<blockquote style="background:#f3f4f6;border-radius:10px;padding:14px 16px">引用内容</blockquote>' +
        '<p style="font-size:16px">正文</p>',
    )
    const out = extractPreset(html, '测试')
    expect(out!.preset.layout.quote).toBe('card')
    expect(out!.preset.layout.quoteNeutral).toBe(true)
  })

  it('主题色底引用卡 → quote=card + quoteNeutral=false', () => {
    const html = article(
      '<blockquote style="background:#07c160;border-radius:10px;padding:14px 16px">引用内容</blockquote>' +
        '<p style="font-size:16px">正文</p>',
    )
    const out = extractPreset(html, '测试')
    expect(out!.preset.layout.quote).toBe('card')
    expect(out!.preset.layout.quoteNeutral).toBe(false)
  })

  it('中性灰卡渲染：走灰底正文色，不走主题色大引号', () => {
    const theme = {
      id: 't',
      name: 't',
      primary: '#fa5151',
      primarySoft: 'rgba(250, 81, 81, 0.08)',
      text: '#0a0a0a',
      muted: '#9a9a9a',
      serif: false,
      builtin: false,
      layout: {
        h1: 'chapter',
        h2: 'bar',
        quote: 'card',
        quoteNeutral: true,
        strong: 'bold',
      },
    }
    const html = renderMarkdown('> 引用一句话', { theme, serif: false })
    expect(html).toContain('background: #f3f4f6')
    expect(html).toContain('color: #0a0a0a')
    expect(html).not.toContain('rgba(250, 81, 81')
  })
})

describe('extractPreset - 首行缩进采集（还原度修复）', () => {
  it('段落 text-indent:2em → layout.indent=true', () => {
    const html = article(
      '<p style="font-size:16px;text-indent:2em">第一段</p>' +
        '<p style="font-size:16px;text-indent:2em">第二段</p>',
    )
    const out = extractPreset(html, '测试')
    expect(out!.preset.layout.indent).toBe(true)
  })

  it('段落明确 text-indent:0px → layout.indent=false', () => {
    const html = article(
      '<p style="font-size:16px;text-indent:0px">第一段</p>' +
        '<p style="font-size:16px;text-indent:0px">第二段</p>',
    )
    const out = extractPreset(html, '测试')
    expect(out!.preset.layout.indent).toBe(false)
  })

  it('无 text-indent 声明 → 默认不缩进', () => {
    const html = article('<p style="font-size:16px">一段正文</p>')
    const out = extractPreset(html, '测试')
    expect(out!.preset.layout.indent).toBe(false)
  })
})
