// Desktop in-app update banner & shared hook: silent when up to date; surfaces a single-click verified update bar
// whenever GitHub Releases has a newer client-v* build.
import { useEffect, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { bridge, type UpdateState } from '../bridge.ts'

export function useDesktopUpdater(): {
  state: UpdateState | null
  check: () => void
  download: () => void
  openRelease: () => void
} {
  const upd = bridge?.updater
  const [state, setState] = useState<UpdateState | null>(null)
  useEffect(() => {
    if (!upd) return
    let active = true
    void upd.state().then((s) => { if (active) setState(s) }).catch(() => {})
    const off = upd.onStatus((s) => { if (active) setState(s) })
    return () => { active = false; off() }
  }, [upd])

  return {
    state,
    check: () => { if (upd) void upd.check().then(setState).catch(() => {}) },
    download: () => { if (upd) void upd.download().then(setState).catch(() => {}) },
    openRelease: () => { if (state?.releaseUrl) void bridge?.link.open(state.releaseUrl) },
  }
}

export function UpdateBanner() {
  const { state, download, openRelease } = useDesktopUpdater()
  const [dismissed, setDismissed] = useState<string | null>(null)
  if (!state) return null
  if (state.status === 'idle' || state.status === 'checking' || state.status === 'up_to_date') return null
  if (state.status === 'available' && dismissed === state.latestVersion) return null

  let text = ''
  if (state.status === 'available') text = `发现客户端新版本 v${state.latestVersion}（当前 v${state.currentVersion}）`
  else if (state.status === 'downloading') text = `正在下载新版本 v${state.latestVersion ?? ''}… ${state.progressPct ?? 0}%`
  else if (state.status === 'installing') text = 'SHA-256 校验通过，正在安装更新并准备重启…'
  else if (state.status === 'ready') text = '更新已就绪（如未自动重启，请在打开的 DMG 中替换应用）'
  else if (state.status === 'error') text = `更新失败：${state.error ?? '请稍后重试'}`

  return (
    <View testID="update-banner" className="flex-row items-center gap-2.5 px-4 py-2 bg-card border-b border-border">
      <View className="w-2 h-2 rounded-full bg-accent" />
      <Text className="text-foreground text-xs flex-1">{text}</Text>
      {state.status === 'available' ? (
        <>
          <Pressable testID="update-now" onPress={download} className="px-2.5 py-1 rounded-lg bg-accent hover:opacity-90">
            <Text className="text-accent-foreground text-xs font-medium">一键更新并重启</Text>
          </Pressable>
          <Pressable onPress={() => setDismissed(state.latestVersion)} className="px-2.5 py-1 rounded-lg border border-border bg-card hover:bg-muted">
            <Text className="text-foreground text-xs">稍后</Text>
          </Pressable>
        </>
      ) : null}
      {state.status === 'error' && state.releaseUrl ? (
        <Pressable onPress={openRelease} className="px-2.5 py-1 rounded-lg border border-border bg-card hover:bg-muted">
          <Text className="text-foreground text-xs">打开发布页</Text>
        </Pressable>
      ) : null}
    </View>
  )
}
