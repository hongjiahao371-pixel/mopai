import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { clearImageMap, loadImageMap } from '@/lib/imagedb'
import { loadDraft } from '@/lib/presets'

const IDB_BUDGET = 20 * 1024 * 1024 // 20MB，超出就放弃恢复、提示用户去后台补图

/**
 * docx 导入的图片映射（img://N → base64）。
 * - 挂载时如果草稿里还有占位符，从 IndexedDB 恢复
 * - 草稿里彻底没有占位符了，自动清掉 IDB + 内存映射
 * 任何一步失败都静默降级：图片丢了顶多预览显示占位框，不影响写作。
 */
export function useImageMap(markdown: string) {
  const [imageMap, setImageMap] = useState<Record<string, string>>({})

  // 挂载时恢复：仅当草稿里还在引用占位符才有恢复意义
  useEffect(() => {
    const draft = loadDraft()
    if (!draft || !draft.includes('img://')) return
    loadImageMap().then((map) => {
      if (!map || Object.keys(map).length === 0) return
      const totalChars = Object.values(map).reduce((sum, uri) => sum + uri.length, 0)
      if (totalChars > IDB_BUDGET) {
        clearImageMap()
        toast.warning('上次导入的图片体积过大已释放，请在公众号后台手动补图')
        return
      }
      setImageMap(map)
    })
  }, [])

  // 草稿不再包含占位符时清理（用户全删了图片段落、或者整篇都删了）。
  // 这是 markdown 变更衍生的清理逻辑——markdown 已经在变了，再 setState 一次不会引入额外渲染
  useEffect(() => {
    if (!markdown.includes('img://')) {
      clearImageMap()
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setImageMap((prev) => (Object.keys(prev).length > 0 ? {} : prev))
    }
  }, [markdown])

  return { imageMap, setImageMap }
}
