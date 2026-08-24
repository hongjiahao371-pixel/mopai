import { describe, expect, it, vi } from 'vitest'
import { isDisplayableImageDataUri, parseImageDataUri } from '@/lib/imageDataUri'
import { sanitizeImportedStyle } from '@/lib/importedstyles'
import { renderMarkdown } from '@/lib/md2html'
import { persistDraft, upsertImportedPreset } from '@/lib/presets'
import { BUILTIN_PRESETS, type StylePreset } from '@/lib/themes'

describe('已确认问题的回归保护', () => {
  it('公众号链接按 hostname 精确判断，查询参数伪装不能绕过', () => {
    const safe = renderMarkdown('[文章](https://mp.weixin.qq.com/s/test)', {
      theme: BUILTIN_PRESETS[0],
      serif: false,
    })
    const disguised = renderMarkdown('[伪装](https://evil.example/?next=mp.weixin.qq.com)', {
      theme: BUILTIN_PRESETS[0],
      serif: false,
    })

    expect(safe).toContain('<a href="https://mp.weixin.qq.com/s/test"')
    expect(disguised).not.toContain('<a href="https://evil.example')
    expect(disguised).toContain('（https://evil.example/?next=mp.weixin.qq.com）')
  })

  it('导入样式不能隐藏或裁切用户正文', () => {
    const style = sanitizeImportedStyle(
      'display:none;height:0;max-height:0;overflow:hidden;color:#123456;font-size:20px',
    )
    expect(style).toContain('color: #123456')
    expect(style).toContain('font-size: 20px')
    expect(style).not.toContain('display')
    expect(style).not.toContain('height')
    expect(style).not.toContain('overflow')
  })

  it('同名导入预设更新旧项并清理历史副本', () => {
    const imported = (id: string, primary: string): StylePreset => ({
      ...BUILTIN_PRESETS[0],
      id,
      name: '导入·同一篇文章',
      primary,
      builtin: false,
    })
    const current = [imported('imported-1', '#111111'), imported('imported-2', '#222222')]
    const next = upsertImportedPreset(current, imported('imported-title-stable', '#333333'))

    expect(next).toHaveLength(1)
    expect(next[0].id).toBe('imported-title-stable')
  })

  it('EMF/WMF data URI 可导出但不会被当成浏览器可显示图片', () => {
    expect(parseImageDataUri('data:image/x-emf;base64,QUJD')).toEqual({
      mime: 'image/x-emf',
      extension: 'emf',
      base64: 'QUJD',
    })
    expect(parseImageDataUri('data:image/svg+xml;base64,QUJD')?.extension).toBe('svg')
    expect(isDisplayableImageDataUri('data:image/x-wmf;base64,QUJD')).toBe(false)
    expect(isDisplayableImageDataUri('data:image/png;base64,QUJD')).toBe(true)
  })

  it('草稿写入失败会返回 false', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new DOMException('quota exceeded', 'QuotaExceededError')
    })
    expect(persistDraft('重要草稿')).toBe(false)
    spy.mockRestore()
  })
})
