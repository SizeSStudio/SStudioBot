// 它自己: 省心 (§寸6: only narrows pushes; only I switch it, here or in a DM I typed), phone notifications (Android),
// and the ways in to the rest (P5 #4–#12, #31–#46, #49): status, runs, jobs, memory, proposals, usage, config, secrets,
// models, connections, sources, devices, nodes.
import { Text, View } from 'react-native'
import { actions, push, store, usePush, writes } from '../../src/conn/client.ts'
import { useEntity, useWrites } from '../../src/store/hooks.ts'
import { Btn, Refusal, Row } from '../../src/ui/kit.tsx'
import { Go, Page } from '../../src/ui/page.tsx'
import { useDesktopUpdater } from '../../src/ui/UpdateBanner.tsx'

const PUSH: Record<string, string> = {
  unknown: '…', unavailable: '这一版没有手机推送（没接 Firebase）', off: '关着：推送走渠道', hub_off: '主那边还没开手机推送：推送走渠道',
  denied: '系统没给通知权限：推送走渠道', on: '开着', error: '没连上',
}

export default function Self() {
  const ease = useEntity(store, 'ease', 'ease')?.data
  const { busy, refusal } = useWrites(writes, (w) => ({ busy: w.busy('ease'), refusal: w.refusal('ease') }))
  const p = usePush()
  const upd = useDesktopUpdater()
  const us = upd.state
  return (
    <Page title="它自己" back={{ href: '/', label: '对话' }}>

      <View className="rounded-2xl border border-border bg-card p-4 gap-2">
        <Row>
          <Text className="text-foreground text-[14px] font-semibold flex-1">省心{ease?.on && ease.day ? ` · 第 ${ease.day} 天` : ''}</Text>
          <Btn small variant={ease?.on ? 'primary' : 'outline'} label={ease?.on ? '开着（点了关）' : '关着（点了开）'} busy={busy} disabled={!ease}
            onPress={() => void actions.setEase(!ease?.on)} testID="ease-toggle" />
        </Row>
        <Text className="text-muted-foreground text-xs leading-5">只少推一些；看得到的、闸门、审批、预算都不变。它自己不会切。</Text>
        <Refusal op={refusal} onDismiss={(id) => writes.dismiss(id)} />
      </View>

      {p.s !== 'unavailable' ? (
        <View className="rounded-2xl border border-border bg-card p-4 gap-2">
          <Row>
            <Text className="text-foreground text-[14px] font-semibold flex-1">手机通知</Text>
            <Btn small label={p.s === 'off' ? '打开' : '关掉'} onPress={() => void push.setEnabled(p.s === 'off')} testID="push-toggle" />
          </Row>
          <Text className="text-muted-foreground text-xs">{PUSH[p.s]}{p.s === 'error' && p.why ? `（${p.why}）` : ''}</Text>
        </View>
      ) : null}

      {us ? (
        <View className="rounded-2xl border border-border bg-card p-4 gap-2">
          <Row>
            <Text className="text-foreground text-[14px] font-semibold flex-1">客户端版本 · v{us.currentVersion}</Text>
            {us.status === 'available' ? (
              <Btn small variant="primary" label={`更新到 v${us.latestVersion}`} onPress={upd.download} testID="self-update-download" />
            ) : (
              <Btn small variant="outline" label={us.status === 'checking' ? '检查中…' : '检查更新'} disabled={us.status === 'checking' || us.status === 'downloading' || us.status === 'installing'} onPress={upd.check} testID="self-update-check" />
            )}
          </Row>
          <Text className="text-muted-foreground text-xs leading-5">
            {us.status === 'up_to_date' ? '已是最新版本'
              : us.status === 'available' ? `发现新版本 v${us.latestVersion}（SHA-256 校验后自动替换重启）`
              : us.status === 'downloading' ? `正在下载新版本… ${us.progressPct ?? 0}%`
              : us.status === 'installing' ? '校验通过，正在安装并重启…'
              : us.status === 'ready' ? '更新已就绪'
              : us.status === 'error' ? `检查/更新失败：${us.error ?? ''}`
              : '从 GitHub Releases 检查新版客户端'}
          </Text>
        </View>
      ) : null}

      <Go href="/self/status" label="状态" hint="花费、待批、健康、没发出去的、巡检" testID="go-status" />
      <Go href="/self/runs" label="运行" hint="每条 run 和链路" testID="go-runs" />
      <Go href="/self/jobs" label="定时" testID="go-jobs" />
      <Go href="/self/sources" label="信息源" testID="go-sources" />
      <Go href="/self/memory" label="记忆" hint="提交、页面、搜索、整理" testID="go-memory" />
      <Go href="/self/proposals" label="提案" hint="批、拒、回滚、体检、不再提的" testID="go-proposals" />
      <Go href="/self/usage" label="用量" testID="go-usage" />
      <Go href="/self/config" label="配置" hint="文件、模型、密钥、改动" testID="go-config" />
      <Go href="/self/groups" label="群" testID="go-groups" />
      <Go href="/self/devices" label="设备" />
      <Go href="/self/nodes" label="节点" testID="nodes-link" />
    </Page>
  )
}
