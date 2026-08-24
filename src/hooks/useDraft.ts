import { useEffect, useState } from 'react'
import { loadDraft, persistDraft } from '@/lib/presets'
import { SAMPLE_MARKDOWN } from '@/lib/sample'

/**
 * 草稿状态：恢复本地草稿（否则载入示例），500ms 防抖落盘。
 * 不关心图片、不关心预设——纯草稿生命周期。
 */
export function useDraft() {
  const [markdown, setMarkdown] = useState<string>(() => loadDraft() ?? SAMPLE_MARKDOWN)
  const [savedAt, setSavedAt] = useState<Date | null>(null)
  const [saveFailed, setSaveFailed] = useState(false)

  useEffect(() => {
    const timer = setTimeout(() => {
      const saved = persistDraft(markdown)
      setSaveFailed(!saved)
      if (saved) setSavedAt(new Date())
    }, 500)
    return () => clearTimeout(timer)
  }, [markdown])

  return { markdown, setMarkdown, savedAt, saveFailed }
}
