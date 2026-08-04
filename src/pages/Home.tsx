import { useMemo, useRef, useState } from 'react'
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
import { useCopyStrategies } from '@/hooks/useCopyStrategies'
import '../App.css'

export default function Home() {
  // 状态层：每个 hook 负责一个独立关注点
  const { markdown, setMarkdown, savedAt } = useDraft()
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
  const previewRef = useRef<HTMLDivElement>(null)
  const copyDeps = { html, markdown, imageMap, preset, serif, tuning }
  const { copied, copy, copyWithoutImages, copyCompactImages, exportImages } =
    useCopyStrategies(previewRef)

  // docx 导入
  const { importDocx, importing } = useDocxImport({
    currentMarkdown: markdown,
    onSuccess: (md, imgs) => {
      setMarkdown(md)
      setImageMap(imgs)
    },
  })

  // 移动端视图切换
  const [mobileView, setMobileView] = useState<'edit' | 'preview'>('edit')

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
            onResetSample={() => setMarkdown(SAMPLE_MARKDOWN)}
          />
        </div>
        <div className={`min-h-0 ${mobileView === 'preview' ? 'block' : 'hidden'} md:block`}>
          <PreviewPane ref={previewRef} html={html} />
        </div>
      </main>

      <Toaster position="top-center" richColors />
    </div>
  )
}
