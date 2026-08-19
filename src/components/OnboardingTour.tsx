import { useEffect, useState, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { X, ChevronRight, ChevronLeft, Sparkles } from 'lucide-react'

export interface TourStep {
  /** CSS 选择器，定位目标元素；空字符串表示居中弹窗 */
  target: string
  title: string
  content: string
  /** 弹窗相对于目标的位置 */
  placement?: 'top' | 'bottom' | 'left' | 'right'
}

const STEPS: TourStep[] = [
  {
    target: '',
    title: '欢迎来到墨排 👋',
    content:
      '墨排是一个 Markdown 转公众号排版工具。左边写、右边看，写完一键复制到公众号后台。',
  },
  {
    target: '[data-tour="editor"]',
    title: 'Markdown 编辑区',
    content: '在这里用 Markdown 语法写作，支持 Tab 缩进。也可以直接导入 .docx 或粘贴已有内容。',
    placement: 'right',
  },
  {
    target: '[data-tour="preview"]',
    title: '公众号预览',
    content: '右侧实时渲染排版效果，所见即所得。复制后直接到公众号后台 Ctrl+V 粘贴。',
    placement: 'left',
  },
  {
    target: '[data-tour="preset"]',
    title: '排版风格预设',
    content: '一键切换多种公众号排版风格，还支持从公众号文章抓取别人的配色和间距。',
    placement: 'bottom',
  },
  {
    target: '[data-tour="import"]',
    title: '导入 Word',
    content: '手头有现成的 Word 文档？直接拖进来，自动转成 Markdown 并保留图片。',
    placement: 'bottom',
  },
  {
    target: '[data-tour="copy"]',
    title: '复制排版',
    content: '点击「复制排版」，到公众号编辑器里直接粘贴即可发布。支持带图/不带图/压图多种模式。',
    placement: 'bottom',
  },
  {
    target: '',
    title: '开始创作吧 ✍️',
    content: '引导结束。随时可以在设置中重新查看本引导。',
  },
]

const STORAGE_KEY = 'mopai-tour-completed'

export function isTourCompleted(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

export function markTourCompleted() {
  try {
    localStorage.setItem(STORAGE_KEY, '1')
  } catch {
    // ignore
  }
}

export function resetTour() {
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // ignore
  }
}

export default function OnboardingTour() {
  const [open, setOpen] = useState(false)
  const [stepIndex, setStepIndex] = useState(0)
  const [rect, setRect] = useState<DOMRect | null>(null)

  const step = STEPS[stepIndex]
  const isFirst = stepIndex === 0
  const isLast = stepIndex === STEPS.length - 1

  // 首次进入时延迟弹出，避免页面还在 layout
  useEffect(() => {
    if (isTourCompleted()) return
    const t = setTimeout(() => setOpen(true), 600)
    return () => clearTimeout(t)
  }, [])

  // 每一步切换后重新计算目标位置
  useEffect(() => {
    if (!open || !step.target) {
      setRect(null)
      return
    }
    const update = () => {
      const el = document.querySelector(step.target)
      if (el) {
        const r = el.getBoundingClientRect()
        // 给高亮区域留 8px  padding
        setRect(
          new DOMRect(r.left - 8, r.top - 8, r.width + 16, r.height + 16)
        )
      } else {
        setRect(null)
      }
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [open, stepIndex, step.target])

  const close = useCallback(() => {
    setOpen(false)
    markTourCompleted()
  }, [])

  const next = useCallback(() => {
    if (isLast) {
      close()
    } else {
      setStepIndex((i) => i + 1)
    }
  }, [isLast, close])

  const prev = useCallback(() => {
    setStepIndex((i) => Math.max(0, i - 1))
  }, [])

  if (!open) return null

  return createPortal(
    <div className="fixed inset-0 z-[9999]">
      {/* 遮罩层：SVG 画一个带挖空的蒙版，实现平滑高亮边缘 */}
      <svg className="pointer-events-none absolute inset-0 h-full w-full">
        <defs>
          <mask id="tour-mask">
            <rect x="0" y="0" width="100%" height="100%" fill="white" />
            {rect && (
              <rect
                x={rect.left}
                y={rect.top}
                width={rect.width}
                height={rect.height}
                rx="8"
                fill="black"
              />
            )}
          </mask>
        </defs>
        <rect
          x="0"
          y="0"
          width="100%"
          height="100%"
          fill="rgba(0,0,0,0.55)"
          mask="url(#tour-mask)"
          className="pointer-events-auto"
          onClick={close}
        />
      </svg>

      {/* 高亮边框（当 rect 存在时） */}
      {rect && (
        <div
          className="pointer-events-none absolute rounded-lg border-2 border-white/60 shadow-[0_0_0_4px_rgba(59,130,246,0.3)] transition-all duration-300"
          style={{
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height,
          }}
        />
      )}

      {/* 引导卡片 */}
      <TourCard
        step={step}
        stepIndex={stepIndex}
        total={STEPS.length}
        rect={rect}
        onNext={next}
        onPrev={prev}
        onClose={close}
        isFirst={isFirst}
        isLast={isLast}
      />
    </div>,
    document.body
  )
}

/* ─── 引导卡片 ─── */

interface TourCardProps {
  step: TourStep
  stepIndex: number
  total: number
  rect: DOMRect | null
  onNext: () => void
  onPrev: () => void
  onClose: () => void
  isFirst: boolean
  isLast: boolean
}

function TourCard({ step, stepIndex, total, rect, onNext, onPrev, onClose, isLast }: TourCardProps) {
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 })

  useEffect(() => {
    const vw = window.innerWidth
    const vh = window.innerHeight
    const cardW = 320
    const cardH = 180 // 估算，实际会自适应
    const gap = 16

    let left = 0
    let top = 0

    if (!rect) {
      // 居中
      left = (vw - cardW) / 2
      top = (vh - cardH) / 2
    } else {
      const placement = step.placement ?? 'bottom'
      switch (placement) {
        case 'top':
          left = rect.left + rect.width / 2 - cardW / 2
          top = rect.top - cardH - gap
          if (top < 8) {
            top = rect.bottom + gap
          }
          break
        case 'bottom':
          left = rect.left + rect.width / 2 - cardW / 2
          top = rect.bottom + gap
          if (top + cardH > vh - 8) {
            top = rect.top - cardH - gap
          }
          break
        case 'left':
          left = rect.left - cardW - gap
          top = rect.top + rect.height / 2 - cardH / 2
          if (left < 8) {
            left = rect.right + gap
          }
          break
        case 'right':
          left = rect.right + gap
          top = rect.top + rect.height / 2 - cardH / 2
          if (left + cardW > vw - 8) {
            left = rect.left - cardW - gap
          }
          break
      }
    }

    // clamp
    left = Math.max(8, Math.min(left, vw - cardW - 8))
    top = Math.max(8, Math.min(top, vh - cardH - 8))

    setPos({ left, top })
  }, [rect, step.placement])

  return (
    <div
      className="absolute z-10 w-80 rounded-xl border border-zinc-200 bg-white p-5 shadow-2xl transition-all duration-300"
      style={{ left: pos.left, top: pos.top }}
    >
      {/* 箭头（仅当定位到目标时） */}
      {rect && step.placement && <Arrow placement={step.placement} rect={rect} cardPos={pos} />}

      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-sm font-semibold text-zinc-800">
          {!rect && <Sparkles className="h-4 w-4 text-amber-500" />}
          {step.title}
        </div>
        <button
          onClick={onClose}
          className="rounded-md p-1 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-600"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <p className="mb-5 text-sm leading-relaxed text-zinc-600">{step.content}</p>

      <div className="flex items-center justify-between">
        {/* 步骤指示器 */}
        <div className="flex gap-1.5">
          {Array.from({ length: total }).map((_, i) => (
            <div
              key={i}
              className={`h-1.5 rounded-full transition-all duration-300 ${
                i === stepIndex ? 'w-4 bg-zinc-800' : 'w-1.5 bg-zinc-300'
              }`}
            />
          ))}
        </div>

        <div className="flex items-center gap-2">
          {stepIndex > 0 && (
            <button
              onClick={onPrev}
              className="flex items-center gap-0.5 rounded-md px-2 py-1.5 text-xs font-medium text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-700"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              上一步
            </button>
          )}
          <button
            onClick={onNext}
            className="flex items-center gap-1 rounded-md bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-zinc-800"
          >
            {isLast ? '开始使用' : '下一步'}
            {!isLast && <ChevronRight className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>
    </div>
  )
}

/* ─── 箭头组件 ─── */

function Arrow({ placement, rect, cardPos }: { placement: string; rect: DOMRect; cardPos: { left: number; top: number } }) {
  const arrowSize = 8
  let style: React.CSSProperties = {}

  switch (placement) {
    case 'top':
      style = {
        left: rect.left + rect.width / 2 - cardPos.left - arrowSize,
        bottom: -arrowSize * 2,
        borderWidth: `${arrowSize}px ${arrowSize}px 0`,
        borderColor: 'white transparent transparent',
      }
      break
    case 'bottom':
      style = {
        left: rect.left + rect.width / 2 - cardPos.left - arrowSize,
        top: -arrowSize * 2,
        borderWidth: `0 ${arrowSize}px ${arrowSize}px`,
        borderColor: 'transparent transparent white',
      }
      break
    case 'left':
      style = {
        top: rect.top + rect.height / 2 - cardPos.top - arrowSize,
        right: -arrowSize * 2,
        borderWidth: `${arrowSize}px 0 ${arrowSize}px ${arrowSize}px`,
        borderColor: 'transparent transparent transparent white',
      }
      break
    case 'right':
      style = {
        top: rect.top + rect.height / 2 - cardPos.top - arrowSize,
        left: -arrowSize * 2,
        borderWidth: `${arrowSize}px ${arrowSize}px ${arrowSize}px 0`,
        borderColor: 'transparent white transparent transparent',
      }
      break
  }

  return <div className="absolute h-0 w-0" style={{ ...style, borderStyle: 'solid' }} />
}
