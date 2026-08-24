// 从公众号文章 HTML 反向提取排版风格（配色 + 排版骨架 + 字号行距）
// 思路：正文是全内联样式（微信后台会剥 <style> 和 class），
// 统计各元素的内联样式特征，用「票数众数」挑出最可信的设定。
import {
  DEFAULT_LAYOUT,
  DEFAULT_TUNING,
  softFromHex,
  type LayoutStyle,
  type ImportedBlockStyle,
  type ImportedStyleOverrides,
  type StylePreset,
  type Tuning,
} from './themes'
import { styleFromDeclaration } from './importedstyles'

export interface ArticleHtml {
  title: string
  author: string
  html: string
}

export interface ExtractedStyle {
  preset: StylePreset
  tuning: Tuning
  /** 正文几乎没有自定义样式，只能提取到接近默认的设定 */
  plain: boolean
}

/** 通过同源 /api/article 代理抓取文章 HTML（浏览器直连会被 CORS 拦） */
export async function fetchArticleHtml(url: string): Promise<ArticleHtml> {
  const res = await fetch(`/api/article?url=${encodeURIComponent(url)}`)
  if (!res.ok) {
    let msg = `抓取失败（HTTP ${res.status}）`
    try {
      const j = await res.json()
      if (j?.error) msg = j.error
    } catch {
      // 非 JSON 响应，用默认错误文案
    }
    throw new Error(msg)
  }
  return res.json()
}

/** 加粗文字里最无意识的两类默认色：手一快加粗就变红/粉，不当作「设计」 */
const UNCONSCIOUS_STRONG_COLORS = new Set(['#fa5151', '#dd1144'])

/** rgb()/rgba()/#hex → #rrggbb；解析不了的返回 null */
export function normalizeColor(v: string): string | null {
  const s = (v ?? '').trim().toLowerCase()
  if (!s || s === 'initial' || s === 'transparent' || s === 'currentcolor' || s === 'inherit') {
    return null
  }
  if (s.startsWith('#')) {
    const m = s.slice(1)
    if (/^[0-9a-f]{3}$/.test(m)) return '#' + m.split('').map((c) => c + c).join('')
    if (/^[0-9a-f]{6}$/.test(m)) return '#' + m
    return null
  }
  const rgb = s.match(/^rgba?\(\s*(\d+)\s*[,\s]\s*(\d+)\s*[,\s]\s*(\d+)(?:\s*[,/]\s*([\d.]+%?))?/)
  if (rgb) {
    const alphaRaw = rgb[4]
    if (alphaRaw) {
      const alpha = alphaRaw.endsWith('%') ? parseFloat(alphaRaw) / 100 : parseFloat(alphaRaw)
      if (Number.isFinite(alpha) && alpha <= 0) return null
    }
    return (
      '#' +
      rgb
        .slice(1, 4)
        .map((n) => Math.max(0, Math.min(255, +n)).toString(16).padStart(2, '0'))
        .join('')
    )
  }
  return null
}

function px(v: string | null | undefined): number | null {
  const m = (v ?? '').trim().match(/^(-?[\d.]+)px$/)
  return m ? parseFloat(m[1]) : null
}

function em(v: string | null | undefined): number | null {
  const m = (v ?? '').trim().match(/^(-?[\d.]+)em$/)
  return m ? parseFloat(m[1]) : null
}

function isGrayish(hex: string): boolean {
  const r = parseInt(hex.slice(1, 3), 16)
  const g = parseInt(hex.slice(3, 5), 16)
  const b = parseInt(hex.slice(5, 7), 16)
  return Math.max(r, g, b) - Math.min(r, g, b) < 18
}

function isNearWhite(hex: string): boolean {
  const r = parseInt(hex.slice(1, 3), 16)
  const g = parseInt(hex.slice(3, 5), 16)
  const b = parseInt(hex.slice(5, 7), 16)
  return r >= 244 && g >= 244 && b >= 244
}

function lightness(hex: string): number {
  const r = parseInt(hex.slice(1, 3), 16)
  const g = parseInt(hex.slice(3, 5), 16)
  const b = parseInt(hex.slice(5, 7), 16)
  return (Math.max(r, g, b) + Math.min(r, g, b)) / 2 / 255
}

/** 可见的强调色：不是灰、不是白、也不是过浅的底色（浅奶油/浅蓝这种编辑默认底不算） */
function isVisibleAccent(hex: string | null): boolean {
  return hex != null && !isGrayish(hex) && !isNearWhite(hex) && lightness(hex) < 0.85
}

/** 衬线判定：sans-serif 结尾的默认字体栈不算衬线 */
function isSerifFont(family: string): boolean {
  const f = family.toLowerCase()
  if (f.includes('sans-serif')) return false
  return /songti|simsun|宋体|noto serif|source han serif|stsong|georgia|times|serif/.test(f)
}

function mode<T>(arr: T[]): T | null {
  if (!arr.length) return null
  const c = new Map<T, number>()
  for (const v of arr) c.set(v, (c.get(v) ?? 0) + 1)
  let best: T | null = null
  let n = 0
  for (const [v, cnt] of c) {
    if (cnt > n) {
      best = v
      n = cnt
    }
  }
  return best
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v))
}

/** 取 style 里的可采信声明数，用来判断这个元素是不是「有设计信号」 */
function hasSignal(cs: CSSStyleDeclaration): boolean {
  return (
    Boolean(cs.color && normalizeColor(cs.color)) ||
    Boolean(px(cs.fontSize)) ||
    Boolean(em(cs.margin)) ||
    Boolean(cs.background && cs.background !== 'none' && normalizeColor(cs.background)) ||
    Boolean(px(cs.borderRadius)) ||
    Boolean(px(cs.padding)) ||
    Boolean(cs.borderLeft && px(cs.borderLeftWidth)) ||
    Boolean(cs.fontWeight && cs.fontWeight !== '400' && cs.fontWeight !== 'normal') ||
    Boolean(cs.textAlign) ||
    Boolean(cs.letterSpacing) ||
    Boolean(cs.display === 'flex')
  )
}

/** computed style 能把父级 section 上的字号/颜色/行距继承到真实文本节点上 */
function effectiveStyle(el: HTMLElement): CSSStyleDeclaration {
  try {
    return window.getComputedStyle?.(el) ?? el.style
  } catch {
    return el.style
  }
}

function isBoldWeight(v: string | null | undefined): boolean {
  const s = (v ?? '').trim().toLowerCase()
  if (s === 'bold' || s === 'bolder') return true
  const n = parseInt(s, 10)
  return Number.isFinite(n) && n >= 600
}

function hasInlineTextSignal(cs: CSSStyleDeclaration): boolean {
  return (
    Boolean(cs.color && normalizeColor(cs.color)) ||
    Boolean(px(cs.fontSize)) ||
    Boolean(lineHeightEm(cs.lineHeight, px(cs.fontSize))) ||
    Boolean(bottomMarginEm(cs.margin, cs.marginBottom, px(cs.fontSize))) ||
    Boolean(cs.fontFamily) ||
    Boolean(cs.textIndent)
  )
}

function hasStyledAncestor(el: HTMLElement, root: HTMLElement): boolean {
  return hasAncestorStyle(el, root, hasInlineTextSignal)
}

function hasAncestorStyle(
  el: HTMLElement,
  root: HTMLElement,
  predicate: (style: CSSStyleDeclaration) => boolean,
): boolean {
  let p = el.parentElement
  while (p && p !== root.parentElement) {
    if (predicate(p.style)) return true
    if (p === root) break
    p = p.parentElement
  }
  return false
}

function hasDeclaredColor(el: HTMLElement, root: HTMLElement): boolean {
  return (
    Boolean(el.style.color && normalizeColor(el.style.color)) ||
    hasAncestorStyle(el, root, (s) => Boolean(s.color && normalizeColor(s.color)))
  )
}

function hasDeclaredFontSize(el: HTMLElement, root: HTMLElement): boolean {
  return Boolean(px(el.style.fontSize)) || hasAncestorStyle(el, root, (s) => Boolean(px(s.fontSize)))
}

function hasDeclaredLineHeight(el: HTMLElement, root: HTMLElement): boolean {
  return (
    Boolean(lineHeightEm(el.style.lineHeight, px(el.style.fontSize))) ||
    hasAncestorStyle(el, root, (s) => Boolean(lineHeightEm(s.lineHeight, px(s.fontSize))))
  )
}

function hasDeclaredFontFamily(el: HTMLElement, root: HTMLElement): boolean {
  return Boolean(el.style.fontFamily) || hasAncestorStyle(el, root, (s) => Boolean(s.fontFamily))
}

interface SignatureVotes {
  accent: string[]
  textColor: string[]
  muted: string[]
  fontSize: number[]
  lineHeight: number[]
  paraSpacing: number[]
  serif: boolean[]
  h1: LayoutStyle['h1'][]
  h2: LayoutStyle['h2'][]
  quote: LayoutStyle['quote'][]
  quoteNeutral: boolean[]
  strong: LayoutStyle['strong'][]
  indent: boolean[]
}

function newVotes(): SignatureVotes {
  return {
    accent: [],
    textColor: [],
    muted: [],
    fontSize: [],
    lineHeight: [],
    paraSpacing: [],
    serif: [],
    h1: [],
    h2: [],
    quote: [],
    quoteNeutral: [],
    strong: [],
    indent: [],
  }
}

/** 段落/文本承载元素：正文排版数据只从这些元素上采集 */
const TEXT_TAGS = new Set(['p', 'span', 'h1', 'h2', 'h3', 'li', 'blockquote'])

/** 取 line-height：数字倍数直接用，px 换算成以字号的倍数 */
function lineHeightEm(v: string, fontSize: number | null): number | null {
  const s = (v ?? '').trim()
  if (!s || s === 'normal' || s === 'initial') return null
  const raw = em(s)
  if (raw != null) return raw
  const p = px(s)
  if (p != null && fontSize) return +(p / fontSize).toFixed(2)
  const num = parseFloat(s)
  if (Number.isFinite(num) && num > 0) return num
  return null
}

/** 取段落底部间距（em）：margin 简写里取 bottom */
function bottomMarginEm(margin: string | undefined, marginBottom: string | undefined, fontSize: number | null): number | null {
  if (margin) {
    const parts = margin.trim().split(/\s+/)
    let bottom = parts[0]
    if (parts.length === 2 || parts.length === 3) bottom = parts.length === 2 ? parts[0] : parts[2]
    else if (parts.length === 4) bottom = parts[2]
    const e = em(bottom)
    if (e != null) return e
    const p = px(bottom)
    if (p != null && fontSize) return +(p / fontSize).toFixed(2)
  }
  if (marginBottom) {
    const e = em(marginBottom)
    if (e != null) return e
    const p = px(marginBottom)
    if (p != null && fontSize) return +(p / fontSize).toFixed(2)
  }
  return null
}

/**
 * 微信编辑器默认标题签名：data-heading 标记 / 拖拽光标(ew-resize) 是编辑器伪属性，
 * 配「灰灰红三色边框」（上下无边框、左右浅灰、底部 #fa5151）即微信默认标题。
 * 这种红边是无意识默认，不是作者设计，不计入主色；偏离此签名的红边才算刻意设计。
 */
function isWechatDefaultHeading(el: HTMLElement): boolean {
  if (!/^H[1-6]$/.test(el.tagName)) return false
  const cs = el.style
  const artifact = el.getAttribute('data-heading') === 'true' || /ew-resize/.test(cs.cursor)
  if (!artifact) return false
  const top = normalizeColor(cs.borderTopColor)
  const left = normalizeColor(cs.borderLeftColor)
  const right = normalizeColor(cs.borderRightColor)
  const bottom = normalizeColor(cs.borderBottomColor)
  return (
    (px(cs.borderTopWidth) ?? 0) === 0 &&
    (px(cs.borderBottomWidth) ?? 0) > 0 &&
    top === '#e5e5e5' &&
    left === '#e5e5e5' &&
    right === '#e5e5e5' &&
    bottom === '#fa5151'
  )
}

function isHeadingLike(el: HTMLElement, cs = effectiveStyle(el)): boolean {
  const text = (el.textContent ?? '').trim()
  if (!text || text.length > 40) return false
  const direct = el.style
  const tag = el.tagName
  const directFontSize = px(direct.fontSize)
  const fontSize = directFontSize ?? (/^H[1-6]$/.test(tag) ? px(cs.fontSize) : null)
  const directBackground = normalizeColor(direct.background) ?? normalizeColor(direct.backgroundColor)
  return (
    /^H[1-6]$/.test(tag) ||
    Boolean(fontSize && fontSize >= 17) ||
    Boolean(isBoldWeight(direct.fontWeight)) ||
    Boolean((px(direct.borderLeftWidth) ?? 0) > 2) ||
    Boolean(direct.borderBottom && px(direct.borderBottomWidth)) ||
    Boolean(directBackground && isVisibleAccent(directBackground)) ||
    Boolean(direct.textAlign === 'center' && direct.letterSpacing && direct.letterSpacing !== 'normal')
  )
}

function isQuoteLike(el: HTMLElement): boolean {
  const tag = el.tagName.toLowerCase()
  if (tag === 'blockquote') return true
  if (tag !== 'section' && tag !== 'div') return false

  const text = (el.textContent ?? '').trim()
  if (text.length < 12) return false

  const direct = el.style
  const background = normalizeColor(direct.background) ?? normalizeColor(direct.backgroundColor)
  const left = px(direct.borderLeftWidth)
  const card = Boolean(
    background && px(direct.borderRadius) != null && (px(direct.padding) ?? px(direct.paddingTop)) != null,
  )
  if (card) return text.length <= 1000

  if (!left || left <= 2) return false
  const hasDirectParagraph = Array.from(el.children).some(
    (child) => child.tagName === 'P' || child.tagName === 'BLOCKQUOTE',
  )
  // 部分第三方编辑器会产出不完全闭合的 section，浏览器可能把后文也吞进引用容器；
  // 首个直接段落仍是可靠信号，不能再用整个容器的长度否决它。
  if (hasDirectParagraph) return true
  return text.length <= 400 && text.length > 24 && !el.querySelector('h1,h2,h3,h4,h5,h6')
}

function classifyHeading(el: HTMLElement, v: SignatureVotes, cs = effectiveStyle(el)) {
  const direct = el.style
  const top = px(direct.borderTopWidth)
  const bottom = px(direct.borderBottomWidth)
  const bottomColor = normalizeColor(direct.borderBottomColor)
  const background = normalizeColor(direct.background) ?? normalizeColor(direct.backgroundColor)
  const bold = isBoldWeight(direct.fontWeight) || (/^H[1-6]$/.test(el.tagName) && isBoldWeight(cs.fontWeight))
  const fontSize = px(direct.fontSize) ?? (/^H[1-6]$/.test(el.tagName) ? px(cs.fontSize) : null)

  // 双线章节符：上下都有实线边框（h1 chapter）
  if (top && bottom && top > 0 && bottom > 0) {
    v.h1.push('chapter')
    return
  }

  // 居中大标题：居中 + 加粗 + 字号明显大于正文（h1 center）
  if ((direct.textAlign || cs.textAlign) === 'center' && bold && fontSize && fontSize >= 17) {
    v.h1.push('center')
    return
  }

  // 其余按 h2 形态归类
  const left = px(direct.borderLeftWidth)
  const leftColor = normalizeColor(direct.borderLeftColor)
  if (background && isVisibleAccent(background) && px(direct.borderRadius) != null && (px(direct.padding) ?? px(direct.paddingTop)) != null) {
    v.h2.push('badge')
  } else if (left && left > 2 && leftColor && isVisibleAccent(leftColor)) {
    v.h2.push('bar')
  } else if (bottom && bottom > 1 && bottomColor && isVisibleAccent(bottomColor)) {
    v.h2.push('underline')
  } else if (direct.textAlign === 'center' && direct.letterSpacing && direct.letterSpacing !== 'normal') {
    v.h2.push('center')
  } else if (bottom && bottom <= 1) {
    v.h2.push('plain')
  }
}

function classifyQuote(el: HTMLElement, v: SignatureVotes, cs = effectiveStyle(el)) {
  const direct = el.style
  const background = normalizeColor(direct.background) ?? normalizeColor(direct.backgroundColor)
  const left = px(direct.borderLeftWidth)
  const leftColor = normalizeColor(direct.borderLeftColor)

  if (background && px(direct.borderRadius) != null && (px(direct.padding) ?? px(direct.paddingTop)) != null) {
    v.quote.push('card')
    // 浅灰/浅色底是微信默认引用卡片，走中性灰卡渲染而非主题色
    v.quoteNeutral.push(!isVisibleAccent(background))
  } else if (left && left > 2 && leftColor && isVisibleAccent(leftColor)) {
    v.quote.push('border')
  } else if ((direct.textAlign || cs.textAlign) === 'center' && isBoldWeight(direct.fontWeight || cs.fontWeight)) {
    v.quote.push('center')
  } else if (left && left > 2) {
    v.quote.push('border')
  }
}

function classifyStrong(el: HTMLElement, v: SignatureVotes, cs = effectiveStyle(el)) {
  const color = normalizeColor(cs.color)
  const background = normalizeColor(cs.background) ?? normalizeColor(cs.backgroundColor)
  const bottom = px(cs.borderBottomWidth)

  if (color && isVisibleAccent(color) && !UNCONSCIOUS_STRONG_COLORS.has(color)) {
    v.strong.push('color')
  } else if (background && !isNearWhite(background) && (px(cs.padding) ?? px(cs.paddingTop)) != null) {
    v.strong.push('highlight')
  } else if (bottom && bottom > 0) {
    v.strong.push('underline')
  } else {
    v.strong.push('bold')
  }
}

interface ImportedCandidates {
  paragraph: string[]
  h1: ImportedBlockStyle[]
  h2: ImportedBlockStyle[]
  h3: ImportedBlockStyle[]
  quote: ImportedBlockStyle[]
  quoteParagraph: string[]
  strong: string[]
}

function newImportedCandidates(): ImportedCandidates {
  return { paragraph: [], h1: [], h2: [], h3: [], quote: [], quoteParagraph: [], strong: [] }
}

function modeBlock(values: ImportedBlockStyle[]): ImportedBlockStyle | undefined {
  const selected = mode(values.map((value) => JSON.stringify(value)))
  return selected ? (JSON.parse(selected) as ImportedBlockStyle) : undefined
}

function visualRoot(el: HTMLElement, content: HTMLElement): HTMLElement {
  const text = (el.textContent ?? '').trim()
  let root = el
  let parent = el.parentElement
  let hops = 0
  while (parent && parent !== content && hops < 3) {
    const tag = parent.tagName.toLowerCase()
    if (tag !== 'section' && tag !== 'div') break
    if ((parent.textContent ?? '').trim() !== text) break
    if (parent.style.cssText) root = parent
    parent = parent.parentElement
    hops += 1
  }
  return root
}

function visualTextScore(candidate: HTMLElement, rootText: string): number {
  const text = (candidate.textContent ?? '').trim()
  const fontSize = px(candidate.style.fontSize)
  const color = normalizeColor(candidate.style.color)
  const background =
    normalizeColor(candidate.style.background) ?? normalizeColor(candidate.style.backgroundColor)
  const coverage = rootText ? text.length / rootText.length : 0
  return (
    coverage * 12 +
    Math.max(0, (fontSize ?? 14) - 14) * 8 +
    (isBoldWeight(candidate.style.fontWeight) ? 20 : 0) +
    (color && isVisibleAccent(color) ? 16 : 0) +
    (background && isVisibleAccent(background) ? 24 : 0) +
    (candidate.style.fontStyle === 'italic' ? 6 : 0) +
    (candidate.style.letterSpacing ? 3 : 0) +
    candidate.style.length * 0.2 -
    (fontSize != null && fontSize <= 13 ? 32 : 0)
  )
}

function preferredTextStyle(root: HTMLElement): string {
  const rootText = (root.textContent ?? '').trim()
  let selected = styleFromDeclaration(root.style)
  let bestScore = selected ? visualTextScore(root, rootText) : Number.NEGATIVE_INFINITY
  root.querySelectorAll<HTMLElement>('*').forEach((candidate) => {
    const text = (candidate.textContent ?? '').trim()
    const style = styleFromDeclaration(candidate.style)
    if (!text || !style || !rootText.includes(text)) return
    const score = visualTextScore(candidate, rootText)
    if (score > bestScore) {
      bestScore = score
      selected = style
    }
  })
  return selected
}

function blockStyle(root: HTMLElement): ImportedBlockStyle | null {
  const outer = styleFromDeclaration(root.style)
  const rootText = (root.textContent ?? '').trim()
  let inner = ''
  let bestScore = 0
  root.querySelectorAll<HTMLElement>('*').forEach((candidate) => {
    const text = (candidate.textContent ?? '').trim()
    const style = styleFromDeclaration(candidate.style)
    if (!text || !style || !rootText.includes(text)) return
    // 微信正文常给外层 span 塞满一套 17px 正文样式，真正的标题设计则在
    // 内层 span 上。按视觉显著性评分，避免 12px 关注提示或通用正文样式胜出。
    const score = visualTextScore(candidate, rootText)
    if (score > bestScore) {
      bestScore = score
      inner = style
    }
  })
  if (!outer && !inner) return null
  return inner ? { outer, inner } : { outer }
}

function descendantHeadingRole(el: HTMLElement): 'h2' | 'h3' | null {
  let role: 'h2' | 'h3' | null = null
  el.querySelectorAll<HTMLElement>('span, strong, b, em').forEach((candidate) => {
    const text = (candidate.textContent ?? '').trim()
    if (!text || text.length > 40) return
    const fontSize = px(candidate.style.fontSize)
    const color = normalizeColor(candidate.style.color)
    const background =
      normalizeColor(candidate.style.background) ?? normalizeColor(candidate.style.backgroundColor)
    const bold = isBoldWeight(candidate.style.fontWeight)

    if (fontSize && fontSize >= 20 && (bold || isVisibleAccent(color))) {
      role = 'h2'
      return
    }
    if (!role && fontSize && fontSize >= 16 && bold && isVisibleAccent(background)) {
      role = 'h3'
    }
  })
  return role
}

function headingRole(el: HTMLElement): 'h1' | 'h2' | 'h3' | null {
  const tag = el.tagName.toLowerCase()
  if (tag === 'h1') return 'h1'
  if (tag === 'h2') return 'h2'
  const descendantRole = descendantHeadingRole(el)
  if (tag === 'h3') return descendantRole ?? 'h3'
  if (tag !== 'section' && tag !== 'div' && tag !== 'p') return null
  if (isQuoteLike(el)) return null
  if (descendantRole) return descendantRole
  if (!isHeadingLike(el)) return null

  const direct = el.style
  const top = px(direct.borderTopWidth)
  const bottom = px(direct.borderBottomWidth)
  const left = px(direct.borderLeftWidth)
  const fontSize = px(direct.fontSize) ?? px(effectiveStyle(el).fontSize)
  const bold = isBoldWeight(direct.fontWeight || effectiveStyle(el).fontWeight)
  const background = normalizeColor(direct.background) ?? normalizeColor(direct.backgroundColor)
  const decorated = Boolean(
    (top ?? 0) > 0 ||
      (bottom ?? 0) > 0 ||
      (left ?? 0) > 2 ||
      isVisibleAccent(background) ||
      (direct.textAlign === 'center' && bold) ||
      (fontSize && fontSize >= 20 && bold),
  )
  if (!decorated) return null
  if ((top && bottom) || ((direct.textAlign || effectiveStyle(el).textAlign) === 'center' && bold && fontSize && fontSize >= 17)) {
    return 'h1'
  }
  return 'h2'
}

function hasQuoteAncestor(el: HTMLElement, content: HTMLElement): boolean {
  let parent = el.parentElement
  while (parent && parent !== content) {
    if (parent.tagName.toLowerCase() === 'blockquote' || isQuoteLike(parent)) return true
    parent = parent.parentElement
  }
  return false
}

/** 隐藏节点常是公众号模板、埋点或预加载内容，不能拿来代表文章排版。 */
function isHiddenFromArticle(el: HTMLElement, content: HTMLElement): boolean {
  let current: HTMLElement | null = el
  while (current && current !== content) {
    const style = current.style
    if (
      current.hidden ||
      current.getAttribute('aria-hidden') === 'true' ||
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      style.visibility === 'collapse' ||
      Number.parseFloat(style.opacity) === 0
    ) {
      return true
    }
    current = current.parentElement
  }
  return false
}

function collectImportedElement(el: HTMLElement, content: HTMLElement, c: ImportedCandidates) {
  const tag = el.tagName.toLowerCase()
  const text = (el.textContent ?? '').trim()

  if (tag === 'strong' || tag === 'b') {
    const style = preferredTextStyle(el)
    if (style) c.strong.push(style)
    return
  }

  if (tag === 'blockquote' || ((tag === 'section' || tag === 'div') && isQuoteLike(el))) {
    const block = blockStyle(el)
    if (block) c.quote.push(block)
    const paragraph = el.querySelector<HTMLElement>('p, span')
    const paragraphStyle = paragraph ? styleFromDeclaration(paragraph.style) : ''
    if (paragraphStyle) c.quoteParagraph.push(paragraphStyle)
    return
  }

  const role = headingRole(el)
  if (role) {
    const block = blockStyle(visualRoot(el, content))
    if (block) c[role].push(block)
    return
  }

  if (tag === 'p' && text.length > 8 && !hasQuoteAncestor(el, content)) {
    const style = styleFromDeclaration(el.style)
    if (style) c.paragraph.push(style)
  }
}

function importedOverrides(content: HTMLElement, c: ImportedCandidates): ImportedStyleOverrides | undefined {
  const styles: ImportedStyleOverrides = {
    body: styleFromDeclaration(content.style) || undefined,
    paragraph: mode(c.paragraph) ?? undefined,
    h1: modeBlock(c.h1),
    h2: modeBlock(c.h2),
    h3: modeBlock(c.h3),
    quote: modeBlock(c.quote),
    quoteParagraph: mode(c.quoteParagraph) ?? undefined,
    strong: mode(c.strong) ?? undefined,
  }
  return Object.values(styles).some(Boolean) ? styles : undefined
}

/** 采集单个元素上的所有样式信号 */
function collectElement(el: HTMLElement, v: SignatureVotes, root: HTMLElement) {
  const inline = el.style
  const cs = effectiveStyle(el)
  const tag = el.tagName.toLowerCase()
  const text = (el.textContent ?? '').trim()
  const fontSize = px(cs.fontSize)
  const color = normalizeColor(cs.color)
  const background = normalizeColor(inline.background) ?? normalizeColor(inline.backgroundColor)
  const isText = TEXT_TAGS.has(tag)
  const hasTextSignal = hasInlineTextSignal(inline) || hasStyledAncestor(el, root)
  const hasColorSignal = hasDeclaredColor(el, root)
  const hasFontSizeSignal = hasDeclaredFontSize(el, root)
  const hasLineHeightSignal = hasDeclaredLineHeight(el, root)
  const hasFontFamilySignal = hasDeclaredFontFamily(el, root)
  // 微信默认标题的红边是无意识默认，不当作设计主色
  const wechatDefaultHeading = isWechatDefaultHeading(el)

  // 配色：边框/背景里的可见强调色 → 主色候选
  if (!wechatDefaultHeading) {
    for (const side of ['borderTop', 'borderLeft', 'borderRight', 'borderBottom'] as const) {
      const w = px(inline[`${side}Width`] as string)
      const c = normalizeColor(inline[`${side}Color`] as string)
      if (w && w > 1 && isVisibleAccent(c)) v.accent.push(c!)
    }
    if (background && isVisibleAccent(background)) v.accent.push(background)
  }

  // 排版骨架：对全部元素判断（strong 不在 TEXT_TAGS 里，放 return 之前）
  if (tag === 'strong' || tag === 'b') {
    classifyStrong(el, v, cs)
    if (color && isVisibleAccent(color) && !UNCONSCIOUS_STRONG_COLORS.has(color)) v.accent.push(color)
  } else if (tag === 'blockquote') {
    classifyQuote(el, v, cs)
  } else if ((tag === 'section' || tag === 'div') && isQuoteLike(el)) {
    classifyQuote(el, v, cs)
  } else if (isHeadingLike(el, cs)) {
    classifyHeading(el, v, cs)
    if (color && isVisibleAccent(color) && !isGrayish(color)) v.accent.push(color)
  }

  if (!isText) return

  // 衬线判定：正文里出现衬线字体族（sans-serif 不算）
  if (text && cs.fontFamily && hasFontFamilySignal) {
    v.serif.push(isSerifFont(cs.fontFamily))
  }

  if (fontSize && hasFontSizeSignal) v.fontSize.push(fontSize)
  const lh = hasLineHeightSignal ? lineHeightEm(cs.lineHeight, fontSize) : null
  if (lh) v.lineHeight.push(lh)
  const bottom = hasTextSignal ? bottomMarginEm(cs.margin, cs.marginBottom, fontSize) : null
  if (bottom != null && (tag === 'p' || tag === 'li')) v.paraSpacing.push(bottom)

  // 中文文章常用首行缩进：2em 有缩进、0px 明确无缩进
  if (tag === 'p' && (inline.textIndent || cs.textIndent) && hasTextSignal) {
    const ti = (inline.textIndent || cs.textIndent).trim()
    if (ti === '2em') v.indent.push(true)
    else if (ti === '0px' || ti === '0') v.indent.push(false)
    else if (fontSize && px(ti) != null) v.indent.push(Math.abs(px(ti)! / fontSize - 2) < 0.2)
  }

  const isBold = isBoldWeight(cs.fontWeight)
  if (color && !isNearWhite(color) && hasColorSignal) {
    if (tag === 'p' || (tag === 'span' && !isBold && text.length > 2)) v.textColor.push(color)
    if (fontSize && fontSize <= 13) v.muted.push(color)
  }
}

/**
 * 从文章全文 HTML 提取排版风格。
 * 找不到正文容器返回 null。
 */
export function extractPreset(html: string, name: string): ExtractedStyle | null {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const content =
    doc.getElementById('js_content') ??
    doc.querySelector<HTMLElement>('.rich_media_content, [data-role="outer"], article')
  if (!content) return null

  const v = newVotes()
  const imported = newImportedCandidates()
  const els = content.querySelectorAll<HTMLElement>('*')
  let signalCount = 0
  for (const el of els) {
    if (!el.style) continue
    if (isHiddenFromArticle(el, content)) continue
    if (el.style.cssText && hasSignal(el.style)) signalCount += 1
    else if (TEXT_TAGS.has(el.tagName.toLowerCase()) && hasStyledAncestor(el, content)) signalCount += 1
    collectElement(el, v, content)
    collectImportedElement(el, content, imported)
  }

  const accent = mode(v.accent)
  const textColor = mode(v.textColor)
  const fontSize = clamp(Math.round(mode(v.fontSize) ?? DEFAULT_TUNING.fontSize), 14, 18)
  const lineHeight = clamp(mode(v.lineHeight) ?? DEFAULT_TUNING.lineHeight, 1.5, 2.3)
  const paraSpacing = clamp(mode(v.paraSpacing) ?? DEFAULT_TUNING.paraSpacing, 0.8, 2.4)

  const layout: LayoutStyle = {
    ...DEFAULT_LAYOUT,
    h1: mode(v.h1) ?? DEFAULT_LAYOUT.h1,
    h2: mode(v.h2) ?? DEFAULT_LAYOUT.h2,
    quote: mode(v.quote) ?? DEFAULT_LAYOUT.quote,
    quoteNeutral: mode(v.quoteNeutral) ?? false,
    strong: mode(v.strong) ?? DEFAULT_LAYOUT.strong,
    indent: mode(v.indent) ?? false,
  }

  let titleHash = 2166136261
  for (let i = 0; i < name.length; i += 1) {
    titleHash ^= name.charCodeAt(i)
    titleHash = Math.imul(titleHash, 16777619)
  }

  const preset: StylePreset = {
    id: `imported-title-${(titleHash >>> 0).toString(36)}`,
    name: name.slice(0, 12) || '导入的样式',
    // 无强调色时用正文字色做主题色（朴素文章的主色不应是无中生有的绿）
    primary: accent ?? textColor ?? '#07c160',
    primarySoft: softFromHex(accent ?? textColor ?? '#07c160'),
    text: textColor ?? '#3f3f3f',
    muted: mode(v.muted) ?? '#9a9a9a',
    serif: mode(v.serif) ?? false,
    builtin: false,
    layout,
    importedStyles: importedOverrides(content, imported),
  }

  const hasTextDesign =
    v.textColor.length > 0 ||
    v.lineHeight.length > 0 ||
    v.paraSpacing.length > 0 ||
    v.serif.length > 0 ||
    v.indent.length > 0

  const plain =
    v.accent.length === 0 &&
    v.h1.length === 0 &&
    v.h2.length === 0 &&
    v.quote.length === 0 &&
    v.strong.length === 0 &&
    !hasTextDesign &&
    signalCount < 6

  return {
    preset,
    tuning: { fontSize, lineHeight, paraSpacing },
    plain,
  }
}
