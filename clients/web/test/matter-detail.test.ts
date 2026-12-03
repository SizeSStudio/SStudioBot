// Unit & static guardrail tests for Issue #124 (US-21 single-matter wide canvas & sidebar grouping).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { Approval, Matter, Thread } from '../../../protocol/api/entities.ts'
import {
  buildMatterLookups,
  buildSidebarThreadGroups,
  formatDualReflectionNote,
  matterDomainToNoteDomain,
  matterStatusMeta,
  selectMatterPendingApprovals,
  selectMatterThreads,
  shouldShowWorkbenchInspector,
  SIDEBAR_GROUP_BY_MATTER_KEY,
} from '../src/lib/matter-detail.ts'

const webSrc = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src')

function makeThread(over: Partial<Thread> = {}): Thread {
  return {
    id: 'th-1',
    lane: 'console:t:th-1',
    kind: 'general',
    domain: 'work',
    title: '示例对话',
    matter_id: null,
    task_id: null,
    status: 'open',
    pinned: false,
    created_at: 1_700_000_000_000,
    last_item_at: 1_700_000_010_000,
    mainline_id: null,
    ...over,
  }
}

function makeMatter(over: Partial<Matter> = {}): Matter {
  return {
    id: '7',
    title: 'UnTread 桌面端迭代',
    domain: 'work',
    lane: null,
    status: 'active',
    close_condition: '单事宽画布与侧栏分组稳定可用且保持克制',
    keys: [],
    parent_id: null,
    merged_into: null,
    paused_at: null,
    last_activity_at: 1_700_000_050_000,
    opened_at: 1_700_000_000_000,
    closed_at: null,
    reviewed_at: null,
    ...over,
  }
}

function makeApproval(over: Partial<Approval> = {}): Approval {
  return {
    id: 'ap-1',
    kind: 'send',
    status: 'pending',
    origin_lane: 'console:t:th-1',
    run_id: null,
    task_id: null,
    requester: 'main',
    channel: 'feishu',
    target: null,
    as_identity: 'user',
    title: '发给示例群的进度说明',
    draft: '示例草稿',
    draft_version: 1,
    request: null,
    request_blob: null,
    options: null,
    answer: null,
    context: null,
    context_blob: null,
    refs: null,
    checks: null,
    expires_at: null,
    decided_by: null,
    decided_at: null,
    decide_note: null,
    final_text: null,
    result: null,
    matter_id: 7,
    delivery: null,
    ts: 1_700_000_020_000,
    ...over,
  }
}

test('sidebar grouping matches e8d2014 persistence key, groups by mainline/matter, and omits empty matters', () => {
  assert.equal(SIDEBAR_GROUP_BY_MATTER_KEY, 'ut.sidebarGroupByMatter')

  const matters = [
    makeMatter({ id: '7', title: 'UnTread 桌面端迭代', domain: 'work' }),
    makeMatter({ id: '9', title: '周末整理家庭账目', domain: 'personal' }),
    makeMatter({ id: '12', title: '尚无对话的事项', domain: 'work' }),
  ]
  const { titleMap, domainMap } = buildMatterLookups(matters)

  const openThreads = [
    { data: makeThread({ id: 'th-main', lane: 'console:main', title: '主对话', last_item_at: 100 }) },
    { data: makeThread({ id: 'th-pin', pinned: true, matter_id: 7, title: '置顶对话', last_item_at: 200 }) },
    { data: makeThread({ id: 'th-m7-a', matter_id: 7, title: '宽画布布局讨论', last_item_at: 500 }) },
    { data: makeThread({ id: 'th-m7-sub', matter_id: 71, mainline_id: 7, title: '子事项跟进', last_item_at: 650 }) },
    { data: makeThread({ id: 'th-m9', matter_id: 9, domain: 'personal', title: '记账结构', last_item_at: 400 }) },
    { data: makeThread({ id: 'th-unbound', title: '随手聊聊', last_item_at: 300 }) },
  ]

  const grouped = buildSidebarThreadGroups(openThreads, titleMap, domainMap)
  assert.deepEqual(grouped.pinned.map((r) => r.data.id), ['th-main', 'th-pin'])
  assert.deepEqual(grouped.ungrouped.map((r) => r.data.id), ['th-unbound'])

  // Sorted newest first; matter #12 without threads must not appear as an empty group
  assert.equal(grouped.groups.length, 2)
  assert.equal(grouped.groups[0]!.key, 'matter:7')
  assert.equal(grouped.groups[0]!.matterId, 7)
  assert.equal(grouped.groups[0]!.label, 'UnTread 桌面端迭代')
  assert.equal(grouped.groups[0]!.domain, 'work')
  assert.deepEqual(grouped.groups[0]!.items.map((r) => r.data.id), ['th-m7-a', 'th-m7-sub'])

  assert.equal(grouped.groups[1]!.key, 'matter:9')
  assert.equal(grouped.groups[1]!.label, '周末整理家庭账目')
  assert.equal(grouped.groups[1]!.domain, 'personal')

  // Fallback label if a matter has not hydrated yet
  const fallback = buildSidebarThreadGroups(
    [{ data: makeThread({ id: 'th-m99', matter_id: 99, last_item_at: 100 }) }],
    new Map(),
  )
  assert.equal(fallback.groups[0]!.label, '事项 #99')
})

test('shouldShowWorkbenchInspector prevents duplicate MatterTimeline while wide canvas is active', () => {
  // Normal wide-canvas entry: hidden even if persisted inspectorOpen is true
  assert.equal(
    shouldShowWorkbenchInspector({
      activeTab: 'work',
      activeMatterId: '7',
      selection: null,
      inspectorOpen: true,
    }),
    false,
  )

  // Selecting a matter while wide canvas is active must NEVER open a second MatterTimeline drawer
  assert.equal(
    shouldShowWorkbenchInspector({
      activeTab: 'work',
      activeMatterId: '7',
      selection: { kind: 'matter', id: '7' },
      inspectorOpen: true,
      inspectorManualInMatter: true,
    }),
    false,
  )

  // Clicking a child task/approval/event inside the wide canvas opens the right inspector
  for (const kind of ['task', 'approval', 'event', 'trace'] as const) {
    assert.equal(
      shouldShowWorkbenchInspector({
        activeTab: 'work',
        activeMatterId: '7',
        selection: { kind, id: 'x1' },
        inspectorOpen: true,
      }),
      true,
      `selection kind ${kind} should open right inspector`,
    )
  }

  // Explicit manual toggle (⌘\) allows peeking focus overview while in wide canvas
  assert.equal(
    shouldShowWorkbenchInspector({
      activeTab: 'work',
      activeMatterId: '7',
      selection: null,
      inspectorOpen: true,
      inspectorManualInMatter: true,
    }),
    true,
  )

  // Outside wide canvas, inspector respects inspectorOpen; settings only opens for trace
  assert.equal(
    shouldShowWorkbenchInspector({
      activeTab: 'work',
      activeMatterId: null,
      selection: null,
      inspectorOpen: true,
    }),
    true,
  )
  assert.equal(
    shouldShowWorkbenchInspector({
      activeTab: 'settings',
      activeMatterId: null,
      selection: null,
      inspectorOpen: true,
    }),
    false,
  )
  assert.equal(
    shouldShowWorkbenchInspector({
      activeTab: 'settings',
      activeMatterId: null,
      selection: { kind: 'trace', id: 'tr-1' },
      inspectorOpen: true,
    }),
    true,
  )
})

test('matter approvals, related threads, and PD-03 dual-dimension reflection helpers behave cleanly', () => {
  const approvals = [
    makeApproval({ id: 'ap-old', matter_id: 7, status: 'pending', ts: 100 }),
    makeApproval({ id: 'ap-child', matter_id: 71, status: 'pending', ts: 300 }),
    makeApproval({ id: 'ap-done', matter_id: 7, status: 'approved', ts: 400 }),
    makeApproval({ id: 'ap-other', matter_id: 9, status: 'pending', ts: 500 }),
  ]
  const pending = selectMatterPendingApprovals(approvals, 7, [71])
  assert.deepEqual(pending.map((a) => a.id), ['ap-child', 'ap-old'])

  const threads = [
    makeThread({ id: 'th-1', matter_id: 7, last_item_at: 200 }),
    makeThread({ id: 'th-2', matter_id: 71, mainline_id: 7, last_item_at: 500 }),
    makeThread({ id: 'th-arch', matter_id: 7, status: 'archived', last_item_at: 900 }),
    makeThread({ id: 'th-api', matter_id: null, last_item_at: 350 }),
    makeThread({ id: 'th-other', matter_id: 9, last_item_at: 600 }),
  ]
  const related = selectMatterThreads(threads, 7, [71], ['th-api'])
  assert.deepEqual(related.map((t) => t.id), ['th-2', 'th-api', 'th-1'])

  assert.equal(formatDualReflectionNote('  接口卡在权限校验  ', '  有点急着一次做完  '), '事上：接口卡在权限校验\n心上：有点急着一次做完')
  assert.equal(formatDualReflectionNote('先拆清最小验证', ''), '事上：先拆清最小验证')
  assert.equal(formatDualReflectionNote('', '想讨好所有人反而犹豫'), '心上：想讨好所有人反而犹豫')
  assert.equal(formatDualReflectionNote('   ', '  '), '')

  assert.equal(matterDomainToNoteDomain('work'), 'work')
  assert.equal(matterDomainToNoteDomain('personal'), 'mind')
  assert.equal(matterDomainToNoteDomain(null), 'mind')
  assert.equal(matterStatusMeta('paused').label, '先放一放')
})

test('static guardrails: all #124 data-testids, PD-03 Vision calibration, 4-tab nav, and zero unsafe HTML/banned terms', () => {
  const files = [
    ['matter-detail.ts', path.join(webSrc, 'lib/matter-detail.ts')],
    ['CompactDispatchBar.tsx', path.join(webSrc, 'components/CompactDispatchBar.tsx')],
    ['MatterDetailView.tsx', path.join(webSrc, 'components/MatterDetailView.tsx')],
    ['MatterTimeline.tsx', path.join(webSrc, 'components/MatterTimeline.tsx')],
    ['WorkbenchShell.tsx', path.join(webSrc, 'shell/WorkbenchShell.tsx')],
    ['InspectorPane.tsx', path.join(webSrc, 'shell/InspectorPane.tsx')],
    ['App.tsx', path.join(webSrc, 'App.tsx')],
    ['WorkView.tsx', path.join(webSrc, 'views/WorkView.tsx')],
  ] as const

  const sources = new Map<string, string>(files.map(([name, file]) => [name, readFileSync(file, 'utf8')]))

  // 1. Strict 4-tab foreground nav invariant in WorkbenchShell.tsx
  const shellSrc = sources.get('WorkbenchShell.tsx')!
  const navBlock = shellSrc.match(/const NAV_ITEMS[^=]*=\s*\[([\s\S]*?)\]/)?.[1] ?? ''
  const navIds = [...navBlock.matchAll(/id:\s*'([^']+)'/g)].map((m) => m[1])
  assert.deepEqual(navIds, ['chat', 'work', 'reflect', 'self'], 'NAV_ITEMS must stay strictly 4 tabs')
  assert.ok(shellSrc.includes("'/api/v1/matters'"), 'WorkbenchShell must hydrate matters on pairing')
  assert.ok(shellSrc.includes("status: 'all'"), 'WorkbenchShell must fetch all matters so titles never degrade')

  for (const tid of [
    'data-testid="toggle-group-by-matter"',
    'data-testid={`matter-group-collapse-${g.matterId}`}',
    'data-testid={`matter-group-open-${g.matterId}`}',
    'data-testid={`matter-group-new-thread-${g.matterId}`}',
  ]) {
    assert.ok(shellSrc.includes(tid), `WorkbenchShell must include ${tid}`)
  }

  // 2. MatterDetailView Carbon §5.2 contract + @container + Pin 2 PD-03 Vision calibration
  const detailSrc = sources.get('MatterDetailView.tsx')!
  assert.ok(detailSrc.includes('@container'), 'MatterDetailView must declare Tailwind v4 @container')
  assert.ok(
    detailSrc.includes('@[860px]:grid-cols-[minmax(0,1fr)_300px]'),
    'MatterDetailView must use @[860px]:grid-cols-[minmax(0,1fr)_300px] responsive two-column grid',
  )
  for (const tid of [
    'data-testid="matter-detail-view"',
    'data-testid="matter-detail-back"',
    'data-testid="matter-detail-main"',
    'data-testid="matter-detail-rail"',
    'data-testid="matter-continue-chat"',
    'data-testid="matter-new-chat"',
    'data-testid="matter-dispatch-toggle"',
    'data-testid="matter-status-card"',
    'data-testid="matter-status-active"',
    'data-testid="matter-status-paused"',
    'data-testid="matter-status-done"',
    'data-testid="matter-pending-approvals"',
    'data-testid="matter-rail-kb"',
    'data-testid="matter-dual-reflection"',
    'data-testid="matter-reflect-work-input"',
    'data-testid="matter-reflect-mind-input"',
    'data-testid="matter-reflect-submit"',
  ]) {
    assert.ok(detailSrc.includes(tid), `MatterDetailView must include ${tid}`)
  }
  assert.ok(detailSrc.includes('发心'), 'MatterDetailView must highlight 发心/方向/完成标准 (PD-03)')
  assert.ok(detailSrc.includes('事 + 心双维度复盘'), 'MatterDetailView must include 事 + 心双维度复盘 (PD-03)')
  assert.ok(detailSrc.includes('w5.addNote('), 'MatterDetailView reflection must persist via w5.addNote')
  assert.equal(/progress-bar|完成率|优先级/.test(detailSrc), false, 'MatterDetailView must avoid Jira/Linear KPI clutter')

  // 3. CompactDispatchBar Carbon §5.2 contract
  const dispatchSrc = sources.get('CompactDispatchBar.tsx')!
  for (const tid of [
    'data-testid="compact-dispatch-bar"',
    'data-testid="compact-dispatch-goal"',
    'data-testid="compact-dispatch-repo"',
    'data-testid="compact-dispatch-node"',
    'data-testid="compact-dispatch-agent"',
    'data-testid="compact-dispatch-submit"',
  ]) {
    assert.ok(dispatchSrc.includes(tid), `CompactDispatchBar must include ${tid}`)
  }
  assert.ok(dispatchSrc.includes('export function useDispatchOptions('), 'CompactDispatchBar must export useDispatchOptions')

  // 4. MatterTimeline & InspectorPane contracts
  const timelineSrc = sources.get('MatterTimeline.tsx')!
  assert.ok(timelineSrc.includes('export function KbBindingBar('), 'MatterTimeline must export KbBindingBar')
  assert.ok(timelineSrc.includes('showKbBar'), 'MatterTimeline must support showKbBar prop')
  assert.ok(timelineSrc.includes('refreshTick'), 'MatterTimeline must support refreshTick prop')

  const inspectorSrc = sources.get('InspectorPane.tsx')!
  assert.ok(inspectorSrc.includes('function EventInspector('), 'InspectorPane must implement EventInspector')
  assert.ok(inspectorSrc.includes("selection.kind === 'event'"), 'InspectorPane must render EventInspector for event selection')
  assert.ok(inspectorSrc.includes('activeMatterId != null'), 'InspectorPane must guard against duplicate MatterTimeline')

  // 5. Security & tone red lines across new/modified #124 files
  const newOrFocusedFiles = [
    'matter-detail.ts',
    'CompactDispatchBar.tsx',
    'MatterDetailView.tsx',
    'MatterTimeline.tsx',
    'WorkbenchShell.tsx',
    'InspectorPane.tsx',
    'App.tsx',
  ] as const
  for (const name of newOrFocusedFiles) {
    const src = sources.get(name)!
    assert.equal(src.includes('\u4e3b\u4eba'), false, `${name} must not contain banned honorific`)
    assert.equal(/dangerouslySetInnerHTML|\.innerHTML\b/.test(src), false, `${name} must not inject raw HTML`)
    assert.equal(/<iframe[\s>]/i.test(src), false, `${name} must not embed iframes`)
    assert.equal(/<a[\s>]/.test(src), false, `${name} must not render raw <a> links`)
  }
})
