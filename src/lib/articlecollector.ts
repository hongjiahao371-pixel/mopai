import type { ArticleHtml } from './styleimport'

export const COLLECTOR_PREFIX = 'MOPAI_ARTICLE_V1\n'
const MAX_COLLECTOR_BYTES = 10 * 1024 * 1024

interface CollectorPayload {
  type: 'mopai-article'
  version: 1
  title?: string
  author?: string
  sourceUrl?: string
  html: string
}

function isCollectorPayload(value: unknown): value is CollectorPayload {
  if (!value || typeof value !== 'object') return false
  const payload = value as Record<string, unknown>
  return (
    payload.type === 'mopai-article' &&
    payload.version === 1 &&
    typeof payload.html === 'string' &&
    payload.html.length > 0
  )
}

/** 解析墨排采集器写入剪贴板的纯文本协议。 */
export function parseCollectorText(text: string): ArticleHtml {
  const raw = text.trim()
  if (!raw.startsWith(COLLECTOR_PREFIX.trim())) {
    throw new Error('剪贴板里没有墨排采集结果')
  }
  if (new Blob([raw]).size > MAX_COLLECTOR_BYTES) {
    throw new Error('采集结果超过 10MB，请精简文章后重试')
  }

  let value: unknown
  try {
    value = JSON.parse(raw.slice(COLLECTOR_PREFIX.length))
  } catch {
    throw new Error('采集结果已损坏，请重新采集')
  }
  if (!isCollectorPayload(value)) {
    throw new Error('无法识别采集结果，请更新墨排采集器')
  }

  return {
    title: value.title?.trim() || '公众号文章',
    author: value.author?.trim() || '',
    html: value.html,
  }
}

export async function readCollectorClipboard(): Promise<ArticleHtml> {
  if (!navigator.clipboard?.readText) {
    throw new Error('当前浏览器不支持读取剪贴板，请改用粘贴源码')
  }
  try {
    return parseCollectorText(await navigator.clipboard.readText())
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotAllowedError') {
      throw new Error('浏览器未允许读取剪贴板，请在展开的输入框中按 Cmd+V 粘贴采集结果')
    }
    throw error
  }
}
