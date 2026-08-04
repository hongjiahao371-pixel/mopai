import mammoth from 'mammoth'
import TurndownService from 'turndown'
import { strikethrough, tables } from 'turndown-plugin-gfm'

export interface DocxImportResult {
  /** 解析出的 Markdown（图片已替换为 img://N 占位符） */
  markdown: string
  /** 占位符 → base64 data URI 的映射，渲染时还原 */
  images: Record<string, string>
  imageCount: number
  /** 所有图片压缩后的估算字节数（用于提示用户） */
  totalImageBytes: number
  /** 因单图过大被熔断、未内嵌的图片数量（预览中显示为空白占位） */
  droppedImages: number
  /** mammoth 的解析告警（不认识的样式等），仅供排查 */
  warnings: string[]
}

/** 公众号正文图片显示宽度上限，超过的缩放 */
const MAX_IMAGE_WIDTH = 1080
const JPEG_QUALITY = 0.85
/** 单张图原始字节数超过这个值就不解码（防止标签页 OOM），换占位图 */
const MAX_SINGLE_IMAGE_BYTES = 20 * 1024 * 1024
/** 超大图熔断后的 1×1 占位图，用户会在预览里发现空白并去后台补图 */
const PLACEHOLDER_PIXEL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

/** 大数组转 base64 必须分块，一次性展开会触发参数数量上限 */
function uint8ToBase64(bytes: Uint8Array): string {
  let binary = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(binary)
}

/**
 * 从 Blob 压缩图片为 JPEG data URI。
 * 用 createImageBitmap 原生重采样，全尺寸位图用完立刻 close() 释放；
 * 解码失败（EMF/WMF 等浏览器不认的格式）时原样转 base64 内嵌。
 */
export async function compressBlob(
  blob: Blob,
  maxWidth: number = MAX_IMAGE_WIDTH,
  quality: number = JPEG_QUALITY,
): Promise<string> {
  try {
    let bmp = await createImageBitmap(blob)
    if (bmp.width > maxWidth) {
      const w = maxWidth
      const h = Math.max(1, Math.round((bmp.height * maxWidth) / bmp.width))
      bmp.close() // 立刻释放全尺寸位图
      bmp = await createImageBitmap(blob, {
        resizeWidth: w,
        resizeHeight: h,
        resizeQuality: 'high',
      })
    }
    const canvas = document.createElement('canvas')
    canvas.width = bmp.width
    canvas.height = bmp.height
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      bmp.close()
      throw new Error('no canvas 2d context')
    }
    // 先铺白底，避免透明 PNG 转 JPEG 后背景变黑
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(bmp, 0, 0)
    bmp.close()
    return canvas.toDataURL('image/jpeg', quality)
  } catch {
    const bytes = new Uint8Array(await blob.arrayBuffer())
    return `data:${blob.type};base64,${uint8ToBase64(bytes)}`
  }
}

/** data URI 长度换算成原始字节的估算值（base64 膨胀约 4/3） */
function estimateBytes(dataUri: string): number {
  return Math.round(dataUri.length * 0.75)
}

/** mammoth 的图片对象：d.ts 没标全，这里补上我们用的二进制读取方法 */
interface MammothImage {
  contentType: string
  readAsArrayBuffer: () => Promise<Uint8Array>
}

/**
 * Word 转出的表格通常没有表头行（<thead>/<th>），
 * 而 Markdown 表格必须有表头，这里统一把第一行提升为表头。
 */
function promoteTableHeaders(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  doc.querySelectorAll('table').forEach((table) => {
    // 单元格里的 <p> 会让 Markdown 表格断行，先拆平
    table.querySelectorAll('td p, th p').forEach((p) => {
      p.replaceWith(...Array.from(p.childNodes))
    })
    // 没有表头行时把第一行提升为表头（Markdown 表格必须有表头）
    if (table.querySelector('thead') || table.rows.length === 0) return
    const firstRow = table.rows[0]
    const thead = doc.createElement('thead')
    const tr = doc.createElement('tr')
    Array.from(firstRow.cells).forEach((cell) => {
      const th = doc.createElement('th')
      th.innerHTML = cell.innerHTML
      tr.appendChild(th)
    })
    thead.appendChild(tr)
    table.insertBefore(thead, table.firstChild)
    firstRow.remove()
  })
  return doc.body.innerHTML
}

/**
 * 把 .docx 解析成 Markdown：
 * - 标题 1/2/3（含中文章节样式名）→ # / ## / ###
 * - 引用样式 → blockquote（本工具渲染为金句卡片）
 * - 加粗 / 斜体 / 删除线 / 列表 / 表格 → 对应 MD 语法
 * - 图片提取为 base64，正文里只留 img://N 占位符，避免编辑器被超长 base64 刷屏
 *
 * 大文件内存控制（200MB 文档也能跑）：
 * 图片全程走二进制（Uint8Array → Blob → createImageBitmap），
 * 不经过原始 base64 大字符串；单图超限熔断；压缩逐张进行、逐张释放。
 */
export async function docxToMarkdown(file: File): Promise<DocxImportResult> {
  const arrayBuffer = await file.arrayBuffer()
  let droppedImages = 0

  const { value: html, messages } = await mammoth.convertToHtml(
    { arrayBuffer },
    {
      styleMap: [
        "p[style-name='Heading 1'] => h1:fresh",
        "p[style-name='Heading 2'] => h2:fresh",
        "p[style-name='Heading 3'] => h3:fresh",
        "p[style-name='标题 1'] => h1:fresh",
        "p[style-name='标题 2'] => h2:fresh",
        "p[style-name='标题 3'] => h3:fresh",
        "p[style-name='Quote'] => blockquote:fresh",
        "p[style-name='引用'] => blockquote:fresh",
        "p[style-name='Intense Quote'] => blockquote:fresh",
        "r[style-name='Strong'] => strong",
      ],
      convertImage: mammoth.images.imgElement(async (image) => {
        const img = image as unknown as MammothImage
        // 直接读二进制，不生成原始 base64 大字符串（20MB 的图能省 50MB+ 内存）
        const bytes = await img.readAsArrayBuffer()
        if (bytes.byteLength > MAX_SINGLE_IMAGE_BYTES) {
          droppedImages += 1
          return { src: PLACEHOLDER_PIXEL }
        }
        // 动图 GIF 重编码会丢帧，原样内嵌
        if (img.contentType === 'image/gif') {
          return { src: `data:image/gif;base64,${uint8ToBase64(bytes)}` }
        }
        const compressed = await compressBlob(new Blob([bytes as BlobPart], { type: img.contentType }))
        return { src: compressed }
      }),
    },
  )

  const td = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    bulletListMarker: '-',
    emDelimiter: '*',
  })
  td.use([tables, strikethrough])

  const rawMd = td.turndown(promoteTableHeaders(html))

  // 图片换成占位符，data URI 存进映射表
  const images: Record<string, string> = {}
  let n = 0
  const markdown = rawMd
    .replace(/!\[([^\]]*)\]\((data:image\/[^)\s]+)\)/g, (_m, alt: string, src: string) => {
      n += 1
      const key = `img://${n}`
      images[key] = src
      return `![${alt || `图片 ${n}`}](${key})`
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  return {
    markdown,
    images,
    imageCount: n,
    totalImageBytes: Object.values(images).reduce((sum, uri) => sum + estimateBytes(uri), 0),
    droppedImages,
    warnings: messages.map((m) => m.message),
  }
}
