import type { IncomingMessage, ServerResponse } from 'node:http'

export declare function validateArticleUrl(raw: string): URL | null
export declare function inspectArticleHtml(html: string):
  | { ok: true; error?: undefined }
  | { ok: false; error: string }
export declare function handleArticleFetch(req: IncomingMessage, res: ServerResponse): void
