import { useCallback, useMemo, useState } from 'react'
import { toast } from 'sonner'
import {
  BUILTIN_PRESETS,
  DEFAULT_TUNING,
  type StylePreset,
  type Tuning,
} from '@/lib/themes'
import {
  createCustomPreset,
  loadCustomPresets,
  loadLastPresetId,
  loadTuning,
  persistCustomPresets,
  persistLastPresetId,
  persistTuning,
  upsertImportedPreset,
} from '@/lib/presets'

/**
 * 预设状态：内置 + 自定义 + 字体 + 调参。
 * 选预设时一并应用预设自带的字体性格；调参每次变化都立即落盘。
 */
export function usePresetState() {
  const [customPresets, setCustomPresets] = useState<StylePreset[]>(loadCustomPresets)
  const allPresets = useMemo(
    () => [...BUILTIN_PRESETS, ...customPresets],
    [customPresets],
  )

  const [presetId, setPresetId] = useState<string>(
    () => loadLastPresetId() ?? BUILTIN_PRESETS[0].id,
  )
  const preset = allPresets.find((p) => p.id === presetId) ?? BUILTIN_PRESETS[0]
  const [serif, setSerif] = useState<boolean>(() => preset.serif)
  const [tuning, setTuning] = useState<Tuning>(loadTuning)

  const selectPreset = useCallback((p: StylePreset) => {
    setPresetId(p.id)
    setSerif(p.serif) // 预设自带字体性格，选中时一并应用
    persistLastPresetId(p.id)
  }, [])

  const updateTuning = useCallback((next: Tuning) => {
    setTuning(next)
    persistTuning(next)
  }, [])

  const resetTuning = useCallback(() => updateTuning(DEFAULT_TUNING), [updateTuning])

  const saveCustom = useCallback(
    (name: string, primary: string): StylePreset => {
      const p = createCustomPreset(preset, name, primary, serif)
      const next = [...customPresets, p]
      setCustomPresets(next)
      persistCustomPresets(next)
      selectPreset(p)
      toast.success(`预设「${p.name}」已保存`)
      return p
    },
    [preset, serif, customPresets, selectPreset],
  )

  const deleteCustom = useCallback(
    (id: string) => {
      const next = customPresets.filter((p) => p.id !== id)
      setCustomPresets(next)
      persistCustomPresets(next)
      if (presetId === id) {
        selectPreset(BUILTIN_PRESETS[0])
      }
      toast.success('预设已删除')
    },
    [customPresets, presetId, selectPreset],
  )

  /** 导入解析出来的整套样式（配色 + 骨架 + 微调），保存并自动套用 */
  const importStyle = useCallback(
    (p: StylePreset, t: Tuning) => {
      const next = upsertImportedPreset(customPresets, p)
      setCustomPresets(next)
      persistCustomPresets(next)
      updateTuning(t)
      selectPreset(p)
      toast.success(`预设「${p.name}」已导入`)
    },
    [customPresets, updateTuning, selectPreset],
  )

  return {
    preset,
    allPresets,
    customPresets,
    serif,
    setSerif,
    tuning,
    updateTuning,
    resetTuning,
    selectPreset,
    saveCustom,
    deleteCustom,
    importStyle,
  }
}
