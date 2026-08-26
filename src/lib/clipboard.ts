const BLOCK_TAGS = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'div',
  'figure',
  'footer',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'li',
  'ol',
  'p',
  'pre',
  'section',
  'table',
  'tr',
  'ul',
])

const STYLE_ALLOWLIST = new Set([
  'align-items',
  'background',
  'background-color',
  'border',
  'border-bottom',
  'border-bottom-color',
  'border-bottom-left-radius',
  'border-bottom-right-radius',
  'border-bottom-style',
  'border-bottom-width',
  'border-color',
  'border-left',
  'border-left-color',
  'border-left-style',
  'border-left-width',
  'border-radius',
  'border-right',
  'border-right-color',
  'border-right-style',
  'border-right-width',
  'border-style',
  'border-top',
  'border-top-color',
  'border-top-left-radius',
  'border-top-right-radius',
  'border-top-style',
  'border-top-width',
  'border-width',
  'border-collapse',
  'color',
  'display',
  'flex',
  'flex-basis',
  'flex-grow',
  'flex-shrink',
  'font-family',
  'font-size',
  'font-style',
  'font-weight',
  'height',
  'letter-spacing',
  'line-height',
  'list-style-type',
  'margin',
  'margin-bottom',
  'margin-left',
  'margin-right',
  'margin-top',
  'max-width',
  'min-width',
  'overflow',
  'overflow-x',
  'padding',
  'padding-bottom',
  'padding-left',
  'padding-right',
  'padding-top',
  'text-align',
  'text-decoration',
  'text-indent',
  'vertical-align',
  'white-space',
  'width',
  'word-break',
])

function isAllowedAttr(el: Element, name: string): boolean {
  if (name === 'style') return true
  if (el.tagName === 'A') return name === 'href' || name === 'target'
  if (el.tagName === 'IMG') return name === 'src' || name === 'alt' || name === 'width' || name === 'height'
  if (el.tagName === 'TH' || el.tagName === 'TD') return name === 'colspan' || name === 'rowspan'
  return false
}

function normalizeStyle(style: CSSStyleDeclaration): string {
  const out: string[] = []
  const seen = new Set<string>()
  const hasMargin = Boolean(style.getPropertyValue('margin'))
  const hasPadding = Boolean(style.getPropertyValue('padding'))
  const hasBorder = Boolean(style.getPropertyValue('border'))
  for (let i = 0; i < style.length; i += 1) {
    const prop = style.item(i).toLowerCase()
    const value = style.getPropertyValue(prop).trim()
    if (!value || seen.has(prop) || !STYLE_ALLOWLIST.has(prop)) continue
    if (hasMargin && prop.startsWith('margin-')) continue
    if (hasPadding && prop.startsWith('padding-')) continue
    if (hasBorder && prop.startsWith('border-')) continue
    seen.add(prop)
    out.push(`${prop}: ${value}`)
  }
  return out.join('; ')
}

/** 公众号后台会剥 class/style 标签；复制前只保留内联样式和少数语义属性。 */
export function prepareWeChatClipboardHtml(html: string): string {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  doc.querySelectorAll('script, style, link, meta, iframe, object, embed').forEach((el) => el.remove())

  doc.body.querySelectorAll<HTMLElement>('*').forEach((el) => {
    const style = normalizeStyle(el.style)
    for (const attr of Array.from(el.attributes)) {
      if (!isAllowedAttr(el, attr.name.toLowerCase())) el.removeAttribute(attr.name)
    }
    if (style) el.setAttribute('style', style)
    else el.removeAttribute('style')
  })

  return doc.body.innerHTML
}

export function wrapClipboardHtml(fragment: string): string {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><!--StartFragment-->${fragment}<!--EndFragment--></body></html>`
}

export function htmlToPlainText(html: string): string {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  const parts: string[] = []

  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent?.replace(/\s+/g, ' ') ?? ''
      if (text.trim()) parts.push(text)
      return
    }
    if (!(node instanceof HTMLElement)) return
    const tag = node.tagName.toLowerCase()
    if (tag === 'br') {
      parts.push('\n')
      return
    }
    if (tag === 'img') {
      const alt = node.getAttribute('alt')
      if (alt) parts.push(`[${alt}]`)
      return
    }
    node.childNodes.forEach(walk)
    if (BLOCK_TAGS.has(tag)) parts.push('\n')
  }

  doc.body.childNodes.forEach(walk)
  return parts
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * execCommand 兜底复制。必须拦截 copy 事件并用 clipboardData.setData
 * 写入干净的 HTML——否则 WebKit/Safari 会把选中内容按「完整计算样式」
 * 重新序列化（每个元素 40+ 条声明，含一堆 -webkit-* 属性），
 * 微信保存/发布时会把这种 style 整串剥掉，排版全部丢失。
 * 详见 2026-08-26 发布样式丢失排查。
 */
function copyViaSelection(fragment: string, payload: string, plain: string): boolean {
  const host = document.createElement('div')
  host.setAttribute('contenteditable', 'true')
  host.style.cssText = 'position: fixed; left: -10000px; top: 0; width: 1px; height: 1px; overflow: hidden;'
  host.innerHTML = fragment
  document.body.appendChild(host)

  const onCopy = (event: ClipboardEvent) => {
    event.preventDefault()
    event.clipboardData?.setData('text/html', payload)
    event.clipboardData?.setData('text/plain', plain)
  }
  document.addEventListener('copy', onCopy)

  const selection = window.getSelection()
  const range = document.createRange()
  range.selectNodeContents(host)
  selection?.removeAllRanges()
  selection?.addRange(range)

  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {
    ok = false
  }

  document.removeEventListener('copy', onCopy)
  selection?.removeAllRanges()
  host.remove()
  return ok
}

export async function writeWeChatClipboard(html: string, plainText?: string): Promise<boolean> {
  const fragment = prepareWeChatClipboardHtml(html)
  const payload = wrapClipboardHtml(fragment)
  const plain = plainText?.trim() || htmlToPlainText(fragment)

  if (navigator.clipboard && typeof ClipboardItem !== 'undefined') {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([payload], { type: 'text/html' }),
          'text/plain': new Blob([plain], { type: 'text/plain' }),
        }),
      ])
      return true
    } catch {
      // 继续走 selection 兜底
    }
  }

  return copyViaSelection(fragment, payload, plain)
}
