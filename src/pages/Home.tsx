import { useEffect, useMemo, useState } from 'react'
import { Toaster } from '@/components/ui/sonner'
import Toolbar from '@/sections/Toolbar'
import EditorPane from '@/sections/EditorPane'
import PreviewPane from '@/sections/PreviewPane'
import { renderMarkdown } from '@/lib/md2html'
import { SAMPLE_MARKDOWN } from '@/lib/sample'
import { useDraft } from '@/hooks/useDraft'
import { useImageMap } from '@/hooks/useImageMap'
import { usePresetState } from '@/hooks/usePresetState'
import { useDocxImport } from '@/hooks/useDocxImport'
import { useStyleImport } from '@/hooks/useStyleImport'
import { useCopyStrategies } from '@/hooks/useCopyStrategies'
import OnboardingTour from '@/components/OnboardingTour'
import '../App.css'

export default function Home() {
  // 状态层：每个 hook 负责一个独立关注点
  const { markdown, setMarkdown, savedAt, saveFailed } = useDraft()
  const { imageMap, setImageMap } = useImageMap(markdown)
  const presetState = usePresetState()
  const { preset, serif, tuning } = presetState

  // 派生：实时渲染 HTML
  const html = useMemo(
    () => renderMarkdown(markdown, { theme: preset, serif, tuning, images: imageMap }),
    [markdown, preset, serif, tuning, imageMap],
  )
  const wordCount = useMemo(() => markdown.replace(/\s/g, '').length, [markdown])
  const hasImages = Object.keys(imageMap).length > 0

  // 复制策略
  const copyDeps = { html, markdown, imageMap, preset, serif, tuning }
  const { copied, copy, copyWithoutImages, copyCompactImages, exportImages } =
    useCopyStrategies()

  // docx 导入
  const { importDocx, importing } = useDocxImport({
    currentMarkdown: markdown,
    onSuccess: (md, imgs) => {
      setMarkdown(md)
      setImageMap(imgs)
    },
  })

  // 从公众号文章导入排版风格
  const { importing: styleImporting, importFromArticle } = useStyleImport({
    onImported: presetState.importStyle,
  })

  // 支持 ?import=<公众号链接> 参数：页面加载后自动导入该文章的排版。
  // 用于 deep link / 测试验证（避开 popover 交互）。导入后清掉参数避免刷新重复触发。
  useEffect(() => {
    const u = new URL(window.location.href)
    const target = u.searchParams.get('import')
    if (target) {
      importFromArticle({ url: target })
      u.searchParams.delete('import')
      window.history.replaceState({}, '', u.pathname + (u.search ? u.search : ''))
    }
  }, [importFromArticle])

  // 移动端视图切换
  const [mobileView, setMobileView] = useState<'edit' | 'preview'>('edit')

  const resetSample = () => {
    const hasContent = markdown.trim().length > 0 && markdown !== SAMPLE_MARKDOWN
    if (hasContent && !window.confirm('恢复示例将覆盖当前草稿，确定继续吗？')) return
    setMarkdown(SAMPLE_MARKDOWN)
    setImageMap({})
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-white">
      <Toolbar
        preset={preset}
        customPresets={presetState.customPresets}
        onPresetChange={presetState.selectPreset}
        onSaveCustom={presetState.saveCustom}
        onDeleteCustom={presetState.deleteCustom}
        serif={serif}
        onSerifChange={presetState.setSerif}
        tuning={tuning}
        onTuningChange={presetState.updateTuning}
        onTuningReset={presetState.resetTuning}
        wordCount={wordCount}
        copied={copied}
        onCopy={() => copy(copyDeps)}
        onCopyCompact={() => copyCompactImages(copyDeps)}
        onCopyWithoutImages={() => copyWithoutImages(copyDeps)}
        onExportImages={() => exportImages(copyDeps)}
        hasImages={hasImages}
        importing={importing}
        onImportDocx={importDocx}
        styleImporting={styleImporting}
        onImportStyle={importFromArticle}
      />

      {/* 移动端视图切换 */}
      <div className="flex flex-none gap-1 border-b border-zinc-200 bg-white p-1.5 md:hidden">
        {(['edit', 'preview'] as const).map((v) => (
          <button
            key={v}
            onClick={() => setMobileView(v)}
            className={`flex-1 rounded-md py-1.5 text-xs transition-colors ${
              mobileView === v ? 'bg-zinc-900 text-white' : 'text-zinc-500'
            }`}
          >
            {v === 'edit' ? '编辑' : '预览'}
          </button>
        ))}
      </div>

      {/* 主区域：桌面端左右分栏，移动端单栏切换 */}
      <main className="grid min-h-0 flex-1 md:grid-cols-2 md:divide-x md:divide-zinc-200">
        <div className={`min-h-0 ${mobileView === 'edit' ? 'block' : 'hidden'} md:block`}>
          <EditorPane
            value={markdown}
            onChange={setMarkdown}
            savedAt={savedAt}
            saveFailed={saveFailed}
            onResetSample={resetSample}
          />
        </div>
        <div className={`min-h-0 ${mobileView === 'preview' ? 'block' : 'hidden'} md:block`}>
          <PreviewPane html={html} />
        </div>
      </main>

      <OnboardingTour />
      <Toaster position="top-center" richColors />
    </div>
  )
}
