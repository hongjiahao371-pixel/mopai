/**
 * 图片压缩工具：createImageBitmap 原生重采样 + canvas 转 JPEG。
 * 从 docx.ts 抽出，供复制策略（压缩用户贴的图）和 docx 解析（压缩 Word 抽出的图）共用，
 * 避免 useCopyStrategies 静态引用把 mammoth/turndown 拖进主包。
 */

export const MAX_IMAGE_WIDTH = 1080
export const JPEG_QUALITY = 0.85

/** 大数组转 base64 必须分块，一次性展开会触发参数数量上限 */
export function uint8ToBase64(bytes: Uint8Array): string {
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
