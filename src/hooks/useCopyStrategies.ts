import { useState } from 'react'
import JSZip from 'jszip'
import { toast } from 'sonner'
import { htmlToPlainText, writeWeChatClipboard } from '@/lib/clipboard'
import { renderMarkdown } from '@/lib/md2html'
import { compressBlob } from '@/lib/imageCompress'
import { parseImageDataUri } from '@/lib/imageDataUri'
import type { StylePreset, Tuning } from '@/lib/themes'

const COPIED_RESET_MS = 2000

interface CopyDeps {
  /** 已经渲染好的 HTML（用于默认复制） */
  html: string
  /** 当前 markdown 原文（用于 text/plain 兜底） */
  markdown: string
  /** 图片映射：占位符 → base64 */
  imageMap: Record<string, string>
  preset: StylePreset
  serif: boolean
  tuning: Tuning
}

/**
 * 公众号排版的核心交付路径。
 * 三种复制模式：默认 / 不带图 / 流畅优先。
 * 加上图片 zip 导出，文件名对应占位框编号。
 *
 * 默认优先写入 text/html 富文本；不支持 ClipboardItem 时再退回到 DOM 选择复制。
 */
export function useCopyStrategies() {
  const [copied, setCopied] = useState(false)

  const flashCopied = () => {
    setCopied(true)
    setTimeout(() => setCopied(false), COPIED_RESET_MS)
  }

  /** 默认：带图复制，直接写入公众号友好的富文本 HTML */
  const copy = async ({ html, markdown }: CopyDeps) => {
    const ok = await writeWeChatClipboard(html, htmlToPlainText(html) || markdown)

    if (ok) {
      flashCopied()
      toast.success('已复制排版，去公众号后台粘贴吧', {
        description: '带图粘贴时公众号会逐张上传图片，转圈完成前请不要操作',
      })
    } else {
      toast.error('复制失败，请手动在预览区全选复制（Ctrl+A / Ctrl+C）')
    }
  }

  /** 不带图复制：所有图片换成占位框，配图多时粘贴不卡 */
  const copyWithoutImages = async ({ markdown, preset, serif, tuning }: CopyDeps) => {
    const stripped = renderMarkdown(markdown, {
      theme: preset,
      serif,
      tuning,
      stripImages: true,
    })
    try {
      const ok = await writeWeChatClipboard(stripped, htmlToPlainText(stripped) || markdown)
      if (!ok) throw new Error('copy failed')
      flashCopied()
      toast.success('已复制（图片为占位框），到公众号后台粘贴后对号上传图片')
    } catch {
      toast.error('复制失败，请检查浏览器剪贴板权限')
    }
  }

  /** 带图复制（流畅优先）：剪贴板里的图片再压一档，微信逐张处理更快 */
  const copyCompactImages = async ({
    markdown,
    imageMap,
    preset,
    serif,
    tuning,
  }: CopyDeps) => {
    try {
      const compactMap: Record<string, string> = {}
      for (const [key, uri] of Object.entries(imageMap)) {
        try {
          const blob = await (await fetch(uri)).blob()
          // GIF 保持原样，其余压到 900px / 0.7
          compactMap[key] = blob.type === 'image/gif' ? uri : await compressBlob(blob, 900, 0.7)
        } catch {
          compactMap[key] = uri
        }
      }
      const compactHtml = renderMarkdown(markdown, {
        theme: preset,
        serif,
        tuning,
        images: compactMap,
      })
      const ok = await writeWeChatClipboard(compactHtml, htmlToPlainText(compactHtml) || markdown)
      if (!ok) throw new Error('copy failed')
      flashCopied()
      toast.success('已复制（流畅优先），图片已进一步压缩', {
        description: '粘贴后公众号仍会逐张上传图片，请等转圈完成',
      })
    } catch {
      toast.error('复制失败，请检查浏览器剪贴板权限')
    }
  }

  /** 导出全部图片为 zip，文件名与占位框编号一一对应 */
  const exportImages = async ({ imageMap }: CopyDeps) => {
    const entries = Object.entries(imageMap)
    if (entries.length === 0) {
      toast.error('当前没有可导出的图片')
      return
    }
    try {
      const zip = new JSZip()
      let exportedCount = 0
      for (const [key, uri] of entries) {
        const num = key.replace('img://', '')
        const parsed = parseImageDataUri(uri)
        if (!parsed) continue
        zip.file(`图片${num}.${parsed.extension}`, parsed.base64, { base64: true })
        exportedCount += 1
      }
      if (exportedCount === 0) {
        toast.error('没有识别到可导出的图片数据')
        return
      }
      const blob = await zip.generateAsync({ type: 'blob' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = '公众号图片.zip'
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 0)
      toast.success(`已导出 ${exportedCount} 张图片，文件名对应占位框编号`)
      if (exportedCount < entries.length) {
        toast.warning(`${entries.length - exportedCount} 张图片数据无法识别，未写入 ZIP`)
      }
    } catch {
      toast.error('导出失败，请重试')
    }
  }

  return { copied, copy, copyWithoutImages, copyCompactImages, exportImages }
}
