import { useEffect, useMemo, useState } from 'react'
import type { z } from 'zod'
import type { FormFieldError, FormPayload } from '../../../../../protocol/api/config-form.ts'
import type { ConfigRefused, ModelsRes } from '../../../../../protocol/api/itself.ts'
import { w5, writes } from '../../conn/client.ts'
import { keyPath, visible } from '../../../../shared/src/w5/form.ts'
import {
  EmptyCard,
  ModalSheet,
  SegmentedControl,
  SettingsPageHeader,
  SettingsRow,
  SettingsSection,
  StatusPill,
} from '../../components/ui.tsx'
import { Icon } from '../../lib/icons.tsx'
import { RefusalBanner, useTarget } from '../../lib/runtime.tsx'
import { useHubGet, type SettingsPane } from '../../lib/workbench.ts'
import { FormFieldRenderer } from './SystemPanes.tsx'
import { VoiceSetup, takeVoiceSetupRequest, useVoiceState } from './VoiceSetup.tsx'

type ModelsData = z.infer<typeof ModelsRes>
type ConfigRefusedData = z.infer<typeof ConfigRefused>

type ProfileTab = 'identity' | 'birth'

export function ProfilePane({
  onSelectPane,
  onJumpConfig,
}: {
  onSelectPane: (p: SettingsPane) => void
  onJumpConfig: (file: string) => void
}) {
  const { data: modelsData } = useHubGet<ModelsData>('/api/v1/models')
  const { data: peopleForm, loading: peopleLoading, reload: reloadPeople } = useHubGet<FormPayload>('/api/v1/config/people.yaml/form')
  const { data: profileForm, loading: profileLoading, reload: reloadProfile } = useHubGet<FormPayload>('/api/v1/self/profile')
  const voice = useVoiceState()
  const [voiceOpen, setVoiceOpen] = useState(takeVoiceSetupRequest)

  const [tab, setTab] = useState<ProfileTab>('identity')
  const [peopleValues, setPeopleValues] = useState<unknown>(null)
  const [profileValues, setProfileValues] = useState<unknown>(null)
  const [saving, setSaving] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [localErr, setLocalErr] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<FormFieldError[]>([])
  const [pendingAck, setPendingAck] = useState<{
    kind: ProfileTab
    keys: string[]
    values: unknown
  } | null>(null)

  useEffect(() => { if (peopleForm) { setPeopleValues(peopleForm.values); setFieldErrors([]) } }, [peopleForm])
  useEffect(() => { if (profileForm) { setProfileValues(profileForm.values); setFieldErrors([]) } }, [profileForm])

  const { busy: peopleBusy, refusal: peopleRefusal } = useTarget('config:people.yaml')
  const { busy: profileBusy, refusal: profileRefusal } = useTarget('profile')

  // Live readiness checks for the 5-step Init Checklist
  const modelsReady = useMemo(() => {
    const eps = modelsData?.endpoints ?? []
    const chat = (modelsData?.tiers ?? []).find((t) => t.name === 'chat')
    return eps.length > 0 && Boolean(chat?.endpoint && chat?.model)
  }, [modelsData])

  const ownerReady = useMemo(() => {
    const v = peopleForm?.values as { owner?: { name?: string; ids?: Record<string, unknown> } } | undefined
    const name = v?.owner?.name?.trim()
    return Boolean(name)
  }, [peopleForm])

  const birthReady = useMemo(() => {
    const v = profileForm?.values as { birth?: { date?: string; place?: string } } | undefined
    return Boolean(v?.birth?.date)
  }, [profileForm])

  const doSave = async (kind: ProfileTab, values: unknown, ack?: string[]) => {
    setSaving(true)
    setLocalErr(null)
    setFieldErrors([])
    setToast(null)
    const r =
      kind === 'identity'
        ? await w5.saveConfigForm('people.yaml', values, peopleForm?.hash ?? '', ack)
        : await w5.saveProfile(values, profileForm?.hash ?? '', ack)
    setSaving(false)

    const targetKey = kind === 'identity' ? 'config:people.yaml' : 'profile'
    if (r.ok) {
      const stale = writes.refusal(targetKey)
      if (stale) writes.dismiss(stale.id)
      setPendingAck(null)
      setFieldErrors([])
      if (kind === 'identity') {
        reloadPeople()
        setToast('已保存身份与认人信息（people.yaml）')
      } else {
        reloadProfile()
        // §寸7 起头: after birth info, the voice is set together next — said out loud, not skipped silently
        if (voice.confirmed) setToast('已保存出生信息与命盘视角（仅存在主节点 self.yaml）')
        else {
          setToast('已保存出生信息与命盘视角。下一步：在下方确定沟通口吻（你点确认才会写入）')
          setVoiceOpen(true)
        }
      }
      return
    }
    const body = r.body as ConfigRefusedData | undefined
    if (body?.need_ack?.length) {
      const stale = writes.refusal(targetKey)
      if (stale) writes.dismiss(stale.id)
      setPendingAck({ kind, keys: body.need_ack, values })
      return
    }
    if (body?.errors?.length) setFieldErrors(body.errors)
    const fieldErr = body?.errors?.[0]?.message
    setLocalErr(fieldErr || body?.error || r.error || '保存失败')
  }

  const activeForm = tab === 'identity' ? peopleForm : profileForm
  const activeValues = tab === 'identity' ? peopleValues : profileValues
  const setActiveValues = tab === 'identity' ? setPeopleValues : setProfileValues
  const activeLoading = tab === 'identity' ? peopleLoading : profileLoading
  const activeBusy = tab === 'identity' ? peopleBusy : profileBusy
  const activeRefusal = tab === 'identity' ? peopleRefusal : profileRefusal

  return (
    <div className="flex flex-col gap-6" data-testid="profile-init-pane">
      <SettingsPageHeader
        title="个人资料与初始化"
        description="首次使用 UnTread 的一站式初始化入口：集中配置你的身份、出生信息与命盘视角，并核对模型与接入源就绪状态。"
        actions={
          <button
            type="button"
            onClick={() => { reloadPeople(); reloadProfile(); voice.reload() }}
            className="ut-btn-ghost px-2.5 py-1.5 text-xs inline-flex items-center gap-1"
          >
            <Icon name="refresh" size={12} />
            <span>刷新</span>
          </button>
        }
      />

      {/* 5-Step Live Init Checklist */}
      <SettingsSection
        title="初始化清单"
        description="按顺序补齐基础信息后，主节点就能认出你是谁、调通对话模型并开启个性化回看与视角。"
      >
        <SettingsRow
          icon="cpu"
          title="1. 模型与供应商"
          badge={<StatusPill tone={modelsReady ? 'ok' : 'warn'} dot>{modelsReady ? '已就绪' : '待配置'}</StatusPill>}
          description="配置 API 端点、写入密钥并给 chat / work / light 档位选定模型"
          control={
            <button type="button" onClick={() => onSelectPane('models')} className="ut-btn-sec px-2.5 py-1 text-xs">
              {modelsReady ? '查看模型' : '去配置模型'}
            </button>
          }
        />
        <SettingsRow
          icon="self"
          title="2. 我是谁（身份与认人 ID）"
          badge={<StatusPill tone={ownerReady ? 'ok' : 'warn'} dot>{ownerReady ? '已填写' : '未填写'}</StatusPill>}
          description="在 people.yaml 填你的称呼及飞书/微信/GitHub 账号 ID，用于区分「你本人说的话」与别人"
          control={
            <button
              type="button"
              onClick={() => setTab('identity')}
              className={`px-2.5 py-1 text-xs ${tab === 'identity' ? 'ut-btn-primary font-medium' : 'ut-btn-sec'}`}
            >
              编辑身份
            </button>
          }
        />
        <SettingsRow
          icon="sparkle"
          title="3. 出生信息与命盘视角（仅你可见）"
          badge={<StatusPill tone={birthReady ? 'ok' : 'neutral'} dot>{birthReady ? '已填写' : '选填'}</StatusPill>}
          description="保存在主节点 self.yaml，绝不外泄给群聊或日志；填好后可在「回看」页启用紫微/八字等视角"
          control={
            <button
              type="button"
              data-testid="profile-tab-birth"
              onClick={() => setTab('birth')}
              className={`px-2.5 py-1 text-xs ${tab === 'birth' ? 'ut-btn-primary font-medium' : 'ut-btn-sec'}`}
            >
              编辑档案
            </button>
          }
        />
        <SettingsRow
          icon="plug"
          title="4. 接入源、分寸与当下功课"
          badge={<StatusPill tone="neutral">随时调整</StatusPill>}
          description="按需接入飞书/微信/邮箱信息源；日常功课可在左侧「自己」页直接编辑 self/practice.md"
          control={
            <div className="flex items-center gap-1.5">
              <button type="button" onClick={() => onSelectPane('connectors')} className="ut-btn-sec px-2.5 py-1 text-xs">
                接入源
              </button>
              <button type="button" onClick={() => onJumpConfig('self.yaml')} className="ut-btn-ghost px-2 py-1 text-xs">
                分寸设置
              </button>
            </div>
          }
        />
        <SettingsRow
          icon="chat"
          title="5. 确定沟通口吻（仅你可见）"
          badge={
            <span data-testid="voice-step-status">
              <StatusPill tone={voice.confirmed ? 'ok' : 'warn'} dot>{voice.confirmed ? '已确认' : '待确认'}</StatusPill>
            </span>
          }
          description="默认说透、直接；按你的话调一版，看过两组回复对比、你点「就按这个来」才写进 VOICE.md。之后在对话里随时能改，每月复盘最多提 1 条，你点头才改。"
          control={
            <button
              type="button"
              data-testid="voice-step-open"
              onClick={() => setVoiceOpen((v) => !v)}
              className={`px-2.5 py-1 text-xs ${voiceOpen || !voice.confirmed ? 'ut-btn-primary font-medium' : 'ut-btn-sec'}`}
            >
              {voiceOpen ? '收起' : voice.confirmed ? '重新调口吻' : '确定口吻'}
            </button>
          }
        />
      </SettingsSection>

      {ownerReady && voice.loaded && !voice.confirmed && !voiceOpen ? (
        <div
          data-testid="voice-next-step"
          className="px-3.5 py-2.5 rounded-[var(--r-inset)] border border-[var(--accent)]/40 bg-[var(--accent-soft)] text-xs text-[var(--ink-primary)] flex items-center justify-between gap-3"
        >
          <span>下一步：和它一起确定沟通口吻。现在用的是默认口吻，还没按你调过。</span>
          <button type="button" onClick={() => setVoiceOpen(true)} className="ut-btn-primary px-3 py-1 text-xs font-medium shrink-0">
            现在确定
          </button>
        </div>
      ) : null}

      {voiceOpen ? (
        <VoiceSetup
          birthReady={birthReady}
          onClose={() => setVoiceOpen(false)}
          onSaved={() => { setToast(null); voice.reload() }}
        />
      ) : null}

      {/* Inline Editor Switcher */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <SegmentedControl<ProfileTab>
          value={tab}
          onChange={(next) => { setTab(next); setLocalErr(null); setFieldErrors([]); setToast(null) }}
          options={[
            { value: 'identity', label: '我的身份与关系 (people.yaml)' },
            { value: 'birth', label: '出生信息与命盘视角 (self.yaml)' },
          ]}
        />
        <button
          type="button"
          data-testid="profile-save-btn"
          disabled={saving || Boolean(activeBusy) || !activeForm}
          onClick={() => void doSave(tab, activeValues)}
          className="ut-btn-primary px-4 py-1.5 text-xs font-medium"
        >
          {saving || activeBusy ? '保存中…' : tab === 'identity' ? '保存身份信息' : '保存私人档案'}
        </button>
      </div>

      {toast ? (
        <div className="px-3.5 py-2.5 rounded-[var(--r-inset)] bg-[var(--status-online-bg)] border border-[var(--status-ok)]/25 text-xs text-[var(--status-ok)] flex items-center justify-between">
          <span>{toast}</span>
          <button type="button" aria-label="关闭提示" onClick={() => setToast(null)} className="opacity-70 hover:opacity-100">
            <Icon name="close" size={12} />
          </button>
        </div>
      ) : null}

      {localErr ? (
        <div className="px-3.5 py-2.5 rounded-[var(--r-inset)] bg-[var(--status-danger-bg)] border border-[var(--status-danger)]/25 text-xs text-[var(--status-danger)]">
          {localErr}
        </div>
      ) : null}
      <RefusalBanner op={activeRefusal} />

      {tab === 'birth' ? (
        <div className="px-3.5 py-2.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/50 text-xs text-[var(--ink-secondary)] leading-relaxed">
          隐私底线：出生信息只存放在你主节点的 <code className="font-mono">self.yaml</code>，仅在你本人的桌面端与飞书私聊可见，绝不进入群聊、他人对话、代码库或定时任务上下文。
        </div>
      ) : null}

      {activeLoading && !activeForm ? (
        <div className="text-xs text-[var(--ink-tertiary)]">正在读取主节点配置表单…</div>
      ) : !activeForm ? (
        <EmptyCard
          icon="self"
          title="尚未连上主节点"
          description="完成设备配对后，即可在此直接填写你的身份、出生信息与命盘视角。"
        />
      ) : (
        <div className="flex flex-col gap-5">
          {activeForm.spec.sections
            .filter((s) => !s.advanced)
            .map((sec) => {
              const visibleFields = sec.fields.filter(
                (f) => !f.advanced && visible(f, activeValues, sec.fields),
              )
              if (visibleFields.length === 0) return null
              const singleStructured =
                visibleFields.length === 1 &&
                (visibleFields[0]!.type === 'group' ||
                  visibleFields[0]!.type === 'map' ||
                  visibleFields[0]!.type === 'list')
              return (
                <SettingsSection key={sec.title} title={sec.title} description={sec.help}>
                  {visibleFields.map((f) => (
                    <FormFieldRenderer
                      key={f.key}
                      field={f}
                      path={keyPath(f)}
                      rootValues={activeValues}
                      setRootValues={setActiveValues}
                      contextOptions={activeForm.context.options}
                      errors={fieldErrors}
                      showAdvanced={false}
                      readonly={Boolean(activeForm.broken)}
                      hideHeader={singleStructured}
                    />
                  ))}
                </SettingsSection>
              )
            })}
        </div>
      )}

      {/* WidenAck Modal */}
      <ModalSheet
        open={pendingAck !== null}
        title="需要二次确认"
        subtitle="主节点安全闸门要求你确认以下身份或权限边界改动"
        width="500px"
        onClose={() => setPendingAck(null)}
      >
        <div className="flex flex-col gap-4">
          <ul className="list-disc pl-5 text-xs font-mono text-[var(--ink-primary)] space-y-1">
            {(pendingAck?.keys ?? []).map((k) => <li key={k}>{k}</li>)}
          </ul>
          <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
            <button type="button" onClick={() => setPendingAck(null)} className="ut-btn-ghost px-3 py-1.5 text-xs">
              取消
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => { if (pendingAck) void doSave(pendingAck.kind, pendingAck.values, pendingAck.keys) }}
              className="ut-btn-primary px-4 py-1.5 text-xs font-medium"
            >
              {saving ? '保存中…' : '确认并保存'}
            </button>
          </div>
        </div>
      </ModalSheet>
    </div>
  )
}
