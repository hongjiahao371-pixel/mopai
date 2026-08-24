import { forwardRef } from 'react'
import { Smartphone } from 'lucide-react'

interface PreviewPaneProps {
  html: string
}

/**
 * 右侧预览区：渲染全内联样式的 HTML，所见即公众号所得。
 * ref 指向文章容器，复制时直接选中这个 DOM 节点。
 */
const PreviewPane = forwardRef<HTMLDivElement, PreviewPaneProps>(({ html }, ref) => {
  return (
    <div className="flex h-full min-h-0 flex-col bg-zinc-100" data-tour="preview">
      <div className="flex flex-none items-center gap-2 border-b border-zinc-200 bg-white/60 px-4 py-2 text-xs text-zinc-500">
        <Smartphone className="h-3.5 w-3.5" />
        公众号预览
        <span className="ml-auto hidden text-zinc-400 lg:block">复制后到公众号后台 Ctrl+V 粘贴</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 md:px-8">
        {/* 模拟公众号文章的白色卡片 */}
        <div className="mx-auto max-w-[680px] rounded-lg bg-white px-6 py-8 shadow-sm md:px-10">
          <div ref={ref} dangerouslySetInnerHTML={{ __html: html }} />
        </div>
        <p className="mx-auto mt-4 max-w-[680px] text-center text-xs text-zinc-400">
          个别行距在预览里略有出入属正常，粘贴到公众号后台即为最终效果
        </p>
      </div>
    </div>
  )
})

PreviewPane.displayName = 'PreviewPane'

export default PreviewPane
