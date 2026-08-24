import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import { extractPreset, fetchArticleHtml } from '@/lib/styleimport'
import { COLLECTOR_PREFIX, parseCollectorText, readCollectorClipboard } from '@/lib/articlecollector'
import type { StylePreset, Tuning } from '@/lib/themes'

export interface ImportSource {
  url?: string
  html?: string
  clipboard?: boolean
}

/**
 * 从公众号文章导入排版风格。
 * url 走 /api/article 代理抓取；html 是「粘贴源码」兜底，两者共用同一套解析。
 */
export function useStyleImport({
  onImported,
}: {
  onImported: (preset: StylePreset, tuning: Tuning) => void
}) {
  const [importing, setImporting] = useState(false)

  const importFromArticle = useCallback(
    async (source: ImportSource) => {
      if (importing) return false
      setImporting(true)
      try {
        let title = ''
        let html = ''
        if (source.clipboard) {
          const j = await readCollectorClipboard()
          title = j.title
          html = j.html
        } else if (source.html && source.html.trim()) {
          const pasted = source.html.trim()
          if (pasted.startsWith(COLLECTOR_PREFIX.trim())) {
            const j = parseCollectorText(pasted)
            title = j.title
            html = j.html
          } else {
            html = pasted
            title = '粘贴源码'
          }
        } else if (source.url && source.url.trim()) {
          const j = await fetchArticleHtml(source.url.trim())
          title = j.title || '公众号文章'
          html = j.html
        } else {
          toast.error('请输入公众号文章链接，或粘贴网页源码')
          return false
        }

        const out = extractPreset(html, `导入·${title}`)
        if (!out) {
          toast.error('没能找到文章正文，可能是链接已失效')
          return false
        }
        if (out.plain) {
          toast.info('这篇排版比较朴素，提取到接近默认的样式')
        }
        onImported(out.preset, out.tuning)
        return true
      } catch (err) {
        toast.error(err instanceof Error ? err.message : '导入失败，请稍后重试')
        return false
      } finally {
        setImporting(false)
      }
    },
    [importing, onImported],
  )

  return { importing, importFromArticle }
}
