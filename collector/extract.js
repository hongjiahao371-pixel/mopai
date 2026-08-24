(() => {
  const content = document.querySelector('#js_content, .rich_media_content, [data-role="outer"], article')
  if (!content) return { ok: false, reason: 'NO_CONTENT' }

  const text = (selector) => {
    const el = document.querySelector(selector)
    return (el && el.textContent ? el.textContent : '').replace(/\u200b/g, '').trim()
  }
  const meta = (selector) => document.querySelector(selector)?.getAttribute('content')?.trim() || ''
  const clone = content.cloneNode(true)

  if (!clone.id) clone.id = 'js_content'
  clone.querySelectorAll('script, style, link, meta, iframe, object, embed, form').forEach((el) => el.remove())
  clone.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase()
      const value = attr.value.trim().toLowerCase()
      if (name.startsWith('on') || name === 'srcdoc') el.removeAttribute(attr.name)
      if ((name === 'href' || name === 'src') && value.startsWith('javascript:')) {
        el.removeAttribute(attr.name)
      }
    }
    if (el.tagName === 'IMG') {
      const source = el.getAttribute('data-src') || el.getAttribute('src')
      if (source) el.setAttribute('src', source)
    }
  })

  return {
    ok: true,
    type: 'mopai-article',
    version: 1,
    title:
      text('#activity-name') ||
      meta('meta[property="og:title"]') ||
      document.title.replace(/\s*[-_]\s*微信公众平台\s*$/, '').trim() ||
      '公众号文章',
    author: text('#js_name') || text('.rich_media_meta_text') || '',
    sourceUrl: location.href,
    html: clone.outerHTML,
  }
})()
