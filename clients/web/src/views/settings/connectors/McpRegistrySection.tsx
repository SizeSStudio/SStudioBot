import { useMemo } from 'react'
import type { FormPayload } from '../../../../../../protocol/api/config-form.ts'
import { SettingsRow, SettingsSection, StatusPill } from '../../../components/ui.tsx'
import { Icon } from '../../../lib/icons.tsx'
import { MCP_GROUP_LABELS, summarizeMcpRegistry } from './helpers.ts'

export function McpRegistrySection({
  mcpForm,
  onJumpConfig,
}: {
  mcpForm: FormPayload | null
  onJumpConfig: (file: string) => void
}) {
  const summary = useMemo(() => summarizeMcpRegistry(mcpForm?.values), [mcpForm?.values])

  return (
    <div data-testid="connectors-mcp-section">
      <SettingsSection
        title="统一 MCP 工具清单（mcp.yaml）"
        description="单一真相源维护外部生产力 MCP（日历、邮件、文档、代码库等），切换主对话或派活引擎时自动按协议下发；仅用户亲手轮次生效，他人会话与断网镜头始终隔离。"
        actions={
          <button
            type="button"
            onClick={() => onJumpConfig('mcp.yaml')}
            className="ut-btn-ghost px-2.5 py-1 text-xs"
          >
            打开 mcp.yaml
          </button>
        }
      >
        <div data-testid="connectors-mcp-card">
          <SettingsRow
            icon="sliders"
            title="跨引擎外部 MCP 清单"
            badge={
              <div className="flex items-center gap-1.5 flex-wrap">
                <StatusPill tone={summary.enabledCount > 0 ? 'accent' : 'neutral'} dot={summary.enabledCount > 0}>
                  {summary.totalCount > 0
                    ? `已启用 ${summary.enabledCount} / ${summary.totalCount} 项`
                    : '未添加外部 MCP'}
                </StatusPill>
                <StatusPill tone={summary.injectUntread ? 'ok' : 'neutral'}>
                  UnTread 桥接：{summary.injectUntread ? '开启' : '关闭'}
                </StatusPill>
                <StatusPill tone="neutral">
                  同名冲突：{summary.conflictPolicy === 'native' ? '保留本机原装' : '以清单为准'}
                </StatusPill>
                {summary.overSoftLimit ? (
                  <StatusPill tone="warn" dot>
                    预计 {summary.estimatedTools} 工具（超 {summary.softToolLimit} 提醒线）
                  </StatusPill>
                ) : null}
              </div>
            }
            description={
              mcpForm?.broken
                ? `mcp.yaml 解析失败（请点击右侧按钮在原始 YAML 中修复）：${mcpForm.broken}`
                : summary.totalCount > 0
                  ? `预计单轮暴露约 ${summary.estimatedTools} 个工具（提醒线 ${summary.softToolLimit}）${summary.writeCapableCount > 0 ? ` · 含 ${summary.writeCapableCount} 项可写服务` : ''}；机密凭证仅通过 secrets.env 或节点 host_env_refs 按名引用。`
                  : '在 mcp.yaml 维护一次外部 MCP，agy / claude / codex / pi 自动同步下发；机密凭证只填密钥名，严禁明文写入配置。'
            }
            control={
              <button
                type="button"
                data-testid="connectors-mcp-jump-btn"
                onClick={() => onJumpConfig('mcp.yaml')}
                className="ut-btn-sec px-3 py-1.5 text-xs font-medium inline-flex items-center gap-1"
              >
                <Icon name="sliders" size={12} />
                <span>管理 MCP 清单</span>
              </button>
            }
          >
            {summary.servers.length > 0 ? (
              <div
                data-testid="connectors-mcp-server-list"
                className="flex flex-wrap items-center gap-1.5"
              >
                {summary.servers.map((srv) => (
                  <span
                    key={srv.id}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[var(--r-micro)] border text-[11px] ${
                      srv.enabled
                        ? 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--ink-primary)]'
                        : 'bg-[var(--bg-subtle)]/55 border-[var(--border-subtle)] text-[var(--ink-tertiary)]'
                    }`}
                  >
                    <span className="font-mono font-medium">{srv.id}</span>
                    <span className="text-[10.5px] text-[var(--ink-tertiary)]">
                      {MCP_GROUP_LABELS[srv.group] ?? srv.group} · {srv.transport}
                    </span>
                    {!srv.enabled ? (
                      <span className="text-[10px] text-[var(--ink-tertiary)]">已停用</span>
                    ) : srv.writeCapable ? (
                      <span className="text-[10px] text-[var(--status-warn)]">可写</span>
                    ) : null}
                  </span>
                ))}
              </div>
            ) : null}
          </SettingsRow>
        </div>
      </SettingsSection>
    </div>
  )
}
