import { useRef, useState } from 'react'
import { BUILTIN_PRESETS, type StylePreset, type Tuning } from '@/lib/themes'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Separator } from '@/components/ui/separator'
import { Slider } from '@/components/ui/slider'
import { Textarea } from '@/components/ui/textarea'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { ImportSource } from '@/hooks/useStyleImport'
import { Check, ChevronDown, ClipboardCopy, ClipboardPaste, Download, FileUp, ImageDown, Link2, Plus, RotateCcw, SlidersHorizontal, Type, X } from 'lucide-react'

interface ToolbarProps {
  preset: StylePreset
  customPresets: StylePreset[]
  onPresetChange: (preset: StylePreset) => void
  onSaveCustom: (name: string, primary: string) => void
  onDeleteCustom: (id: string) => void
  serif: boolean
  onSerifChange: (serif: boolean) => void
  tuning: Tuning
  onTuningChange: (tuning: Tuning) => void
  onTuningReset: () => void
  wordCount: number
  copied: boolean
  onCopy: () => void
  /** 带图复制（流畅优先）：剪贴板里的图片再压一档 */
  onCopyCompact: () => void
  /** 不带图复制（占位框模式，配图多时粘贴不卡） */
  onCopyWithoutImages: () => void
  /** 导出全部图片为 zip */
  onExportImages: () => void
  hasImages: boolean
  importing: boolean
  onImportDocx: (file: File) => void
  styleImporting: boolean
  onImportStyle: (source: ImportSource) => Promise<boolean>
}

type PresetWithDesc = StylePreset & { desc?: string }

function PresetRow({
  preset,
  active,
  onSelect,
  onDelete,
}: {
  preset: PresetWithDesc
  active: boolean
  onSelect: () => void
  onDelete?: () => void
}) {
  return (
    <div className="group relative">
      <button
        onClick={onSelect}
        className={`flex w-full items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-colors ${
          active ? 'border-zinc-400 bg-zinc-100' : 'border-transparent hover:bg-zinc-50'
        }`}
      >
        <span
          className="h-5 w-5 flex-none rounded-full shadow-inner"
          style={{ background: preset.primary }}
        />
        <span className="min-w-0 flex-1">
          <span className="block text-xs font-medium text-zinc-700">{preset.name}</span>
          {preset.desc && (
            <span className="block truncate text-[11px] text-zinc-400">{preset.desc}</span>
          )}
        </span>
        {active && <Check className="h-3.5 w-3.5 flex-none text-zinc-500" />}
      </button>
      {onDelete && (
        <button
          onClick={(e) => {
            e.stopPropagation()
            onDelete()
          }}
          aria-label={`删除 ${preset.name}`}
          className="absolute right-2 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full bg-zinc-700 text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </div>
  )
}

function TuningPanel({
  tuning,
  onChange,
  onReset,
}: {
  tuning: Tuning
  onChange: (tuning: Tuning) => void
  onReset: () => void
}) {
  return (
    <div className="space-y-4">
      <div className="text-xs font-medium text-zinc-500">排版微调</div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs">
          <span className="text-zinc-600">正文字号</span>
          <span className="tabular-nums text-zinc-400">{tuning.fontSize}px</span>
        </div>
        <Slider
          min={14}
          max={18}
          step={0.5}
          value={[tuning.fontSize]}
          onValueChange={([v]) => onChange({ ...tuning, fontSize: v })}
        />
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs">
          <span className="text-zinc-600">行距</span>
          <span className="tabular-nums text-zinc-400">{tuning.lineHeight.toFixed(2)}</span>
        </div>
        <Slider
          min={1.5}
          max={2.3}
          step={0.05}
          value={[tuning.lineHeight]}
          onValueChange={([v]) => onChange({ ...tuning, lineHeight: v })}
        />
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs">
          <span className="text-zinc-600">段距</span>
          <span className="tabular-nums text-zinc-400">{tuning.paraSpacing.toFixed(1)}em</span>
        </div>
        <Slider
          min={0.8}
          max={2.4}
          step={0.1}
          value={[tuning.paraSpacing]}
          onValueChange={([v]) => onChange({ ...tuning, paraSpacing: v })}
        />
      </div>

      <div className="flex items-center justify-between pt-1">
        <p className="text-[11px] text-zinc-400">标题字号随正文等比缩放</p>
        <Button size="sm" variant="ghost" className="h-7 gap-1 px-2 text-xs" onClick={onReset}>
          <RotateCcw className="h-3 w-3" />
          恢复默认
        </Button>
      </div>
    </div>
  )
}

export default function Toolbar({
  preset,
  customPresets,
  onPresetChange,
  onSaveCustom,
  onDeleteCustom,
  serif,
  onSerifChange,
  tuning,
  onTuningChange,
  onTuningReset,
  wordCount,
  copied,
  onCopy,
  onCopyCompact,
  onCopyWithoutImages,
  onExportImages,
  hasImages,
  importing,
  onImportDocx,
  styleImporting,
  onImportStyle,
}: ToolbarProps) {
  const [open, setOpen] = useState(false)
  const [customColor, setCustomColor] = useState('#0f7b6c')
  const [customName, setCustomName] = useState('')
  const [importUrl, setImportUrl] = useState('')
  const [pasteHtml, setPasteHtml] = useState('')
  const [showPaste, setShowPaste] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const handleSave = () => {
    onSaveCustom(customName, customColor)
    setCustomName('')
  }

  const handleUrlImport = async () => {
    const imported = await onImportStyle({ url: importUrl })
    if (imported) {
      setImportUrl('')
      setOpen(false)
    }
  }

  const handlePasteImport = async () => {
    const imported = await onImportStyle({ html: pasteHtml })
    if (imported) {
      setPasteHtml('')
      setShowPaste(false)
      setOpen(false)
    }
  }

  return (
    <header className="flex h-14 flex-none items-center gap-1.5 border-b border-zinc-200 bg-white px-2 sm:gap-3 sm:px-4" data-tour="toolbar">
      {/* 品牌 */}
      <div className="flex items-center gap-2">
        <div
          className="flex h-7 w-7 items-center justify-center rounded-md text-sm font-bold text-white"
          style={{ background: preset.primary }}
        >
          墨
        </div>
        <div className="hidden leading-tight sm:block">
          <div className="text-sm font-semibold text-zinc-800">墨排</div>
          <div className="hidden text-[11px] text-zinc-400 sm:block">Markdown → 公众号排版</div>
        </div>
      </div>

      <Separator orientation="vertical" className="mx-1 hidden h-6 sm:block" />

      {/* 排版预设选择器 */}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button data-tour="preset" className="flex min-w-0 max-w-28 items-center gap-1.5 rounded-md border border-zinc-200 px-2 py-1.5 text-xs text-zinc-700 transition-colors hover:bg-zinc-50 sm:max-w-40 sm:gap-2 sm:px-2.5">
            <span className="h-3.5 w-3.5 rounded-full" style={{ background: preset.primary }} />
            <span className="truncate">{preset.name}</span>
            <ChevronDown className="h-3.5 w-3.5 flex-none text-zinc-400" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="max-h-[calc(100vh-5rem)] w-80 overflow-y-auto">
          <div className="space-y-3">
            <div>
              <div className="mb-1.5 text-xs font-medium text-zinc-500">排版风格预设</div>
              <div className="max-h-72 space-y-0.5 overflow-y-auto pr-1">
                {BUILTIN_PRESETS.map((p) => (
                  <PresetRow
                    key={p.id}
                    preset={p}
                    active={preset.id === p.id}
                    onSelect={() => {
                      onPresetChange(p)
                      setOpen(false)
                    }}
                  />
                ))}
              </div>
            </div>

            {customPresets.length > 0 && (
              <div>
                <div className="mb-1.5 text-xs font-medium text-zinc-500">我的预设</div>
                <div className="space-y-0.5">
                  {customPresets.map((p) => (
                    <PresetRow
                      key={p.id}
                      preset={p}
                      active={preset.id === p.id}
                      onSelect={() => {
                        onPresetChange(p)
                        setOpen(false)
                      }}
                      onDelete={() => onDeleteCustom(p.id)}
                    />
                  ))}
                </div>
              </div>
            )}

            <Separator />

            {/* 从公众号文章导入排版 */}
            <div>
              <div className="mb-2 text-xs font-medium text-zinc-500">从公众号文章导入排版</div>
              <div className="flex items-center gap-2">
                <Input
                  value={importUrl}
                  onChange={(e) => setImportUrl(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleUrlImport()
                  }}
                  placeholder="粘贴公众号文章链接"
                  className="h-8 text-xs"
                />
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 flex-none gap-1"
                  onClick={handleUrlImport}
                  disabled={styleImporting || !importUrl.trim()}
                >
                  <Link2 className="h-3.5 w-3.5" />
                  {styleImporting ? '解析中…' : '导入'}
                </Button>
              </div>
              <div className="mt-2 flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 flex-1 gap-1 text-xs"
                  onClick={async () => {
                    const imported = await onImportStyle({ clipboard: true })
                    if (imported) setOpen(false)
                    else setShowPaste(true)
                  }}
                  disabled={styleImporting}
                >
                  <ClipboardPaste className="h-3.5 w-3.5" />
                  导入采集结果
                </Button>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button size="icon" variant="outline" className="h-8 w-8 flex-none" asChild>
                      <a href="/mopai-collector.zip" download aria-label="下载墨排采集器">
                        <Download className="h-3.5 w-3.5" />
                      </a>
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>下载墨排采集器</TooltipContent>
                </Tooltip>
              </div>
              <button
                onClick={() => setShowPaste((v) => !v)}
                className="mt-1.5 text-[11px] text-zinc-400 underline-offset-2 hover:underline"
              >
                {showPaste ? '收起粘贴源码' : '链接失效？可粘贴网页源码'}
              </button>
              {showPaste && (
                <div className="mt-1.5 space-y-1.5">
                  <Textarea
                    value={pasteHtml}
                    onChange={(e) => setPasteHtml(e.target.value)}
                    rows={4}
                    placeholder="粘贴采集结果，或正文所在 div 的整段 HTML"
                    className="text-xs"
                    autoFocus
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 text-xs"
                    onClick={handlePasteImport}
                    disabled={styleImporting || !pasteHtml.trim()}
                  >
                    {styleImporting ? '解析中…' : '从粘贴内容导入'}
                  </Button>
                </div>
              )}
            </div>

            <Separator />

            {/* 基于当前风格换色保存 */}
            <div>
              <div className="mb-2 text-xs font-medium text-zinc-500">把当前风格换个颜色保存</div>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={customColor}
                  onChange={(e) => setCustomColor(e.target.value)}
                  className="h-8 w-10 flex-none cursor-pointer rounded border border-zinc-200 bg-white p-0.5"
                  aria-label="选择主题色"
                />
                <Input
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  placeholder="预设名称（可留空）"
                  className="h-8 text-xs"
                  maxLength={12}
                />
                <Button size="sm" variant="outline" className="h-8 flex-none gap-1" onClick={handleSave}>
                  <Plus className="h-3.5 w-3.5" />
                  保存
                </Button>
              </div>
              <p className="mt-1.5 text-[11px] leading-4 text-zinc-400">
                完整继承「{preset.name}」的排版骨架，只替换主题色
              </p>
            </div>
          </div>
        </PopoverContent>
      </Popover>

      <Separator orientation="vertical" className="mx-1 hidden h-6 lg:block" />

      {/* 字体切换 */}
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            onClick={() => onSerifChange(!serif)}
            className="hidden items-center gap-1.5 rounded-md border border-zinc-200 px-2.5 py-1.5 text-xs text-zinc-600 transition-colors hover:bg-zinc-50 lg:flex"
          >
            <Type className="h-3.5 w-3.5" />
            {serif ? '衬线' : '黑体'}
          </button>
        </TooltipTrigger>
        <TooltipContent>{serif ? '当前：衬线体（宋体系）' : '当前：黑体（无衬线）'}</TooltipContent>
      </Tooltip>

      <Separator orientation="vertical" className="mx-1 hidden h-6 lg:block" />

      {/* 排版微调 */}
      <Popover>
        <PopoverTrigger asChild>
          <button className="hidden items-center gap-1.5 rounded-md border border-zinc-200 px-2.5 py-1.5 text-xs text-zinc-600 transition-colors hover:bg-zinc-50 lg:flex">
            <SlidersHorizontal className="h-3.5 w-3.5" />
            微调
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-72">
          <TuningPanel tuning={tuning} onChange={onTuningChange} onReset={onTuningReset} />
        </PopoverContent>
      </Popover>

      <Popover>
        <PopoverTrigger asChild>
          <button
            className="flex h-8 w-8 flex-none items-center justify-center rounded-md border border-zinc-200 text-zinc-600 transition-colors hover:bg-zinc-50 lg:hidden"
            aria-label="字体与排版微调"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-72">
          <button
            onClick={() => onSerifChange(!serif)}
            className="mb-4 flex w-full items-center justify-between rounded-md border border-zinc-200 px-3 py-2 text-xs text-zinc-600 hover:bg-zinc-50"
          >
            <span className="flex items-center gap-2"><Type className="h-3.5 w-3.5" />字体</span>
            <span>{serif ? '衬线' : '黑体'}</span>
          </button>
          <TuningPanel tuning={tuning} onChange={onTuningChange} onReset={onTuningReset} />
        </PopoverContent>
      </Popover>

      <div className="flex-1" />

      {/* 导入 Word */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) onImportDocx(file)
          e.target.value = '' // 允许重复导入同一个文件
        }}
      />
      <Tooltip>
        <TooltipTrigger asChild>
          <button data-tour="import"
            onClick={() => fileInputRef.current?.click()}
            disabled={importing}
            className="flex h-8 w-8 flex-none items-center justify-center rounded-md border border-zinc-200 text-xs text-zinc-600 transition-colors hover:bg-zinc-50 disabled:opacity-50 sm:w-auto sm:gap-1.5 sm:px-2.5"
            aria-label={importing ? 'Word 解析中' : '导入 Word'}
          >
            <FileUp className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{importing ? '解析中…' : '导入 Word'}</span>
          </button>
        </TooltipTrigger>
        <TooltipContent>导入 .docx，自动识别标题、加粗、列表、引用和图片</TooltipContent>
      </Tooltip>

      {/* 字数 */}
      <span className="hidden text-xs text-zinc-400 sm:block">{wordCount} 字</span>

      {/* 复制按钮 + 更多复制选项 */}
      <div className="flex items-center">
        <Button data-tour="copy"
          onClick={onCopy}
          size="sm"
          className="gap-1.5 rounded-r-none text-white"
          style={{ background: copied ? '#07c160' : preset.primary }}
        >
          {copied ? <Check className="h-4 w-4" /> : <ClipboardCopy className="h-4 w-4" />}
          <span className="hidden min-[360px]:inline">{copied ? '已复制' : '复制排版'}</span>
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="sm"
              className="rounded-l-none border-l border-white/30 px-1.5 text-white"
              style={{ background: copied ? '#07c160' : preset.primary }}
              aria-label="更多复制选项"
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64">
            <DropdownMenuItem
              onClick={onCopyCompact}
              disabled={!hasImages}
              className="flex-col items-start gap-0.5"
            >
              <span className="text-xs font-medium">带图复制（流畅优先）</span>
              <span className="text-[11px] leading-4 text-zinc-400">
                剪贴板里的图片再压一档，微信逐张上传更快
              </span>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onCopyWithoutImages} className="flex-col items-start gap-0.5">
              <span className="text-xs font-medium">不带图复制（占位框）</span>
              <span className="text-[11px] leading-4 text-zinc-400">
                配图多时粘贴不卡，图片到公众号后台对号上传
              </span>
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={onExportImages}
              disabled={!hasImages}
              className="flex-col items-start gap-0.5"
            >
              <span className="flex items-center gap-1 text-xs font-medium">
                <ImageDown className="h-3.5 w-3.5" />
                导出全部图片（zip）
              </span>
              <span className="text-[11px] leading-4 text-zinc-400">
                文件名与占位框编号一一对应
              </span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  )
}
