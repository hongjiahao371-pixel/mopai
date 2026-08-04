// 用与 src/lib/docx.ts 相同的管线验证解析效果（Node 环境）
import fs from 'node:fs'
import mammoth from 'mammoth'
import TurndownService from 'turndown'
import { strikethrough, tables } from 'turndown-plugin-gfm'

const buffer = fs.readFileSync('testdoc/test.docx')

const { value: html, messages } = await mammoth.convertToHtml(
  { buffer },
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
      const base64 = await image.readAsBase64String()
      return { src: `data:${image.contentType};base64,${base64}` }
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

const rawMd = td.turndown(
  // Node 端没有 DOMParser，用正则模拟 docx.ts 里的表格预处理，验证插件行为
  html
    .replace(/<table>.*?<\/table>/s, (tbl) => tbl.replace(/<\/?p>/g, ''))
    .replace(
      /<table><tr>((?:<td>.*?<\/td>)+)<\/tr>/s,
      (_m, cells) =>
        `<table><thead><tr>${cells.replace(/<td>/g, '<th>').replace(/<\/td>/g, '</th>')}</tr></thead>`,
    ),
)

const images = {}
let n = 0
const markdown = rawMd
  .replace(/!\[([^\]]*)\]\((data:image\/[^)\s]+)\)/g, (_m, alt, src) => {
    n += 1
    const key = `img://${n}`
    images[key] = src
    return `![${alt || `图片 ${n}`}](${key})`
  })
  .replace(/\n{3,}/g, '\n\n')
  .trim()

console.log('===== Markdown =====')
console.log(markdown)
console.log('===== 统计 =====')
console.log('图片数量:', n, '| 图片 base64 长度:', Object.values(images).map((s) => s.length))
console.log('mammoth 告警:', messages.length ? messages.map((m) => m.message) : '无')
