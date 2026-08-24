import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import { saveImageMap } from '@/lib/imagedb'
import { SAMPLE_MARKDOWN } from '@/lib/sample'

// docx 解析依赖 mammoth + turndown（合计数百 KB），且只在用户导入 Word 时才用。
// 动态 import 让它们拆到独立 chunk，首屏不加载。

const SIZE_LIMIT_HARD = 200 * 1024 * 1024
const SIZE_WARN = 50 * 1024 * 1024
const IMAGES_SIZE_WARN = 6 * 1024 * 1024

/**
 * docx 导入：校验 → 二次确认 → 解析 → 抽图压缩 → 落盘。
 * 图片存到 IDB、正文只留 img://N 占位符，避免编辑器被超长 base64 刷屏。
 */
export function useDocxImport({
  currentMarkdown,
  onSuccess,
}: {
  currentMarkdown: string
  onSuccess: (markdown: string, images: Record<string, string>) => void
}) {
  const [importing, setImporting] = useState(false)

  const importDocx = useCallback(
    async (file: File) => {
      if (!file.name.toLowerCase().endsWith('.docx')) {
        toast.error('只支持 .docx 格式（Word 2007 及以上）')
        return
      }
      if (file.size > SIZE_LIMIT_HARD) {
        toast.error('文档超过 200MB，请先删除文档里的大图或视频再导入（图片可在公众号后台补）')
        return
      }
      const hasContent = currentMarkdown.trim().length > 0 && currentMarkdown !== SAMPLE_MARKDOWN
      if (hasContent && !window.confirm('导入将替换当前草稿，确定继续吗？')) {
        return
      }
      if (file.size > SIZE_WARN) {
        toast.info('大文件解析中，图片逐张压缩，可能需要十几秒，请稍候')
      }
      setImporting(true)
      try {
        const { docxToMarkdown } = await import('@/lib/docx')
        const result = await docxToMarkdown(file)
        const imagesPersisted =
          result.imageCount === 0 ? true : await saveImageMap(result.images)
        onSuccess(result.markdown, result.images)
        if (result.imageCount > 0) {
          const mb = result.totalImageBytes / 1024 / 1024
          const sizeText = mb >= 1 ? `${mb.toFixed(1)}MB` : `${Math.round(result.totalImageBytes / 1024)}KB`
          toast.success(`导入成功，${result.imageCount} 张图片已压缩至 ${sizeText}`)
          if (result.totalImageBytes > IMAGES_SIZE_WARN) {
            toast.warning('图片总体积仍然偏大，粘贴到公众号可能卡顿，建议部分图片在公众号后台手动上传')
          }
        } else {
          toast.success('导入成功')
        }
        if (!imagesPersisted) {
          toast.warning('图片未能保存到浏览器，当前页面仍可使用；刷新前请先导出图片备份')
        }
        if (result.droppedImages > 0) {
          toast.warning(
            `${result.droppedImages} 张图片单张过大（>20MB）未内嵌，预览中显示为空白占位，请在公众号后台手动上传`,
          )
        }
        if (result.unsupportedImages > 0) {
          toast.warning(
            `${result.unsupportedImages} 张图片是 EMF/WMF 等特殊格式，已保留到图片 ZIP，请导出后转成 PNG/JPG 再上传`,
          )
        }
      } catch (err) {
        console.error('docx import failed:', err)
        toast.error('Word 解析失败，请确认文件未加密、未损坏')
      } finally {
        setImporting(false)
      }
    },
    [currentMarkdown, onSuccess],
  )

  return { importDocx, importing }
}
