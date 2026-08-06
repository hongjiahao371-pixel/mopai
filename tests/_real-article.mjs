import { JSDOM } from 'jsdom'
const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { url: 'http://localhost/' })
globalThis.DOMParser = class { parseFromString(html, type) { return new dom.window.DOMParser().parseFromString(html, type) } }

// 动态 import 编译后的解析器（用 vitest 跑 ts 不方便，这里借 vitest 的转译）
const { extractPreset } = await import('../src/lib/styleimport.ts').catch(() => ({}))
if (!extractPreset) {
  console.log('[需要 ts 运行时，改用 vitest 跑]')
  process.exit(0)
}
