// Mac zero-terminal VPS setup wizard (W7 Beta, docs/tech/11):
// 1) Read-only preflight over system SSH (uses user's ~/.ssh/config & ssh-agent, never asks for passwords/keys)
// 2) One-click provision on empty Linux VPS (installs sbot-hub quiet + loopback sbot-relay + starts managed SSH tunnel + auto-pairs)
// 3) Or one-click reconnect to an already-installed sbot-hub on the VPS
import { useEffect, useState } from 'react'
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native'
import { useRouter } from 'expo-router'
import { bridge, type BootstrapPreflight, type BootstrapResult } from '../src/bridge.ts'
import { useConn } from '../src/conn/client.ts'

const CONFIRM_PHRASE = 'INITIALIZE EMPTY SSBOT INSTANCE'

const STEP_LABELS: Record<string, string> = {
  clone: '1/7 拉取 SStudioBot 主分支代码…',
  hub: '2/7 在 VPS 上静默安装并启动 sbot-hub…',
  relay: '3/7 在 VPS 上安装本机回环中继（127.0.0.1:7840）…',
  link: '4/7 生成中继令牌并打通回环连接…',
  pair: '5/7 获取一次性配对码…',
  tunnel: '6/7 在本机建立内建 SSH 加密隧道…',
  connecting: '7/7 正在自动完成 Noise 加密配对并进入主界面…',
}

function isPreflight(r: BootstrapResult | null): r is BootstrapPreflight {
  return Boolean(r && 'data' in r)
}

export default function Setup() {
  const router = useRouter()
  const connState = useConn()
  const [host, setHost] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [step, setStep] = useState<string | null>(null)
  const [check, setCheck] = useState<BootstrapResult | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const bootstrap = bridge?.bootstrap

  useEffect(() => {
    if (connState.s === 'live') router.replace('/')
  }, [connState.s, router])

  useEffect(() => {
    if (!bootstrap) return
    return bootstrap.onProgress((s) => setStep(s))
  }, [bootstrap])

  if (!bootstrap) {
    return (
      <View testID="screen" className="flex-1 bg-background p-6 gap-3">
        <Text className="text-foreground text-lg font-semibold">从零安装 VPS（SSH）</Text>
        <Text className="text-muted-foreground">图形化 SSH 首装只在 Mac 桌面客户端里可用。</Text>
        <Pressable onPress={() => router.replace('/pair')} className="self-start px-3 py-2 rounded-lg border border-border">
          <Text className="text-foreground">返回配对</Text>
        </Pressable>
      </View>
    )
  }

  const runPreflight = async () => {
    const h = host.trim()
    if (!h) return
    setBusy(true)
    setActionError(null)
    setStep(null)
    try {
      setCheck(await bootstrap.preflight({ host: h }))
    } catch {
      setCheck({ ok: false, error: '预检调用失败' })
    } finally {
      setBusy(false)
    }
  }

  const runProvision = async () => {
    const h = host.trim()
    if (!h || confirm !== CONFIRM_PHRASE) return
    setBusy(true)
    setActionError(null)
    setStep('clone')
    try {
      const res = await bootstrap.provision({ host: h }, confirm)
      if (!res.ok) {
        setActionError(res.error)
        setBusy(false)
        setStep(null)
      }
      // On success, Electron main reloads directly into `/` and auto-completes Noise pairing.
    } catch {
      setActionError('一键安装流程异常中断')
      setBusy(false)
      setStep(null)
    }
  }

  const runConnectExisting = async () => {
    const h = host.trim()
    if (!h) return
    setBusy(true)
    setActionError(null)
    setStep('pair')
    try {
      const res = await bootstrap.connectExisting({ host: h })
      if (!res.ok) {
        setActionError(res.error)
        setBusy(false)
        setStep(null)
      }
    } catch {
      setActionError('自动建隧道与配对失败')
      setBusy(false)
      setStep(null)
    }
  }

  const pf = isPreflight(check) ? check : null
  const canProvision = Boolean(pf && pf.ok && pf.data === 'absent')
  const canReconnect = Boolean(pf && pf.data === 'hub_only' && pf.hubActive && pf.relayActive)

  return (
    <ScrollView testID="screen" className="flex-1 bg-background" contentContainerClassName="p-6 gap-4">
      <View className="flex-row items-center justify-between">
        <Text className="text-foreground text-lg font-semibold">图形化首装 VPS（Beta）</Text>
        <Pressable disabled={busy} onPress={() => router.replace('/pair')} className="px-3 py-1.5 rounded-lg border border-border">
          <Text className="text-foreground text-xs">手动配对</Text>
        </Pressable>
      </View>

      <Text className="text-muted-foreground text-xs">
        全程在窗口内完成，无需开终端：使用你 Mac 当前用户的 ~/.ssh/config、ssh-agent 和 known_hosts；不收集密码、不读私钥；安装后默认静默（飞书 shadow、任务与公网开关全关），并由 App 自动托管加密 SSH 隧道连接。
      </Text>

      <View className="gap-2">
        <Text className="text-foreground text-sm font-medium">1. 输入 VPS 的 SSH 别名并检测</Text>
        <TextInput
          testID="setup-host"
          editable={!busy}
          value={host}
          onChangeText={setHost}
          placeholder="SSH config 主机别名（如 my-vps）"
          autoCapitalize="none"
          autoCorrect={false}
          className="border border-border rounded-lg p-2 text-foreground"
        />
        <Pressable
          testID="setup-preflight"
          disabled={busy || !host.trim()}
          onPress={() => void runPreflight()}
          className={`self-start px-3 py-2 rounded-lg bg-primary ${busy || !host.trim() ? 'opacity-50' : ''}`}
        >
          <Text className="text-primary-foreground">{busy && !step ? '检测中…' : '检测 VPS'}</Text>
        </Pressable>
      </View>

      {check && !pf && 'error' in check ? (
        <View className="p-3 rounded-lg border border-destructive">
          <Text testID="setup-error" className="text-destructive text-sm">{check.error}</Text>
        </View>
      ) : null}

      {pf ? (
        <View className="p-3 rounded-lg border border-border gap-1">
          <Text className="text-foreground text-sm font-medium">
            预检结果：{pf.ok ? '空机就绪，可一键安装 Beta' : canReconnect ? '检测到已运行的 Beta 实例，可直接连上' : '未满足全新安装条件'}
          </Text>
          <Text className="text-muted-foreground text-xs">系统：{pf.os} · Node：{pf.node ?? '未找到'}（需 ≥ 24）</Text>
          <Text className="text-muted-foreground text-xs">
            工具：git {pf.git ? '✓' : '✗'} · curl {pf.curl ? '✓' : '✗'} · openssl {pf.openssl ? '✓' : '✗'} · sudo {pf.sudo ? '✓' : '✗'} · systemd {pf.systemd ? '✓' : '✗'}
          </Text>
          <Text className="text-muted-foreground text-xs">
            服务：sbot-hub {pf.hubActive ? '运行中' : '未运行'} · sbot-relay {pf.relayActive ? '运行中' : '未运行'}
          </Text>
          <Text className="text-muted-foreground text-xs">
            目录状态：{pf.data === 'absent' ? '空（安全，可从零安装）' : pf.data === 'hub_only' ? '已有 /srv/data/sbot-hub（不覆盖）' : '存在旧目录 /srv/data/sbot 或 /srv/sbot（拒绝覆盖）'}
          </Text>
        </View>
      ) : null}

      {canProvision ? (
        <View className="p-4 rounded-lg border border-border gap-3">
          <Text className="text-foreground text-sm font-medium">2. 一键安装并连上 Beta</Text>
          <Text className="text-muted-foreground text-xs">
            将自动在 VPS 安装 sbot-hub（静默配置）和本机回环 sbot-relay（不暴露公网端口），再由 Mac App 自动建立内建 SSH 隧道并完成配对。配对后所有模型、密钥与配置均在窗口内填写。
          </Text>
          <Text className="text-muted-foreground text-xs">
            请输入确认文字：{CONFIRM_PHRASE}
          </Text>
          <TextInput
            testID="setup-confirm"
            editable={!busy}
            value={confirm}
            onChangeText={setConfirm}
            placeholder={CONFIRM_PHRASE}
            autoCapitalize="characters"
            autoCorrect={false}
            className="border border-border rounded-lg p-2 text-foreground"
          />
          <Pressable
            testID="setup-provision"
            disabled={busy || confirm !== CONFIRM_PHRASE}
            onPress={() => void runProvision()}
            className={`self-start px-4 py-2 rounded-lg bg-primary ${busy || confirm !== CONFIRM_PHRASE ? 'opacity-50' : ''}`}
          >
            <Text className="text-primary-foreground">{busy ? '安装并连接中…' : '一键安装并连上 Beta'}</Text>
          </Pressable>
        </View>
      ) : null}

      {canReconnect ? (
        <View className="p-4 rounded-lg border border-border gap-2">
          <Text className="text-foreground text-sm font-medium">直接连接到已有 Beta 实例</Text>
          <Text className="text-muted-foreground text-xs">
            目标 VPS 上 sbot-hub 与 sbot-relay 均已在运行。点击下面按钮自动拉起内建 SSH 隧道并配对这台 Mac。
          </Text>
          <Pressable
            testID="setup-reconnect"
            disabled={busy}
            onPress={() => void runConnectExisting()}
            className={`self-start px-4 py-2 rounded-lg bg-primary ${busy ? 'opacity-50' : ''}`}
          >
            <Text className="text-primary-foreground">{busy ? '连接并配对中…' : '建立隧道并自动配对'}</Text>
          </Pressable>
        </View>
      ) : null}

      {step ? (
        <View className="p-3 rounded-lg bg-secondary gap-1">
          <Text testID="setup-progress" className="text-foreground text-sm font-medium">
            {STEP_LABELS[step] ?? '正在处理…'}
          </Text>
          <Text className="text-muted-foreground text-xs">首次安装会拉取并安装依赖，大约需要 1–2 分钟，请保持窗口打开。</Text>
        </View>
      ) : null}

      {actionError ? (
        <View className="p-3 rounded-lg border border-destructive">
          <Text testID="setup-action-error" className="text-destructive text-sm">{actionError}</Text>
        </View>
      ) : null}
    </ScrollView>
  )
}
