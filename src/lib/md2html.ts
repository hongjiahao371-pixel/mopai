import MarkdownIt from 'markdown-it'
import type Token from 'markdown-it/lib/token.mjs'
import { DEFAULT_TUNING, IMAGE_SPACING_EM, SANS_FONT, SERIF_FONT, type StylePreset, type Tuning } from './themes'
import { sanitizeImportedStyle } from './importedstyles'
import { isDisplayableImageDataUri } from './imageDataUri'

/**
 * 中英混排自动加空格（盘古之白）
 * 只在「中文字符 紧邻 英文/数字」时补一个空格，已有空格不会重复添加。
 */
export function pangu(text: string): string {
  return text
    // eslint-disable-next-line no-irregular-whitespace
    .replace(/([一-鿿　-ヿ＀-￯])([a-zA-Z0-9])/g, '$1 $2')
    // eslint-disable-next-line no-irregular-whitespace
    .replace(/([a-zA-Z0-9])([一-鿿　-ヿ＀-￯])/g, '$1 $2')
}

export interface RenderOptions {
  theme: StylePreset
  serif: boolean
  tuning?: Tuning
  /** docx 导入的图片映射：img://N → base64 data URI */
  images?: Record<string, string>
  /** true 时所有图片替换为占位框（公众号配图多时用此模式粘贴不卡） */
  stripImages?: boolean
}

/**
 * 把 Markdown 渲染成「全内联样式」的 HTML。
 * 公众号后台会剥掉 <style> 和 class，所以所有样式必须写在 style 属性里，
 * 这样复制粘贴过去才能保持排版。
 *
 * 每套预设除了配色，还带一套 LayoutStyle「排版骨架」，
 * 标题、引用、加粗等元素的画法都跟着骨架走；
 * Tuning 则负责字号 / 行距 / 段距的全局微调，标题随正文等比缩放。
 */
export function renderMarkdown(src: string, { theme, serif, tuning, images, stripImages }: RenderOptions): string {
  const md = new MarkdownIt({
    html: false,
    linkify: true,
    breaks: true,
  })

  const t = theme
  const L = theme.layout
  const tn = tuning ?? DEFAULT_TUNING
  const fs = tn.fontSize
  const fontStack = serif ? SERIF_FONT : SANS_FONT
  const esc = (s: string) => md.utils.escapeHtml(s)
  const imported = t.importedStyles
  const mergeStyle = (base: string, extra?: string) => {
    const safe = sanitizeImportedStyle(extra)
    return safe ? `${base} ${safe};` : base
  }
  const importedHeadingOpen = (
    block: NonNullable<StylePreset['importedStyles']>['h1'],
    fallbackOuter: string,
    fallbackInner: string,
  ) =>
    `<section style="${esc(mergeStyle(fallbackOuter, block?.outer))}">` +
    `<span style="${esc(mergeStyle(fallbackInner, block?.inner))}">`

  // ---- 统计 H2 数量，用于「阅读进度条」 ----
  const totalH2 = (src.match(/^##\s+\S/gm) || []).length
  let h2Index = 0

  // ---- 引用块状态（引用块内的段落用专门的样式） ----
  let bqDepth = 0
  let bqParaStyle = ''

  // ---- 外链处理：公众号只认 mp.weixin.qq.com 链接，其余转成文字+括号备注 ----
  // 用栈：同一段 inline 里出现两个外链时，后一个不能覆盖前一个的 href，
  // 否则第一个 link_close 会拿到第二个的 URL，链接与备注对不上号
  const externalHrefStack: string[] = []
  const isWeChatLink = (href: string) => {
    try {
      const url = new URL(href)
      return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname === 'mp.weixin.qq.com'
    } catch {
      return false
    }
  }

  const baseTextStyle = `font-size: ${fs}px; line-height: ${tn.lineHeight}; letter-spacing: 0.5px; color: ${t.text};`

  // 标记「只含一张图片」的段落：这类段落的边距清零，
  // 否则段落下边距和图片容器边距叠加，图文之间会空出一大截
  md.core.ruler.push('mark_image_only_paragraphs', (state) => {
    const tokens = state.tokens
    for (let i = 0; i < tokens.length - 2; i++) {
      if (
        tokens[i].type === 'paragraph_open' &&
        tokens[i + 1].type === 'inline' &&
        tokens[i + 2].type === 'paragraph_close'
      ) {
        const children = (tokens[i + 1].children || []).filter(
          (c) => c.type !== 'softbreak' && c.type !== 'hardbreak',
        )
        if (children.length === 1 && children[0].type === 'image') {
          tokens[i].attrSet('data-image-only', '1')
        }
      }
    }
    return true
  })

  // 标记「紧跟在图片前的纯文字段」：让它的下边距从段距缩到图片间距，
  // 否则图文之间的间距来自上方的段距（1.6em），跟图片"上方空一行"是同一个来源
  md.core.ruler.push('mark_text_before_image', (state) => {
    const tokens = state.tokens
    for (let i = 0; i < tokens.length - 3; i++) {
      if (
        tokens[i].type === 'paragraph_open' &&
        tokens[i + 1].type === 'inline' &&
        tokens[i + 2].type === 'paragraph_close' &&
        tokens[i + 3].type === 'paragraph_open' &&
        tokens[i + 3].attrGet('data-image-only') === '1'
      ) {
        // 上一个段落里的 inline 不能包含图片，否则它本身就是个图片段
        const hasImage = (tokens[i + 1].children || []).some((c) => c.type === 'image')
        if (!hasImage) {
          tokens[i].attrSet('data-precedes-image', '1')
        }
      }
    }
    return true
  })

  // text：转义 + 盘古之白
  md.renderer.rules.text = (tokens: Token[], idx: number) => esc(pangu(tokens[idx].content))

  // 段落
  md.renderer.rules.paragraph_open = (tokens: Token[], idx: number) => {
    if (tokens[idx].attrGet('data-image-only')) {
      // 图片独占段：下边距走图片间距；上边距由上一段（如果也是图片）控制
      return `<p style="margin: 0 0 ${IMAGE_SPACING_EM}em;">`
    }
    if (bqDepth > 0) {
      return `<p style="${bqParaStyle}">`
    }
    // 紧跟在图片前的纯文字段：下边距也压成图片间距，避免图文之间"空一行"
    if (tokens[idx].attrGet('data-precedes-image')) {
      const indent = L.indent ? ' text-indent: 2em;' : ''
      const style = mergeStyle(
        `margin: 0 0 ${IMAGE_SPACING_EM}em; ${baseTextStyle} text-align: justify; word-break: break-word;${indent}`,
        imported?.paragraph,
      )
      return `<p style="${esc(style)}">`
    }
    const indent = L.indent ? ' text-indent: 2em;' : ''
    const style = mergeStyle(
      `margin: 0 0 ${tn.paraSpacing}em; ${baseTextStyle} text-align: justify; word-break: break-word;${indent}`,
      imported?.paragraph,
    )
    return `<p style="${esc(style)}">`
  }
  md.renderer.rules.paragraph_close = () => '</p>'

  // 标题（字号随正文等比缩放）
  md.renderer.rules.heading_open = (tokens: Token[], idx: number) => {
    const tag = tokens[idx].tag

    if (tag === 'h1') {
      if (imported?.h1) {
        return importedHeadingOpen(
          imported.h1,
          'margin: 2.4em 0 1.6em;',
          `font-size: ${fs + 5}px; font-weight: 700; color: ${t.text};`,
        )
      }
      if (L.h1 === 'chapter') {
        return `<section style="margin: 2.6em 0 1.8em; text-align: center;"><span style="display: inline-block; padding: 8px 24px; border-top: 2px solid ${t.primary}; border-bottom: 2px solid ${t.primary}; font-size: ${fs + 4}px; font-weight: 700; letter-spacing: 6px; color: ${t.primary};">`
      }
      // center
      return `<section style="margin: 2.4em 0 1.6em; text-align: center;"><span style="font-size: ${fs + 5}px; font-weight: 700; letter-spacing: 2px; color: ${t.text};">`
    }

    if (tag === 'h2') {
      h2Index += 1
      if (imported?.h2) {
        return importedHeadingOpen(
          imported.h2,
          'margin: 2.4em 0 1.4em;',
          `font-size: ${fs + 3}px; font-weight: 700; color: ${t.text};`,
        )
      }
      switch (L.h2) {
        case 'bar':
          return `<section style="margin: 2.4em 0 1.4em;"><section style="display: flex; align-items: center;"><span style="flex: none; width: 6px; height: 22px; margin-right: 10px; background: ${t.primary}; border-radius: 3px;"></span><span style="font-size: ${fs + 3}px; font-weight: 700; letter-spacing: 1px; color: ${serif ? t.primary : t.text};">`
        case 'badge':
          return `<section style="margin: 2.4em 0 1.4em;"><span style="display: inline-block; padding: 5px 16px; background: ${t.primary}; color: #ffffff; font-size: ${fs}px; font-weight: 700; letter-spacing: 1px; border-radius: ${L.h2BadgePill ? '999px' : '4px'};">`
        case 'underline':
          return `<section style="margin: 2.4em 0 1.4em; padding-bottom: 10px; border-bottom: 2px solid ${t.primarySoft};"><span style="padding-bottom: 10px; border-bottom: 2px solid ${t.primary}; font-size: ${fs + 3}px; font-weight: 700; letter-spacing: 1px; color: ${t.text};">`
        case 'center':
          return `<section style="margin: 2.4em 0 1.4em; text-align: center;"><span style="font-size: ${fs + 3}px; font-weight: 700; letter-spacing: 3px; color: ${t.primary};">`
        case 'plain':
          return `<section style="margin: 2.2em 0 1.2em; padding-bottom: 10px; border-bottom: 1px solid #ececec;"><span style="font-size: ${fs + 3}px; font-weight: 700; color: ${t.text};">`
      }
    }

    if (tag === 'h3') {
      if (imported?.h3) {
        return importedHeadingOpen(
          imported.h3,
          'margin: 2em 0 1em;',
          `font-size: ${fs + 1}px; font-weight: 700; color: ${t.text};`,
        )
      }
      const color = L.h3 === 'color' ? t.primary : t.text
      return `<section style="margin: 2em 0 1em;"><span style="font-size: ${fs + 1}px; font-weight: 700; color: ${color};">`
    }

    return `<section style="margin: 1.6em 0 0.8em;"><span style="font-size: ${fs}px; font-weight: 700; color: ${t.text};">`
  }

  md.renderer.rules.heading_close = (tokens: Token[], idx: number) => {
    const tag = tokens[idx].tag

    if (tag === 'h1') {
      if (imported?.h1) return '</span></section>'
      if (L.h1 === 'chapter') return '</span></section>'
      return `</span><section style="margin: 12px auto 0; width: 56px; height: 3px; background: ${t.primary}; border-radius: 2px;"></section></section>`
    }

    if (tag === 'h2') {
      if (imported?.h2) return '</span></section>'
      if (L.h2 === 'bar') {
        let progress = ''
        if (L.progress && totalH2 > 1) {
          const pct = Math.round((h2Index / totalH2) * 100)
          progress =
            `<section style="margin-top: 10px; height: 3px; background: #f0f0f0; border-radius: 2px; overflow: hidden;">` +
            `<section style="width: ${pct}%; height: 3px; background: ${t.primary}; border-radius: 2px;"></section></section>`
        }
        return `</span></section>${progress}</section>`
      }
      if (L.h2 === 'center') {
        return `</span><section style="margin: 10px auto 0; width: 36px; height: 2px; background: ${t.primary}; border-radius: 1px;"></section></section>`
      }
      return '</span></section>'
    }

    if (tag === 'h3' && imported?.h3) return '</span></section>'
    return '</span></section>'
  }

  // 引用块：三种形态
  md.renderer.rules.blockquote_open = () => {
    bqDepth += 1
    if (imported?.quote) {
      bqParaStyle = mergeStyle(
        `margin: 0 0 0.6em; font-size: ${fs}px; line-height: ${tn.lineHeight}; color: ${t.text};`,
        imported.quoteParagraph ?? imported.quote.inner,
      )
      return `<section style="${esc(mergeStyle('margin: 1.6em 0;', imported.quote.outer))}">`
    }
    if (L.quote === 'card') {
      // 中性浅灰卡片（微信默认引用样式）：不走主题色，文字用正文色
      if (L.quoteNeutral) {
        bqParaStyle = `margin: 0 0 0.6em; font-size: ${fs + 1}px; line-height: ${tn.lineHeight}; letter-spacing: 0.5px; color: ${t.text};`
        return `<section style="margin: 1.6em 4px; padding: 1.2em 1.4em 1.1em; background: #f3f4f6; border-radius: 10px;">`
      }
      bqParaStyle = `margin: 0 0 0.6em; font-size: ${fs + 1}px; line-height: ${tn.lineHeight}; letter-spacing: 1px; color: ${t.primary}; font-weight: 600; text-align: center;`
      return (
        `<section style="margin: 1.8em 4px; padding: 1.5em 1.6em 1em; background: ${t.primarySoft}; border-radius: 10px;">` +
        `<section style="margin-bottom: 0.4em; text-align: center; font-size: 26px; line-height: 1; color: ${t.primary}; font-family: Georgia, serif;">“</section>`
      )
    }
    if (L.quote === 'border') {
      bqParaStyle = `margin: 0 0 0.6em; font-size: ${fs - 1}px; line-height: ${tn.lineHeight}; letter-spacing: 0.5px; color: #888888;`
      return `<section style="margin: 1.6em 0; padding: 0.4em 0 0.4em 1.2em; border-left: 3px solid ${t.primary};">`
    }
    // center：居中金句，无底无框
    bqParaStyle = `margin: 0 0 0.6em; font-size: ${fs + 1}px; line-height: ${tn.lineHeight + 0.1}; letter-spacing: 2px; color: ${t.primary}; font-weight: 600; text-align: center;`
    return (
      `<section style="margin: 2.2em 1em; text-align: center;">` +
      `<section style="margin-bottom: 0.2em; font-size: 30px; line-height: 1; color: ${t.primary}; font-family: Georgia, serif;">“</section>`
    )
  }
  md.renderer.rules.blockquote_close = () => {
    bqDepth -= 1
    if (imported?.quote) return '</section>'
    if (L.quote === 'center') {
      return `<section style="margin-top: 0.2em; font-size: 30px; line-height: 1; color: ${t.primary}; font-family: Georgia, serif;">”</section></section>`
    }
    return '</section>'
  }

  // 加粗：四种形态
  md.renderer.rules.strong_open = () => {
    if (imported?.strong) {
      return `<strong style="${esc(mergeStyle('font-weight: 700;', imported.strong))}">`
    }
    switch (L.strong) {
      case 'color':
        return `<strong style="font-weight: 700; color: ${t.primary};">`
      case 'bold':
        return '<strong style="font-weight: 700;">'
      case 'highlight':
        return `<strong style="font-weight: 700; color: ${t.primary}; background: ${t.primarySoft}; padding: 0 4px; border-radius: 4px;">`
      case 'underline':
        return `<strong style="font-weight: 700; border-bottom: 2px solid ${t.primary};">`
    }
  }
  md.renderer.rules.strong_close = () => '</strong>'
  md.renderer.rules.em_open = () => '<em style="font-style: italic;">'
  md.renderer.rules.em_close = () => '</em>'
  md.renderer.rules.s_open = () => `<s style="color: ${t.muted};">`
  md.renderer.rules.s_close = () => '</s>'

  // 行内代码
  md.renderer.rules.code_inline = (tokens: Token[], idx: number) =>
    `<code style="font-family: Menlo, Consolas, 'Courier New', monospace; font-size: ${fs - 2}px; background: #f3f4f6; color: ${t.primary}; padding: 2px 6px; border-radius: 4px;">${esc(tokens[idx].content)}</code>`

  // 代码块
  md.renderer.rules.fence = (tokens: Token[], idx: number) =>
    `<section style="margin: 1.6em 0; padding: 16px; background: #282c34; border-radius: 8px; overflow-x: auto;">` +
    `<pre style="margin: 0; font-family: Menlo, Consolas, 'Courier New', monospace; font-size: 13px; line-height: 1.7; color: #e8e8e8; white-space: pre;"><code>${esc(tokens[idx].content)}</code></pre></section>`

  // 分割线
  md.renderer.rules.hr = () =>
    `<section style="margin: 2.4em 0; text-align: center; letter-spacing: 14px; color: #d6d6d6; font-size: 14px;">✦ ✦ ✦</section>`

  // 链接
  md.renderer.rules.link_open = (tokens: Token[], idx: number) => {
    const href = tokens[idx].attrGet('href') || ''
    if (isWeChatLink(href)) {
      externalHrefStack.push('') // 占位：内部链接，走标准 </a>
      return `<a href="${esc(href)}" style="color: ${t.primary}; text-decoration: underline;">`
    }
    externalHrefStack.push(href)
    return `<span style="color: ${t.primary}; border-bottom: 1px dashed ${t.primary};">`
  }
  md.renderer.rules.link_close = () => {
    const href = externalHrefStack.pop()
    if (href !== undefined && href !== '') {
      return `</span><span style="font-size: ${fs - 3}px; color: ${t.muted};">（${esc(href)}）</span>`
    }
    return '</a>'
  }

  // 图片（带图注）；img://N 占位符从映射表还原为 base64；
  // stripImages 模式或映射丢失时渲染占位框，方便在公众号后台对号补图。
  // 间距由外层段落控制（image-only 段 / precedes-image 段都走 IMAGE_SPACING_EM），
  // 这里 margin: 0 避免和外层段的下边距叠加。
  md.renderer.rules.image = (tokens: Token[], idx: number) => {
    const token = tokens[idx]
    const rawSrc = token.attrGet('src') || ''
    const rawAlt = token.content || ''
    // 旧版 Word 导入会给无说明图片补“图片 N”；只对 img:// 占位图清除此历史标记。
    const alt = rawSrc.startsWith('img://') && /^图片\s*\d+$/.test(rawAlt.trim()) ? '' : rawAlt

    if (stripImages) {
      return (
        `<section style="margin: 0; padding: 20px 16px; text-align: center; background: #f7f7f7; border: 1px dashed #d0d0d0; border-radius: 8px; font-size: 13px; color: ${t.muted};">` +
        `【${esc(alt || '图片')}】请在公众号后台上传此图` +
        `</section>`
      )
    }

    const srcAttr = rawSrc.startsWith('img://') ? (images?.[rawSrc] ?? '') : rawSrc

    if (!srcAttr) {
      return (
        `<section style="margin: 0; padding: 20px 16px; text-align: center; background: #f7f7f7; border-radius: 8px; font-size: 13px; color: ${t.muted};">` +
        `「${esc(alt || '图片')}」需要在公众号后台手动补图` +
        `</section>`
      )
    }

    if (rawSrc.startsWith('img://') && !isDisplayableImageDataUri(srcAttr)) {
      return (
        `<section style="margin: 0; padding: 20px 16px; text-align: center; background: #f7f7f7; border: 1px dashed #d0d0d0; border-radius: 8px; font-size: 13px; color: ${t.muted};">` +
        `「${esc(alt || '图片')}」格式无法直接显示，请从图片 ZIP 导出后转为 PNG/JPG 上传` +
        `</section>`
      )
    }

    const caption = alt
      ? `<section style="margin-top: 6px; font-size: ${fs - 3}px; letter-spacing: 0.5px; color: ${t.muted};">${esc(pangu(alt))}</section>`
      : ''
    return (
      `<section style="margin: 0; text-align: center;">` +
      `<img src="${esc(srcAttr)}" alt="${esc(alt)}" style="max-width: 100%; border-radius: 8px;" />` +
      `${caption}</section>`
    )
  }

  // 列表
  md.renderer.rules.bullet_list_open = () =>
    `<ul style="margin: 0 0 ${tn.paraSpacing}em; padding-left: 1.4em; ${baseTextStyle} list-style-type: disc;">`
  md.renderer.rules.ordered_list_open = () =>
    `<ol style="margin: 0 0 ${tn.paraSpacing}em; padding-left: 1.4em; ${baseTextStyle} list-style-type: decimal;">`
  md.renderer.rules.list_item_open = () => '<li style="margin-bottom: 0.5em;">'

  // 表格
  md.renderer.rules.table_open = () =>
    `<section style="margin: 1.6em 0; overflow-x: auto;"><table style="width: 100%; border-collapse: collapse; font-size: ${fs - 2}px; line-height: 1.7; color: ${t.text};">`
  md.renderer.rules.table_close = () => '</table></section>'
  md.renderer.rules.th_open = () =>
    `<th style="padding: 8px 12px; border: 1px solid #e8e8e8; background: ${t.primarySoft}; font-weight: 600; text-align: left; white-space: nowrap;">`
  md.renderer.rules.td_open = () =>
    '<td style="padding: 8px 12px; border: 1px solid #e8e8e8;">'

  const body = md.render(src)

  return (
    `<section style="${esc(mergeStyle(`font-family: ${fontStack}; ${baseTextStyle} word-break: break-word;`, imported?.body))}">` +
    body +
    '</section>'
  )
}
