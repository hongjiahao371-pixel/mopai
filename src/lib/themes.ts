/** 排版骨架：决定标题、引用、加粗等元素「怎么画」，而不只是「什么颜色」 */
export interface LayoutStyle {
  /** 一级标题：双线章节符 / 居中大标题 */
  h1: 'chapter' | 'center'
  /** 二级标题：左竖条 / 色块徽章 / 下划线 / 居中装饰 / 朴素分割线 */
  h2: 'bar' | 'badge' | 'underline' | 'center' | 'plain'
  /** 徽章式标题是否做成胶囊圆角 */
  h2BadgePill?: boolean
  /** 二级标题下是否显示阅读进度条（仅 h2 = bar 时生效） */
  progress?: boolean
  /** 三级标题：主题色 / 正文色 */
  h3: 'color' | 'plain'
  /** 引用：浅底卡片 / 左竖线 / 居中金句 */
  quote: 'card' | 'border' | 'center'
  /** quote=card 时用中性浅灰底（微信默认引用的浅灰卡片），不走主题色 */
  quoteNeutral?: boolean
  /** 加粗：主题色 / 纯加粗 / 浅底高亮 / 下划线 */
  strong: 'color' | 'bold' | 'highlight' | 'underline'
  /** 正文是否首行缩进 2 字符 */
  indent?: boolean
}

export interface WxTheme {
  id: string
  name: string
  /** 主题色（标题、加粗、引用等重点元素） */
  primary: string
  /** 主题色的浅色底，用于引用块、表头等 */
  primarySoft: string
  /** 正文颜色 */
  text: string
  /** 弱化文字颜色（图注、外链提示等） */
  muted: string
}

export interface ImportedBlockStyle {
  /** 承载边框、背景、间距和布局的外层样式 */
  outer: string
  /** 承载字号、字重、颜色等文字样式 */
  inner?: string
}

/** 从原文代表性元素提取的安全内联样式，优先于固定骨架渲染。 */
export interface ImportedStyleOverrides {
  body?: string
  paragraph?: string
  h1?: ImportedBlockStyle
  h2?: ImportedBlockStyle
  h3?: ImportedBlockStyle
  quote?: ImportedBlockStyle
  quoteParagraph?: string
  strong?: string
}

/** 一套完整的排版预设 = 配色 + 字体性格 + 排版骨架 */
export interface StylePreset extends WxTheme {
  /** true = 衬线（宋体系），false = 黑体（无衬线） */
  serif: boolean
  builtin: boolean
  layout: LayoutStyle
  importedStyles?: ImportedStyleOverrides
}

/** 从主色推导浅色底（默认 8% 透明度） */
export function softFromHex(hex: string, alpha = 0.08): string {
  const m = hex.replace('#', '')
  const r = parseInt(m.slice(0, 2), 16)
  const g = parseInt(m.slice(2, 4), 16)
  const b = parseInt(m.slice(4, 6), 16)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

export const DEFAULT_LAYOUT: LayoutStyle = {
  h1: 'chapter',
  h2: 'bar',
  progress: true,
  h3: 'color',
  quote: 'card',
  strong: 'color',
}

interface PresetSeed {
  id: string
  name: string
  desc: string
  primary: string
  serif: boolean
  text?: string
  muted?: string
  layout: LayoutStyle
}

function makePreset(seed: PresetSeed): StylePreset & { desc: string } {
  return {
    id: seed.id,
    name: seed.name,
    desc: seed.desc,
    primary: seed.primary,
    primarySoft: softFromHex(seed.primary),
    text: seed.text ?? '#3f3f3f',
    muted: seed.muted ?? '#9a9a9a',
    serif: seed.serif,
    builtin: true,
    layout: seed.layout,
  }
}

export type BuiltinPreset = StylePreset & { desc: string }

export const BUILTIN_PRESETS: BuiltinPreset[] = [
  makePreset({
    id: 'classic',
    name: '经典绿',
    desc: '竖条标题 + 阅读进度条，最稳的公众号风格',
    primary: '#07c160',
    serif: false,
    layout: { h1: 'chapter', h2: 'bar', progress: true, h3: 'color', quote: 'card', strong: 'color' },
  }),
  makePreset({
    id: 'minimal',
    name: '极简黑',
    desc: '去掉一切装饰，只留字号和留白',
    primary: '#1f2d3d',
    serif: false,
    layout: { h1: 'center', h2: 'plain', h3: 'plain', quote: 'border', strong: 'bold' },
  }),
  makePreset({
    id: 'guofeng',
    name: '国风朱砂',
    desc: '衬线居中标题 + 金句引用，适合人文长文',
    primary: '#c04851',
    serif: true,
    text: '#43403c',
    layout: { h1: 'chapter', h2: 'center', h3: 'color', quote: 'center', strong: 'color' },
  }),
  makePreset({
    id: 'business',
    name: '商务蓝',
    desc: '色块徽章标题，条理分明的报告感',
    primary: '#2b579a',
    serif: false,
    layout: { h1: 'center', h2: 'badge', h3: 'color', quote: 'card', strong: 'color' },
  }),
  makePreset({
    id: 'energy',
    name: '活力橘',
    desc: '下划线标题 + 高亮加粗，带货导购首选',
    primary: '#d9730d',
    serif: false,
    layout: { h1: 'chapter', h2: 'underline', h3: 'color', quote: 'card', strong: 'highlight' },
  }),
  makePreset({
    id: 'bamboo',
    name: '清新竹',
    desc: '竖条标题配竖线引用，清爽的技术文',
    primary: '#0f7b6c',
    serif: false,
    layout: { h1: 'chapter', h2: 'bar', progress: true, h3: 'color', quote: 'border', strong: 'color' },
  }),
  makePreset({
    id: 'wisteria',
    name: '梦幻紫',
    desc: '胶囊徽章 + 高亮重点，年轻化表达',
    primary: '#6941c6',
    serif: false,
    layout: { h1: 'center', h2: 'badge', h2BadgePill: true, h3: 'color', quote: 'card', strong: 'highlight' },
  }),
  makePreset({
    id: 'latte',
    name: '文艺拿铁',
    desc: '衬线 + 首行缩进，像书页一样的阅读感',
    primary: '#8c6d4f',
    serif: true,
    text: '#4a3f35',
    muted: '#a89e94',
    layout: { h1: 'center', h2: 'center', h3: 'plain', quote: 'center', strong: 'underline', indent: true },
  }),
]

/** 排版微调：在预设骨架基础上细调节奏 */
export interface Tuning {
  /** 正文字号 px */
  fontSize: number
  /** 行距倍数 */
  lineHeight: number
  /** 段距 em */
  paraSpacing: number
}

export const DEFAULT_TUNING: Tuning = {
  fontSize: 16,
  lineHeight: 1.9,
  paraSpacing: 1.6,
}

/**
 * 图片与上下文字的间距。单独一套，不复用段距——
 * 段距是给"段落"用的节奏（1.6em 在 16px 下约 25px 视觉上是"一行")，
 * 但图片本身占位大，再叠 1.6em 上下就显得稀疏。
 * 0.8em 上下都比较紧，符合公众号图文排版的常规手感。
 */
export const IMAGE_SPACING_EM = 0.8

export const SANS_FONT =
  '-apple-system-font, BlinkMacSystemFont, "Helvetica Neue", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", Arial, sans-serif'

export const SERIF_FONT =
  'Optima, "Songti SC", "Noto Serif SC", "Source Han Serif SC", STSong, SimSun, serif'
