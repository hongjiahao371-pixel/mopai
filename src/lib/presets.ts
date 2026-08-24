import { DEFAULT_LAYOUT, DEFAULT_TUNING, softFromHex, type StylePreset, type Tuning } from './themes'

const CUSTOM_KEY = 'mopai:custom-presets'
const LAST_KEY = 'mopai:last-preset'

/** 从 localStorage 读取用户保存的自定义预设，任何一步出错都安全降级为空数组 */
export function loadCustomPresets(): StylePreset[] {
  try {
    const raw = localStorage.getItem(CUSTOM_KEY)
    if (!raw) return []
    const arr = JSON.parse(raw)
    if (!Array.isArray(arr)) return []
    const presets = arr
      .filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string' && typeof p.primary === 'string')
      .map((p) => ({
        id: p.id,
        name: String(p.name).slice(0, 12),
        primary: p.primary,
        primarySoft: softFromHex(p.primary),
        text: typeof p.text === 'string' ? p.text : '#3f3f3f',
        muted: typeof p.muted === 'string' ? p.muted : '#9a9a9a',
        serif: Boolean(p.serif),
        // 旧版本保存的预设没有 layout 字段，回退到经典骨架
        layout: p.layout && typeof p.layout === 'object' ? p.layout : DEFAULT_LAYOUT,
        importedStyles:
          p.importedStyles && typeof p.importedStyles === 'object' ? p.importedStyles : undefined,
        builtin: false,
      }))
    return presets.reduce<StylePreset[]>((list, preset) => upsertImportedPreset(list, preset), [])
  } catch {
    return []
  }
}

/** 同一篇文章重复导入时更新原预设，并顺手清理旧版本留下的同名副本。 */
export function upsertImportedPreset(list: StylePreset[], preset: StylePreset): StylePreset[] {
  if (!preset.id.startsWith('imported-')) return [...list, preset]
  const isStable = preset.id.startsWith('imported-title-')
  const hasStableReplacement = list.some(
    (existing) => existing.id.startsWith('imported-title-') && existing.name === preset.name,
  )
  if (!isStable && hasStableReplacement) return list
  return [
    ...list.filter(
      (existing) =>
        existing.id !== preset.id &&
        !(
          !existing.id.startsWith('imported-title-') &&
          existing.id.startsWith('imported-') &&
          existing.name === preset.name
        ),
    ),
    preset,
  ]
}

export function persistCustomPresets(list: StylePreset[]) {
  try {
    localStorage.setItem(CUSTOM_KEY, JSON.stringify(list))
  } catch {
    // 存储满了或被禁用时静默失败，不影响主功能
  }
}

export function loadLastPresetId(): string | null {
  try {
    return localStorage.getItem(LAST_KEY)
  } catch {
    return null
  }
}

export function persistLastPresetId(id: string) {
  try {
    localStorage.setItem(LAST_KEY, id)
  } catch {
    // 同上
  }
}

/**
 * 创建一套自定义预设：以当前选中的风格为底，换一个新主色。
 * 排版骨架（标题/引用/加粗样式）完整继承当前预设。
 */
export function createCustomPreset(
  base: StylePreset,
  name: string,
  primary: string,
  serif: boolean,
): StylePreset {
  return {
    ...base,
    id: `custom-${Date.now()}`,
    name: name.trim().slice(0, 12) || '我的预设',
    primary,
    primarySoft: softFromHex(primary),
    serif,
    builtin: false,
  }
}

const TUNING_KEY = 'mopai:tuning'

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback
}

/** 读取微调设置，越界或损坏时回落到默认值 */
export function loadTuning(): Tuning {
  try {
    const raw = localStorage.getItem(TUNING_KEY)
    if (!raw) return DEFAULT_TUNING
    const p = JSON.parse(raw)
    return {
      fontSize: clampNum(p.fontSize, 14, 18, DEFAULT_TUNING.fontSize),
      lineHeight: clampNum(p.lineHeight, 1.5, 2.3, DEFAULT_TUNING.lineHeight),
      paraSpacing: clampNum(p.paraSpacing, 0.8, 2.4, DEFAULT_TUNING.paraSpacing),
    }
  } catch {
    return DEFAULT_TUNING
  }
}

export function persistTuning(t: Tuning) {
  try {
    localStorage.setItem(TUNING_KEY, JSON.stringify(t))
  } catch {
    // 静默失败
  }
}

const DRAFT_KEY = 'mopai:draft'

/** 读取自动保存的草稿，没有则返回 null（调用方回落到示例文档） */
export function loadDraft(): string | null {
  try {
    return localStorage.getItem(DRAFT_KEY)
  } catch {
    return null
  }
}

export function persistDraft(markdown: string): boolean {
  try {
    localStorage.setItem(DRAFT_KEY, markdown)
    return true
  } catch {
    return false
  }
}
