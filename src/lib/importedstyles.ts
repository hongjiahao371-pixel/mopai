const SAFE_PROPERTIES = new Set([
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
  'box-sizing',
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
  'gap',
  'justify-content',
  'letter-spacing',
  'line-height',
  'margin',
  'margin-bottom',
  'margin-left',
  'margin-right',
  'margin-top',
  'max-width',
  'min-width',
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

/** 样式会进入最终公众号 HTML，只允许纯视觉属性和不含外部 URL 的值。 */
export function sanitizeImportedStyle(raw: string | null | undefined): string {
  const out: string[] = []
  const seen = new Set<string>()
  for (const declaration of (raw ?? '').split(';')) {
    const colon = declaration.indexOf(':')
    if (colon <= 0) continue
    const property = declaration.slice(0, colon).trim().toLowerCase()
    const value = declaration.slice(colon + 1).trim()
    if (!SAFE_PROPERTIES.has(property) || !value || seen.has(property)) continue
    if (/url\s*\(|expression\s*\(|javascript:|[<>]/i.test(value)) continue
    if (property === 'display' && /^(none|contents)$/i.test(value)) continue
    seen.add(property)
    out.push(`${property}: ${value}`)
  }
  return out.join('; ')
}

export function styleFromDeclaration(style: CSSStyleDeclaration): string {
  const declarations: string[] = []
  for (let i = 0; i < style.length; i += 1) {
    const property = style.item(i)
    declarations.push(`${property}: ${style.getPropertyValue(property)}`)
  }
  return sanitizeImportedStyle(declarations.join(';'))
}
