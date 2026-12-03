// Unit & static render-safety tests for #117 glue-layer action traces UI.
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { ActionTraceSummary } from '../../../protocol/api/traces.ts'
import {
  categoryLabel,
  formatDurationMs,
  isIssueStatus,
  parseActionHint,
  partitionTraces,
  stageLabel,
  statusMeta,
  TRACE_CATEGORIES,
  TRACE_STATUS_FILTERS,
} from '../src/lib/traces.ts'

const webSrc = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src')
const FORBIDDEN_TERM = '\u4e3b\u4eba'

function mkSummary(over: Partial<ActionTraceSummary> = {}): ActionTraceSummary {
  return {
    trace_id: 'lens:1',
    category: 'lens',
    actor: 'lens',
    stage: 'ready_check',
    status: 'blocked',
    summary: '缺少可用断网执行器',
    input_summary: '排入解读',
    reason: '本机节点离线',
    blocker_reason: '本机节点离线',
    action_hint: 'settings:models',
    step_count: 2,
    duration_ms: 120,
    refs: ['reading:1'],
    started_at: 1000,
    updated_at: 1120,
    ...over,
  }
}

test('parseActionHint maps valid settings routes and rejects invalid or external hints', () => {
  assert.deepEqual(parseActionHint('settings:models'), { label: '设置 › 模型与路由', pane: 'models' })
  assert.deepEqual(parseActionHint('settings:connectors'), { label: '设置 › 外部连接', pane: 'connectors' })
  assert.deepEqual(parseActionHint('settings:config:channels.yaml'), {
    label: '配置 channels.yaml',
    pane: 'config',
    configFile: 'channels.yaml',
  })
  assert.equal(parseActionHint('settings:unknown_pane'), null)
  assert.equal(parseActionHint('https://example.invalid'), null)
  assert.equal(parseActionHint(null), null)
})

test('formatDurationMs, labels, statusMeta, and partitionTraces classify traces cleanly', () => {
  assert.equal(formatDurationMs(null), null)
  assert.equal(formatDurationMs(42), '42ms')
  assert.equal(formatDurationMs(1500), '1.5s')
  assert.equal(formatDurationMs(15_000), '15s')
  assert.equal(formatDurationMs(125_000), '2m5s')

  assert.equal(TRACE_CATEGORIES.length, 7)
  assert.equal(TRACE_STATUS_FILTERS.length, 4)
  assert.equal(categoryLabel('triage'), '分拣')
  assert.equal(categoryLabel('guard'), '守卫')
  assert.equal(stageLabel('quiet_defer'), '静默顺延')
  assert.equal(stageLabel('ready_check'), '就绪检查')
  assert.equal(statusMeta('blocked').tone, 'warn')
  assert.equal(statusMeta('failed').tone, 'danger')
  assert.equal(statusMeta('done').tone, 'ok')
  assert.equal(isIssueStatus('blocked'), true)
  assert.equal(isIssueStatus('failed'), true)
  assert.equal(isIssueStatus('done'), false)

  const parts = partitionTraces([
    mkSummary({ trace_id: 'a', status: 'blocked' }),
    mkSummary({ trace_id: 'b', status: 'failed' }),
    mkSummary({ trace_id: 'c', status: 'running' }),
    mkSummary({ trace_id: 'd', status: 'queued' }),
    mkSummary({ trace_id: 'e', status: 'done' }),
  ])
  assert.deepEqual(parts.issues.map((x) => x.trace_id), ['a', 'b'])
  assert.deepEqual(parts.active.map((x) => x.trace_id), ['c', 'd'])
  assert.deepEqual(parts.done.map((x) => x.trace_id), ['e'])
})

function readTree(entry: string, subdir?: string): string {
  const parts = [readFileSync(entry, 'utf8')]
  if (subdir && existsSync(subdir)) {
    for (const f of readdirSync(subdir).sort()) {
      if (f.endsWith('.ts') || f.endsWith('.tsx')) parts.push(readFileSync(path.join(subdir, f), 'utf8'))
    }
  }
  return parts.join('\n')
}

test('ActionTracePanel, InspectorPane, WorkView, and StatusPane wire required testids safely without raw HTML or remote URLs', () => {
  const panelSrc = readFileSync(path.join(webSrc, 'components/ActionTracePanel.tsx'), 'utf8')
  const inspectorSrc = readTree(path.join(webSrc, 'shell/InspectorPane.tsx'), path.join(webSrc, 'shell/inspector'))
  const workSrc = readTree(path.join(webSrc, 'views/WorkView.tsx'), path.join(webSrc, 'views/work'))
  const statusSrc = readFileSync(path.join(webSrc, 'views/settings/system/StatusPane.tsx'), 'utf8')
  const shellSrc = readTree(path.join(webSrc, 'shell/WorkbenchShell.tsx'), path.join(webSrc, 'shell/workbench'))
  const libSrc = readFileSync(path.join(webSrc, 'lib/traces.ts'), 'utf8')

  // Required data-testid hooks for visual verification
  assert.ok(panelSrc.includes('data-testid="trace-panel"'))
  assert.ok(panelSrc.includes('data-testid="trace-filter-category"'))
  assert.ok(panelSrc.includes('data-testid="trace-filter-status"'))
  assert.ok(panelSrc.includes('data-testid={`trace-row-${trace.trace_id}`}'))
  assert.ok(panelSrc.includes('data-testid="trace-inspector"'))
  assert.ok(panelSrc.includes('data-testid="trace-blocker-banner"'))
  assert.ok(workSrc.includes('data-testid="work-trace-pill"'))

  // Raw path segment (roleCheck rejects % in URL paths with 403)
  assert.ok(panelSrc.includes('/api/v1/traces/${id}'))
  assert.equal(/encodeURIComponent\(\s*(?:id|traceId)/.test(panelSrc), false, 'traceId path must not be percent-encoded')

  // Wiring checks
  assert.ok(inspectorSrc.includes('TraceInspector'))
  assert.ok(statusSrc.includes('ActionTracePanel'))
  assert.ok(workSrc.includes('ActionTracePanel'))
  assert.ok(shellSrc.includes("selection?.kind === 'trace'"))

  // Render safety & PD-02 tone checks
  for (const [name, src] of [
    ['ActionTracePanel.tsx', panelSrc],
    ['InspectorPane.tsx', inspectorSrc],
    ['WorkView.tsx', workSrc],
    ['StatusPane.tsx', statusSrc],
    ['traces.ts', libSrc],
  ] as const) {
    assert.equal(/dangerouslySetInnerHTML|\.innerHTML\b/.test(src), false, `${name} must not inject raw HTML`)
    assert.equal(/<a[\s>]/.test(src), false, `${name} must not render raw <a>`)
    assert.equal(/<img[\s>]/.test(src), false, `${name} must not render raw <img>`)
    assert.equal(/https?:\/\//.test(src), false, `${name} must not embed remote URLs`)
    assert.equal(src.includes(FORBIDDEN_TERM), false, `${name} must follow PD-02 tone`)
  }
})
