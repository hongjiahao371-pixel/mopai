import { describe, expect, it } from 'vitest'
import { extractMarkdownImages } from '@/lib/docx'
import { renderMarkdown } from '@/lib/md2html'
import { BUILTIN_PRESETS } from '@/lib/themes'

describe('Word 图片导入', () => {
  it('无原始说明的图片不生成“图片 N”图注', () => {
    const result = extractMarkdownImages(
      '上文\n\n![](data:image/png;base64,AAAA)\n\n下文',
    )

    expect(result.markdown).toContain('![](img://1)')
    expect(result.markdown).not.toContain('图片 1')
    expect(result.imageCount).toBe(1)

    const html = renderMarkdown(result.markdown, {
      theme: BUILTIN_PRESETS[0],
      serif: false,
      images: result.images,
    })
    expect(html).toContain('<img ')
    expect(html).not.toContain('图片 1')
    expect(html).not.toContain('margin-top: 6px')
  })

  it('保留 Word 中确实存在的图片说明', () => {
    const result = extractMarkdownImages(
      '![人工填写的图注](data:image/jpeg;base64,BBBB)',
    )

    expect(result.markdown).toBe('![人工填写的图注](img://1)')
  })

  it('已有草稿中的旧版“图片 N”编号也不再显示', () => {
    const html = renderMarkdown('![图片 12](img://12)', {
      theme: BUILTIN_PRESETS[0],
      serif: false,
      images: { 'img://12': 'data:image/png;base64,AAAA' },
    })

    expect(html).toContain('alt=""')
    expect(html).not.toContain('图片 12')
    expect(html).not.toContain('margin-top: 6px')
  })
})
