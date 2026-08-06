// 从公众号文章 HTML 反向提取排版风格（配色 + 排版骨架 + 字号行距）
// 思路：正文是全内联样式（微信后台会剥 <style> 和 class），
// 统计各元素的内联样式特征，用「票数众数」挑出最可信的设定。
import {
  DEFAULT_LAYOUT,
  DEFAULT_TUNING,
  softFromHex,
  type LayoutStyle,
  type StylePreset,
  type Tuning,
} from './themes'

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
  const rgb = s.match(/^rgba?\(\s*(\d+)\s*[,\s]\s*(\d+)\s*[,\s]\s*(\d+)/)
  if (rgb) {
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

function isHeadingLike(el: HTMLElement): boolean {
  const text = (el.textContent ?? '').trim()
  if (!text || text.length > 40) return false
  const cs = el.style
  return (
    Boolean(px(cs.fontSize) && px(cs.fontSize)! >= 17) ||
    Boolean(cs.fontWeight && cs.fontWeight !== '400' && cs.fontWeight !== 'normal') ||
    Boolean(cs.borderBottom && px(cs.borderBottomWidth)) ||
    Boolean(cs.background && isVisibleAccent(normalizeColor(cs.background))) ||
    Boolean(cs.textAlign === 'center' && cs.letterSpacing && cs.letterSpacing !== 'normal')
  )
}

function classifyHeading(el: HTMLElement, v: SignatureVotes) {
  const cs = el.style
  const top = px(cs.borderTopWidth)
  const bottom = px(cs.borderBottomWidth)
  const bottomColor = normalizeColor(cs.borderBottomColor)
  const background = normalizeColor(cs.background) ?? normalizeColor(cs.backgroundColor)
  const bold = cs.fontWeight === '700' || cs.fontWeight === '600' || cs.fontWeight === 'bold'
  const fontSize = px(cs.fontSize)

  // 双线章节符：上下都有实线边框（h1 chapter）
  if (top && bottom && top > 0 && bottom > 0) {
    v.h1.push('chapter')
    return
  }

  // 居中大标题：居中 + 加粗 + 字号明显大于正文（h1 center）
  if (cs.textAlign === 'center' && bold && fontSize && fontSize >= 17) {
    v.h1.push('center')
    return
  }

  // 其余按 h2 形态归类
  const left = px(cs.borderLeftWidth)
  const leftColor = normalizeColor(cs.borderLeftColor)
  if (background && isVisibleAccent(background) && px(cs.borderRadius) != null && (px(cs.padding) ?? px(cs.paddingTop)) != null) {
    v.h2.push('badge')
  } else if (left && left > 2 && leftColor && isVisibleAccent(leftColor)) {
    v.h2.push('bar')
  } else if (bottom && bottom > 1 && bottomColor && isVisibleAccent(bottomColor)) {
    v.h2.push('underline')
  } else if (cs.textAlign === 'center' && cs.letterSpacing && cs.letterSpacing !== 'normal') {
    v.h2.push('center')
  } else if (bottom && bottom <= 1) {
    v.h2.push('plain')
  }
}

function classifyQuote(el: HTMLElement, v: SignatureVotes) {
  const cs = el.style
  const background = normalizeColor(cs.background) ?? normalizeColor(cs.backgroundColor)
  const left = px(cs.borderLeftWidth)
  const leftColor = normalizeColor(cs.borderLeftColor)

  if (background && px(cs.borderRadius) != null && (px(cs.padding) ?? px(cs.paddingTop)) != null) {
    v.quote.push('card')
    // 浅灰/浅色底是微信默认引用卡片，走中性灰卡渲染而非主题色
    v.quoteNeutral.push(!isVisibleAccent(background))
  } else if (left && left > 2 && leftColor && isVisibleAccent(leftColor)) {
    v.quote.push('border')
  } else if (cs.textAlign === 'center' && cs.fontWeight && cs.fontWeight !== '400') {
    v.quote.push('center')
  } else if (left && left > 2) {
    v.quote.push('border')
  }
}

function classifyStrong(el: HTMLElement, v: SignatureVotes) {
  const cs = el.style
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

/** 采集单个元素上的所有样式信号 */
function collectElement(el: HTMLElement, v: SignatureVotes) {
  const cs = el.style
  const tag = el.tagName.toLowerCase()
  const text = (el.textContent ?? '').trim()
  const fontSize = px(cs.fontSize)
  const color = normalizeColor(cs.color)
  const background = normalizeColor(cs.background) ?? normalizeColor(cs.backgroundColor)
  const isText = TEXT_TAGS.has(tag)
  // 微信默认标题的红边是无意识默认，不当作设计主色
  const wechatDefaultHeading = isWechatDefaultHeading(el)

  // 配色：边框/背景里的可见强调色 → 主色候选
  if (!wechatDefaultHeading) {
    for (const side of ['borderTop', 'borderLeft', 'borderRight', 'borderBottom'] as const) {
      const w = px(cs[`${side}Width`] as string)
      const c = normalizeColor(cs[`${side}Color`] as string)
      if (w && w > 1 && isVisibleAccent(c)) v.accent.push(c!)
    }
    if (background && isVisibleAccent(background)) v.accent.push(background)
  }

  // 排版骨架：对全部元素判断（strong 不在 TEXT_TAGS 里，放 return 之前）
  if (tag === 'strong') {
    classifyStrong(el, v)
  } else if (tag === 'blockquote') {
    classifyQuote(el, v)
  } else if (isHeadingLike(el)) {
    classifyHeading(el, v)
  }

  if (!isText) return

  // 衬线判定：正文里出现衬线字体族（sans-serif 不算）
  if (text && cs.fontFamily) {
    v.serif.push(isSerifFont(cs.fontFamily))
  }

  if (fontSize) v.fontSize.push(fontSize)
  const lh = lineHeightEm(cs.lineHeight, fontSize)
  if (lh) v.lineHeight.push(lh)
  const bottom = bottomMarginEm(cs.margin, cs.marginBottom, fontSize)
  if (bottom != null && (tag === 'p' || tag === 'li')) v.paraSpacing.push(bottom)

  // 中文文章常用首行缩进：2em 有缩进、0px 明确无缩进
  if (tag === 'p' && cs.textIndent) {
    const ti = cs.textIndent.trim()
    if (ti === '2em') v.indent.push(true)
    else if (ti === '0px' || ti === '0') v.indent.push(false)
  }

  const isBold = cs.fontWeight === '700' || cs.fontWeight === '600' || cs.fontWeight === 'bold'
  if (color && !isNearWhite(color)) {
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
  const content = doc.getElementById('js_content')
  if (!content) return null

  const v = newVotes()
  const els = content.querySelectorAll<HTMLElement>('*')
  let signalCount = 0
  for (const el of els) {
    if (!el.style || !el.style.cssText) continue
    if (hasSignal(el.style)) signalCount += 1
    collectElement(el, v)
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

  const preset: StylePreset = {
    id: `imported-${Date.now()}`,
    name: name.slice(0, 12) || '导入的样式',
    // 无强调色时用正文字色做主题色（朴素文章的主色不应是无中生有的绿）
    primary: accent ?? textColor ?? '#07c160',
    primarySoft: softFromHex(accent ?? textColor ?? '#07c160'),
    text: textColor ?? '#3f3f3f',
    muted: mode(v.muted) ?? '#9a9a9a',
    serif: mode(v.serif) ?? false,
    builtin: false,
    layout,
  }

  const plain =
    v.accent.length === 0 &&
    v.h1.length === 0 &&
    v.h2.length === 0 &&
    v.quote.length === 0 &&
    v.strong.length === 0 &&
    signalCount < 6

  return {
    preset,
    tuning: { fontSize, lineHeight, paraSpacing },
    plain,
  }
}
