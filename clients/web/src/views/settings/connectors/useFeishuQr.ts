import { useEffect, useState } from 'react'
import { conn } from '../../../conn/client.ts'
import {
  newClientOpId,
  type ConfigRefusedData,
  type FeishuQrPollRes,
  type FeishuQrStartRes,
} from './helpers.ts'

export function useFeishuQr({
  open,
  onSuccess,
  onError,
  onClearFeedback,
}: {
  open: boolean
  onSuccess: (msg: string) => void
  onError: (msg: string) => void
  onClearFeedback: () => void
}) {
  const [qrMode, setQrMode] = useState<'app-register' | 'lark-login'>('app-register')
  const [qrFlow, setQrFlow] = useState<FeishuQrStartRes | null>(null)
  const [qrPoll, setQrPoll] = useState<FeishuQrPollRes | null>(null)
  const [qrBusy, setQrBusy] = useState(false)
  const [qrAckKeys, setQrAckKeys] = useState<string[] | null>(null)
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000))

  // Poll active Feishu QR flow while modal is open and pending
  useEffect(() => {
    if (!open || !qrFlow) return
    if (qrPoll && qrPoll.status !== 'pending') return

    let active = true
    const pollOnce = async () => {
      try {
        const res = await conn.request('GET', `/api/v1/connectors/feishu/qr/${encodeURIComponent(qrFlow.flow_id)}`)
        if (!active) return
        if (res.status === 200) {
          setQrPoll(res.body as FeishuQrPollRes)
        } else {
          const msg = (res.body as { error?: string } | null)?.error
          setQrPoll({ status: 'error', error: msg || `轮询失败（HTTP ${res.status}）` })
        }
      } catch (e) {
        if (active) setQrPoll({ status: 'error', error: e instanceof Error ? e.message : '轮询中断' })
      }
    }

    const pollTimer = window.setInterval(() => void pollOnce(), 2500)
    const tickTimer = window.setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000)
    return () => {
      active = false
      window.clearInterval(pollTimer)
      window.clearInterval(tickTimer)
    }
  }, [open, qrFlow, qrPoll])

  const changeMode = (mode: 'app-register' | 'lark-login') => {
    setQrMode(mode)
    setQrFlow(null)
    setQrPoll(null)
    setQrAckKeys(null)
  }

  const startQr = async (mode: 'app-register' | 'lark-login') => {
    setQrMode(mode)
    setQrBusy(true)
    onClearFeedback()
    setQrAckKeys(null)
    setQrPoll(null)
    try {
      const res = await conn.request('POST', '/api/v1/connectors/feishu/qr/start', {
        body: { mode },
        client_op_id: newClientOpId(),
      })
      if (res.status === 200) {
        setQrFlow(res.body as FeishuQrStartRes)
        setQrPoll({ status: 'pending' })
        setNowSec(Math.floor(Date.now() / 1000))
      } else if (res.status === 404 || res.status === 405) {
        onError('当前主节点版本尚未支持扫码授权接口，请先在「设备、节点与配对」升级主节点，或切换到「手动填入凭据」。')
      } else {
        onError((res.body as { error?: string } | null)?.error || `发起扫码授权失败（HTTP ${res.status}）`)
      }
    } catch (e) {
      onError(e instanceof Error ? e.message : '无法连接主节点')
    } finally {
      setQrBusy(false)
    }
  }

  const applyQr = async (ack?: string[]) => {
    if (!qrFlow) return
    setQrBusy(true)
    onError('')
    try {
      const res = await conn.request('POST', `/api/v1/connectors/feishu/qr/${encodeURIComponent(qrFlow.flow_id)}/apply`, {
        body: ack?.length ? { ack } : {},
        client_op_id: newClientOpId(),
      })
      if (res.status === 200) {
        setQrAckKeys(null)
        setQrPoll((prev) => (prev ? { ...prev, status: 'applied' } : { status: 'applied' }))
        onSuccess(
          qrFlow.mode === 'app-register'
            ? '已完成飞书应用凭据写入并热重载长连接'
            : '已完成个人身份（lark-cli）登录授权',
        )
      } else if (res.status === 409) {
        const body = res.body as ConfigRefusedData | undefined
        if (body?.need_ack?.length) setQrAckKeys(body.need_ack)
        else onError(body?.error || '确认应用授权失败（409）')
      } else {
        onError((res.body as { error?: string } | null)?.error || `应用授权失败（HTTP ${res.status}）`)
      }
    } catch (e) {
      onError(e instanceof Error ? e.message : '应用授权失败')
    } finally {
      setQrBusy(false)
    }
  }

  const qrSecondsLeft = qrFlow ? Math.max(0, Math.floor(qrFlow.expires_at / 1000) - nowSec) : 0

  return {
    qrMode,
    changeMode,
    qrFlow,
    qrPoll,
    qrBusy,
    qrAckKeys,
    clearQrAck: () => setQrAckKeys(null),
    qrSecondsLeft,
    startQr,
    applyQr,
  }
}
