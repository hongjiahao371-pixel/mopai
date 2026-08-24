import { useCallback } from 'react'
import { FileText, PencilLine } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

interface EditorPaneProps {
  value: string
  onChange: (value: string) => void
  /** 最近一次自动保存的时间，为 null 表示还没保存过 */
  savedAt?: Date | null
  /** 浏览器拒绝或无法写入草稿存储 */
  saveFailed?: boolean
  /** 恢复示例文档 */
  onResetSample?: () => void
}

export default function EditorPane({ value, onChange, savedAt, saveFailed, onResetSample }: EditorPaneProps) {
  // 让 Tab 键插入两个空格，而不是切换焦点
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === 'Tab') {
        e.preventDefault()
        const el = e.currentTarget
        const start = el.selectionStart
        const end = el.selectionEnd
        const next = value.slice(0, start) + '  ' + value.slice(end)
        onChange(next)
        requestAnimationFrame(() => {
          el.selectionStart = el.selectionEnd = start + 2
        })
      }
    },
    [value, onChange],
  )

  return (
    <div className="flex h-full min-h-0 flex-col bg-zinc-50" data-tour="editor">
      <div className="flex flex-none items-center gap-2 border-b border-zinc-200 px-4 py-2 text-xs text-zinc-500">
        <PencilLine className="h-3.5 w-3.5" />
        Markdown 编辑区
        {savedAt && (
          <span className="text-zinc-400">
            · 已自动保存 {savedAt.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}
          </span>
        )}
        {saveFailed && <span className="font-medium text-red-600">· 保存失败，请先复制备份</span>}
        <span className="ml-auto" />
        {onResetSample && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                onClick={onResetSample}
                className="flex items-center gap-1 rounded px-1.5 py-0.5 text-zinc-400 transition-colors hover:bg-zinc-200 hover:text-zinc-600"
              >
                <FileText className="h-3.5 w-3.5" />
                示例
              </button>
            </TooltipTrigger>
            <TooltipContent>恢复示例文档（当前草稿会被覆盖）</TooltipContent>
          </Tooltip>
        )}
        <span className="hidden text-zinc-400 md:block">支持 Tab 缩进</span>
      </div>
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={handleKeyDown}
        spellCheck={false}
        placeholder="在这里用 Markdown 写作……"
        className="min-h-0 flex-1 resize-none bg-transparent p-4 font-mono text-[13.5px] leading-7 text-zinc-800 outline-none placeholder:text-zinc-300"
      />
    </div>
  )
}
