import { useEffect, useMemo, useState } from 'react'
import { Icon, type IconName } from '../lib/icons.tsx'
import { useViewing } from '../lib/runtime.tsx'
import type { InspectorSelection, OpenSettingsHandler, SettingsPane } from '../lib/workbench.ts'
import { ConnectorsPane } from './settings/ConnectorsPane.tsx'
import { JobsPane, MemoryPane } from './settings/JobsMemoryPane.tsx'
import { ModelsPane } from './settings/ModelsPane.tsx'
import { ProfilePane } from './settings/ProfilePane.tsx'
import {
  AppearancePane,
  ConfigPane,
  DevicesPane,
  SecretsPane,
  ShortcutsPane,
  StatusPane,
} from './settings/SystemPanes.tsx'

type PaneDef = {
  id: SettingsPane
  group: '客户端偏好' | '接入与能力' | '安全与主节点'
  label: string
  keywords: string
  icon: IconName
}

const PANES: PaneDef[] = [
  { id: 'profile', group: '客户端偏好', label: '个人资料与初始化', keywords: '初始化 init 个人资料 身份 名字 people.yaml self.yaml 出生 命盘 视角 profile', icon: 'self' },
  { id: 'appearance', group: '客户端偏好', label: '外观与排版', keywords: '主题 浅色 深色 素瓷 寒山 字号 密度 发送键 预览 更新', icon: 'sun' },
  { id: 'shortcuts', group: '客户端偏好', label: '快捷键', keywords: '键盘 快捷键 command shortcut', icon: 'keyboard' },
  { id: 'connectors', group: '接入与能力', label: '接入源与通道插件', keywords: '飞书 feishu 微信 wechat 插件 邮箱 mail git 群聊 信息源 sources groups', icon: 'plug' },
  { id: 'models', group: '接入与能力', label: '模型与供应商', keywords: '模型 model tier chat work light expert 预算 budget 供应商 endpoint', icon: 'cpu' },
  { id: 'jobs', group: '接入与能力', label: '定时任务与整理', keywords: '定时 jobs cron dream 做梦 夜间整理 早报', icon: 'clock' },
  { id: 'memory', group: '接入与能力', label: '记忆库与审计', keywords: '记忆 memory wiki search 搜索 git diff 回滚', icon: 'book' },
  { id: 'secrets', group: '安全与主节点', label: '密钥管理', keywords: '密钥 secret api key token 只写', icon: 'key' },
  { id: 'devices', group: '安全与主节点', label: '主节点与常驻迁移', keywords: '主节点 本机 开箱 迁移 常驻 vps ssh 隧道 设备 device node 节点 配对 pair 邀请', icon: 'shield' },
  { id: 'status', group: '安全与主节点', label: '运行状态与周体检', keywords: '状态 status overview 用量 usage 费用 健康 health', icon: 'server' },
  { id: 'config', group: '安全与主节点', label: '高级配置 (YAML)', keywords: '配置 config yaml models.yaml self.yaml sources.yaml jobs.yaml 命盘 视角', icon: 'sliders' },
]

const GROUPS: PaneDef['group'][] = ['客户端偏好', '接入与能力', '安全与主节点']

export function SettingsView({
  activePane,
  onSelectPane,
  selection = null,
  onSelect,
  initialConfigFile = null,
}: {
  activePane: SettingsPane
  onSelectPane: (p: SettingsPane) => void
  selection?: InspectorSelection
  onSelect?: (sel: InspectorSelection) => void
  initialConfigFile?: string | null
}) {
  useViewing(`settings:${activePane}`)
  const [search, setSearch] = useState('')
  const [highlightSecret, setHighlightSecret] = useState<string | null>(null)
  const [targetConfigFile, setTargetConfigFile] = useState<string | null>(initialConfigFile)

  useEffect(() => {
    if (initialConfigFile) setTargetConfigFile(initialConfigFile)
  }, [initialConfigFile])

  const openSettings: OpenSettingsHandler = (pane, opts) => {
    if (opts?.configFile) setTargetConfigFile(opts.configFile)
    onSelectPane(pane)
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return PANES
    return PANES.filter(
      (p) =>
        p.label.toLowerCase().includes(q) ||
        p.group.toLowerCase().includes(q) ||
        p.keywords.toLowerCase().includes(q),
    )
  }, [search])

  const jumpToSecret = (name: string) => {
    setHighlightSecret(name)
    onSelectPane('secrets')
  }

  const jumpToConfig = (file: string) => {
    setTargetConfigFile(file)
    onSelectPane('config')
  }

  return (
    <div className="h-full flex overflow-hidden bg-[var(--bg-canvas)]">
      {/* Grouped Left Settings Nav + Live Search (Cindy / Paseo pattern) */}
      <aside className="w-[238px] shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-rail)]/55 flex flex-col overflow-hidden select-none">
        <div className="p-3 pb-2 shrink-0">
          <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-[var(--r-inset)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] focus-within:border-[var(--accent)] transition-colors">
            <Icon name="search" size={13} className="text-[var(--ink-tertiary)]" />
            <input
              type="text"
              data-testid="settings-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索设置项（如 飞书、模型）…"
              className="flex-1 min-w-0 bg-transparent text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:outline-none"
            />
            {search ? (
              <button
                type="button"
                aria-label="清除搜索"
                onClick={() => setSearch('')}
                className="text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)]"
              >
                <Icon name="close" size={11} />
              </button>
            ) : null}
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-2.5 pb-4 flex flex-col gap-3" aria-label="设置导航">
          {filtered.length === 0 ? (
            <div className="px-2.5 py-4 text-xs text-[var(--ink-tertiary)] text-center">无匹配设置项</div>
          ) : (
            GROUPS.map((group) => {
              const items = filtered.filter((p) => p.group === group)
              if (items.length === 0) return null
              return (
                <div key={group} className="flex flex-col gap-0.5">
                  <div className="px-2.5 pt-1 pb-1 text-[10.5px] font-semibold text-[var(--ink-tertiary)] tracking-wide">
                    {group}
                  </div>
                  {items.map((p) => {
                    const active = activePane === p.id
                    return (
                      <button
                        key={p.id}
                        type="button"
                        data-testid={`settings-pane-${p.id}`}
                        onClick={() => onSelectPane(p.id)}
                        className={`w-full text-left px-2.5 py-1.5 rounded-[var(--r-inset)] transition-colors flex items-center gap-2.5 text-[13px] ${
                          active
                            ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)] font-medium shadow-[var(--shadow-sm)] border border-[var(--border-subtle)]'
                            : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)] border border-transparent'
                        }`}
                      >
                        <Icon
                          name={p.icon}
                          size={14}
                          className={active ? 'text-[var(--accent)]' : 'text-[var(--ink-tertiary)]'}
                        />
                        <span className="truncate">{p.label}</span>
                      </button>
                    )
                  })}
                </div>
              )
            })
          )}
        </nav>
      </aside>

      {/* Spacious Single-Focus Settings Stage (never squished by right Inspector!) */}
      <div className="flex-1 min-w-0 overflow-y-auto px-8 py-6">
        <div className="max-w-[820px] mx-auto pb-8">
          {activePane === 'profile' ? (
            <ProfilePane onSelectPane={onSelectPane} onJumpConfig={jumpToConfig} />
          ) : null}
          {activePane === 'appearance' ? <AppearancePane /> : null}
          {activePane === 'shortcuts' ? <ShortcutsPane /> : null}
          {activePane === 'connectors' ? (
            <ConnectorsPane onJumpSecret={jumpToSecret} onJumpConfig={jumpToConfig} />
          ) : null}
          {activePane === 'models' ? (
            <ModelsPane onJumpSecret={jumpToSecret} onJumpConfig={jumpToConfig} />
          ) : null}
          {activePane === 'jobs' ? <JobsPane onJumpConfig={jumpToConfig} /> : null}
          {activePane === 'memory' ? <MemoryPane /> : null}
          {activePane === 'secrets' ? <SecretsPane highlightSecret={highlightSecret} /> : null}
          {activePane === 'devices' ? <DevicesPane /> : null}
          {activePane === 'status' ? (
            <StatusPane selection={selection} onSelect={onSelect} onOpenSettings={openSettings} />
          ) : null}
          {activePane === 'config' ? <ConfigPane initialFile={targetConfigFile} /> : null}
        </div>
      </div>
    </div>
  )
}
