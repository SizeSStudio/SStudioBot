// 它自己: 省心 (§寸6: only narrows pushes; only I switch it, here or in a DM I typed), phone notifications (Android),
// and the ways in to the rest (P5 #4–#12, #31–#46, #49): status, runs, jobs, memory, proposals, usage, config, secrets,
// models, connections, sources, devices, nodes.
import { Text, View } from 'react-native'
import { actions, push, store, usePush, writes } from '../../src/conn/client.ts'
import { useEntity, useWrites } from '../../src/store/hooks.ts'
import { Btn, Refusal, Row } from '../../src/ui/kit.tsx'
import { Go, Page } from '../../src/ui/page.tsx'

const PUSH: Record<string, string> = {
  unknown: '…', unavailable: '这一版没有手机推送（没接 Firebase）', off: '关着：推送走渠道', hub_off: '主那边还没开手机推送：推送走渠道',
  denied: '系统没给通知权限：推送走渠道', on: '开着', error: '没连上',
}

export default function Self() {
  const ease = useEntity(store, 'ease', 'ease')?.data
  const { busy, refusal } = useWrites(writes, (w) => ({ busy: w.busy('ease'), refusal: w.refusal('ease') }))
  const p = usePush()
  return (
    <Page title="它自己" back={{ href: '/', label: '对话' }}>

      <View className="rounded-lg border border-border p-3 gap-2">
        <Row>
          <Text className="text-foreground font-semibold flex-1">省心{ease?.on && ease.day ? ` · 第 ${ease.day} 天` : ''}</Text>
          <Btn small variant={ease?.on ? 'primary' : 'outline'} label={ease?.on ? '开着（点了关）' : '关着（点了开）'} busy={busy} disabled={!ease}
            onPress={() => void actions.setEase(!ease?.on)} testID="ease-toggle" />
        </Row>
        <Text className="text-muted-foreground text-xs">只少推一些；看得到的、闸门、审批、预算都不变。它自己不会切。</Text>
        <Refusal op={refusal} onDismiss={(id) => writes.dismiss(id)} />
      </View>

      {p.s !== 'unavailable' ? (
        <View className="rounded-lg border border-border p-3 gap-2">
          <Row>
            <Text className="text-foreground font-semibold flex-1">手机通知</Text>
            <Btn small label={p.s === 'off' ? '打开' : '关掉'} onPress={() => void push.setEnabled(p.s === 'off')} testID="push-toggle" />
          </Row>
          <Text className="text-muted-foreground text-xs">{PUSH[p.s]}{p.s === 'error' && p.why ? `（${p.why}）` : ''}</Text>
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
