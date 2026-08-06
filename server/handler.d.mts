import type { IncomingMessage, ServerResponse } from 'node:http'

export declare function validateArticleUrl(raw: string): URL | null
export declare function handleArticleFetch(req: IncomingMessage, res: ServerResponse): void
