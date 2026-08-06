import { useState, type RefObject } from 'react'
import JSZip from 'jszip'
import { toast } from 'sonner'
import { renderMarkdown } from '@/lib/md2html'
import { compressBlob } from '@/lib/imageCompress'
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
 * 默认复制用 execCommand('copy')（选中预览 DOM）—— 粘贴到公众号后台
 * 兼容性最好；ClipboardItem 在某些浏览器 / 安全上下文下会失败。
 */
export function useCopyStrategies(previewRef: RefObject<HTMLDivElement | null>) {
  const [copied, setCopied] = useState(false)

  const flashCopied = () => {
    setCopied(true)
    setTimeout(() => setCopied(false), COPIED_RESET_MS)
  }

  /** 默认：带图复制，走 DOM 选中 + execCommand，公众号粘贴最稳 */
  const copy = async ({ html, markdown }: CopyDeps) => {
    const node = previewRef.current
    if (!node) return

    const selection = window.getSelection()
    const range = document.createRange()
    range.selectNodeContents(node)
    selection?.removeAllRanges()
    selection?.addRange(range)
    let ok = false
    try {
      ok = document.execCommand('copy')
    } catch {
      ok = false
    }
    selection?.removeAllRanges()

    if (!ok) {
      try {
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/html': new Blob([html], { type: 'text/html' }),
            'text/plain': new Blob([markdown], { type: 'text/plain' }),
          }),
        ])
        ok = true
      } catch {
        ok = false
      }
    }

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
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([stripped], { type: 'text/html' }),
          'text/plain': new Blob([markdown], { type: 'text/plain' }),
        }),
      ])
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
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([compactHtml], { type: 'text/html' }),
          'text/plain': new Blob([markdown], { type: 'text/plain' }),
        }),
      ])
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
      for (const [key, uri] of entries) {
        const num = key.replace('img://', '')
        const m = uri.match(/^data:image\/(\w+);base64,(.*)$/s)
        if (!m) continue
        const ext = m[1] === 'jpeg' ? 'jpg' : m[1]
        zip.file(`图片${num}.${ext}`, m[2], { base64: true })
      }
      const blob = await zip.generateAsync({ type: 'blob' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = '公众号图片.zip'
      a.click()
      URL.revokeObjectURL(url)
      toast.success(`已导出 ${entries.length} 张图片，文件名对应占位框编号`)
    } catch {
      toast.error('导出失败，请重试')
    }
  }

  return { copied, copy, copyWithoutImages, copyCompactImages, exportImages }
}
