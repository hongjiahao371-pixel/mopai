const DISPLAYABLE_IMAGE_MIMES = new Set([
  'image/avif',
  'image/bmp',
  'image/gif',
  'image/jpeg',
  'image/png',
  'image/svg+xml',
  'image/webp',
  'image/x-icon',
])

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/svg+xml': 'svg',
  'image/vnd.microsoft.icon': 'ico',
  'image/x-emf': 'emf',
  'image/x-icon': 'ico',
  'image/x-wmf': 'wmf',
}

export interface ParsedImageDataUri {
  mime: string
  extension: string
  base64: string
}

export function isDisplayableImageMime(mime: string): boolean {
  return DISPLAYABLE_IMAGE_MIMES.has(mime.toLowerCase())
}

export function parseImageDataUri(uri: string): ParsedImageDataUri | null {
  const match = uri.match(/^data:(image\/[a-z0-9.+-]+);base64,(.*)$/is)
  if (!match) return null
  const mime = match[1].toLowerCase()
  const fallback = mime
    .slice('image/'.length)
    .replace(/^x-/, '')
    .replace(/\+xml$/, '')
    .replace(/[^a-z0-9]+/g, '')
  return {
    mime,
    extension: EXTENSIONS[mime] ?? (fallback || 'img'),
    base64: match[2],
  }
}

export function isDisplayableImageDataUri(uri: string): boolean {
  const parsed = parseImageDataUri(uri)
  if (parsed) return isDisplayableImageMime(parsed.mime)
  return !/^data:image\//i.test(uri)
}
