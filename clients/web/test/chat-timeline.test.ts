// Unit, real-Virtualizer virtualization, and static contract tests for Issue #205:
// - use-stick-to-bottom@1.1.6 & @tanstack/react-virtual@3.14.32 exact pinning
// - 500+ segment long conversation renders only visible window + overscan
// - dynamic resize (WorkLog / TaskStepsCard / CodeBlock expand & collapse) never overlaps
// - older-page prepend preserves reading anchor without jump (including boundary tool merge)
// - hand-rolled `< 90` sticky detection removed; zero raw HTML & PD-02 banned-term hygiene
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { Virtualizer } from '@tanstack/virtual-core'
import type { Approval, Input, Item, Task } from '../../../protocol/api/entities.ts'
import type { TimelineRow } from '../../shared/src/store/store.ts'
import {
  SHORT_TIMELINE_THRESHOLD,
  TIMELINE_INITIAL_RECT,
  TIMELINE_OVERSCAN,
  computePrependScrollTop,
  effectiveTimelineOverscan,
  estimateSegmentHeight,
  findPrependAnchor,
  segmentKey,
  shouldAdjustScrollForSizeChange,
  timelineBottomLayout,
} from '../src/lib/chat-timeline.ts'
import { buildTimelineSegments, type ChatTimelineSegment } from '../src/lib/task-steps.ts'

const here = path.dirname(fileURLToPath(import.meta.url))
const webRoot = path.resolve(here, '..')
const readWeb = (rel: string) => readFileSync(path.join(webRoot, rel), 'utf8')
const BANNED_TERM = '\u4e3b\u4eba'

function mkInputRow(idx: number, ts: number, text: string): TimelineRow {
  const inp: Input = {
    id: `in-${idx}`,
    lane: 'console:main',
    kind: 'user',
    source: 'client',
    status: 'done',
    run_id: null,
    device_id: 'dev-test',
    text,
    sender_name: null,
    owner: true,
    ts,
  }
  return { entity: 'input', id: inp.id, ts, rec: { seq: idx + 1, data: inp } }
}

function mkItemRow(idx: number, ts: number, over: Partial<Item> = {}): TimelineRow {
  const it: Item = {
    id: `it-${idx}`,
    lane: 'console:main',
    run_id: `run-${Math.floor(idx / 4)}`,
    kind: 'assistant',
    status: 'done',
    ts,
    ended: ts + 500,
    name: null,
    call_id: null,
    body: { text: `这是第 ${idx} 段回复内容，包含一些结构化说明与步骤记录。` },
    blob: null,
    truncated: false,
    live_key: null,
    ...over,
  }
  return { entity: 'item', id: it.id, ts, rec: { seq: idx + 1, data: it } }
}

function mkTaskRow(idx: number, ts: number): TimelineRow {
  const task: Task = {
    id: `tk-${idx}`,
    origin_lane: 'console:main',
    goal: `后台任务 #${idx}`,
    status: 'done',
    repo: 'demo/repo',
    node: 'local',
    agent: 'codex',
    attempt: 1,
    turn: 1,
    quota_until: null,
    result: 'ok',
    diff_blob: null,
    error: null,
    matter_id: null,
    started: ts,
    ended: ts + 1000,
    ts,
  }
  return { entity: 'task', id: task.id, ts, rec: { seq: idx + 1, data: task } }
}

function mkApprovalRow(idx: number, ts: number): TimelineRow {
  const approval: Approval = {
    id: `ap-${idx}`,
    origin_lane: 'console:main',
    run_id: `run-${idx}`,
    kind: 'send',
    status: 'pending',
    summary: `待确认外发消息 #${idx}`,
    target: 'demo-chat',
    body: { text: '测试内容' },
    draft_version: 1,
    decided_by: null,
    decided_at: null,
    ts,
  }
  return { entity: 'approval', id: approval.id, ts, rec: { seq: idx + 1, data: approval } }
}

function buildSyntheticConversation(turns: number, baseIdx = 0): ChatTimelineSegment[] {
  const rows: TimelineRow[] = []
  let seq = baseIdx
  for (let t = 0; t < turns; t++) {
    const ts0 = 1_700_000_000_000 + (baseIdx + t) * 10_000
    rows.push(mkInputRow(seq++, ts0, `请帮我整理第 ${baseIdx + t} 轮的进展与下一步计划`))
    if (t % 5 === 0) {
      rows.push(
        mkItemRow(seq++, ts0 + 100, {
          run_id: `run-${baseIdx + t}`,
          kind: 'plan',
          name: 'plan',
          body: {
            steps: [
              { title: '阅读上下文', status: 'done' },
              { title: '汇总要点', status: 'done' },
            ],
          },
        }),
      )
      rows.push(
        mkItemRow(seq++, ts0 + 200, {
          run_id: `run-${baseIdx + t}`,
          kind: 'tool',
          name: 'kb_search',
          body: { args: { query: `主题 ${t}` }, result: 'matched' },
        }),
      )
    }
    if (t % 7 === 0) {
      rows.push(mkTaskRow(seq++, ts0 + 300))
    }
    if (t % 11 === 0) {
      rows.push(mkApprovalRow(seq++, ts0 + 350))
    }
    rows.push(
      mkItemRow(seq++, ts0 + 400, {
        run_id: `run-${baseIdx + t}`,
        kind: 'assistant',
        body: {
          text:
            t % 3 === 0
              ? `第 ${baseIdx + t} 轮详细回复：\n1. 先梳理关键事项\n2. 核对时间节点\n3. 给出可执行建议`
              : `第 ${baseIdx + t} 轮简短确认回复。`,
        },
      }),
    )
  }
  return buildTimelineSegments(rows)
}

/** Create a headless @tanstack/virtual-core Virtualizer wired to a synthetic scrollable viewport. */
function createHeadlessVirtualizer(segments: readonly ChatTimelineSegment[], viewportHeight = 720, initialScrollTop = 0) {
  let scrollTop = initialScrollTop
  let onOffsetChange: ((offset: number, isScrolling: boolean) => void) | null = null
  const fakeEl = {
    clientWidth: 780,
    clientHeight: viewportHeight,
    get scrollTop() {
      return scrollTop
    },
    set scrollTop(v: number) {
      scrollTop = Math.max(0, v)
    },
    scrollHeight: 100_000,
    scrollTo: ({ top }: { top?: number }) => {
      if (typeof top === 'number') scrollTop = Math.max(0, top)
    },
  } as unknown as Element

  let currentSegments = segments
  const virtualizer = new Virtualizer<Element, Element>({
    count: currentSegments.length,
    getScrollElement: () => fakeEl,
    estimateSize: (index) => {
      const seg = currentSegments[index]
      return seg ? estimateSegmentHeight(seg) : 88
    },
    getItemKey: (index) => {
      const seg = currentSegments[index]
      return seg ? segmentKey(seg) : index
    },
    overscan: effectiveTimelineOverscan(currentSegments.length),
    initialRect: { width: 780, height: viewportHeight },
    initialOffset: initialScrollTop,
    observeElementRect: (_inst, cb) => {
      cb({ width: 780, height: viewportHeight })
      return () => {}
    },
    observeElementOffset: (_inst, cb) => {
      onOffsetChange = cb
      cb(scrollTop, false)
      return () => {
        onOffsetChange = null
      }
    },
    scrollToFn: (offset) => {
      scrollTop = Math.max(0, offset)
    },
  })

  const unmount = virtualizer._didMount()
  virtualizer._willUpdate()

  const scrollTo = (nextTop: number) => {
    scrollTop = Math.max(0, nextTop)
    onOffsetChange?.(scrollTop, false)
  }

  const updateSegments = (next: readonly ChatTimelineSegment[]) => {
    currentSegments = next
    virtualizer.setOptions({
      ...virtualizer.options,
      count: next.length,
      overscan: effectiveTimelineOverscan(next.length),
      estimateSize: (index) => {
        const seg = currentSegments[index]
        return seg ? estimateSegmentHeight(seg) : 88
      },
      getItemKey: (index) => {
        const seg = currentSegments[index]
        return seg ? segmentKey(seg) : index
      },
    })
    virtualizer._willUpdate()
  }

  return {
    virtualizer,
    getScrollTop: () => scrollTop,
    scrollTo,
    updateSegments,
    unmount,
  }
}

describe('Issue #205 / PD-06 dependency pinning & guardrail contracts', () => {
  const pkg = JSON.parse(readWeb('package.json')) as {
    dependencies: Record<string, string>
    devDependencies: Record<string, string>
  }

  it('pins use-stick-to-bottom and @tanstack/react-virtual to exact versions without ^ or ~', () => {
    assert.equal(pkg.dependencies['use-stick-to-bottom'], '1.1.6')
    assert.equal(pkg.dependencies['@tanstack/react-virtual'], '3.14.32')
    for (const [name, ver] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })) {
      assert.equal(/^[~^]/.test(ver), false, `dependency ${name} must be exact-pinned, got ${ver}`)
    }
  })

  it('excludes forbidden heavy/unsafe libraries (PD-06)', () => {
    const allDeps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })
    for (const banned of [
      'assistant-ui',
      '@assistant-ui/react',
      'streamdown',
      'lexical',
      '@lexical/react',
      'xterm',
      '@xterm/xterm',
      'monaco-editor',
      '@monaco-editor/react',
    ]) {
      assert.equal(allDeps.includes(banned), false, `forbidden dependency must not be present: ${banned}`)
    }
  })
})

describe('Long conversation virtualization (500+ segments), dynamic resize & prepend anchoring (#205)', () => {
  it('renders only visible viewport + overscan for 600+ segments across top, middle, and bottom', () => {
    const segments = buildSyntheticConversation(240)
    assert.ok(segments.length >= 550, `expected 550+ segments, got ${segments.length}`)

    const { virtualizer, scrollTo, unmount } = createHeadlessVirtualizer(segments, 720, 0)
    try {
      const topItems = virtualizer.getVirtualItems()
      assert.ok(topItems.length > 0 && topItems.length <= 36, `top window rendered ${topItems.length} of ${segments.length}`)
      assert.equal(topItems[0]!.index, 0)

      const total = virtualizer.getTotalSize()
      assert.ok(total > 35_000, `expected tall virtual container, got ${total}px`)

      // Middle of the 550+ segment timeline
      scrollTo(Math.floor(total / 2))
      const midItems = virtualizer.getVirtualItems()
      assert.ok(midItems.length > 0 && midItems.length <= 40, `mid window rendered ${midItems.length} of ${segments.length}`)
      assert.ok(midItems[0]!.index > 100 && midItems[midItems.length - 1]!.index < segments.length - 100)

      // Bottom of the timeline
      scrollTo(Math.max(0, total - 720))
      const bottomItems = virtualizer.getVirtualItems()
      assert.ok(bottomItems.length > 0 && bottomItems.length <= 36, `bottom window rendered ${bottomItems.length} of ${segments.length}`)
      assert.equal(bottomItems[bottomItems.length - 1]!.index, segments.length - 1)
    } finally {
      unmount()
    }
  })

  it('keeps short conversations (<= 30 segments) completely rendered with clean contiguous layout', () => {
    const segments = buildSyntheticConversation(9)
    assert.ok(segments.length >= 18 && segments.length <= SHORT_TIMELINE_THRESHOLD, `got ${segments.length} short segments`)

    const { virtualizer, unmount } = createHeadlessVirtualizer(segments, 720, 0)
    try {
      const items = virtualizer.getVirtualItems()
      assert.equal(items.length, segments.length, 'short conversation keeps all segments mounted')
      for (let i = 1; i < items.length; i++) {
        assert.equal(items[i]!.start, items[i - 1]!.end, 'contiguous virtual items must never overlap or leave gaps')
      }
    } finally {
      unmount()
    }
  })

  it('re-measures expanded and collapsed WorkLog / TaskStepsCard items without overlap', () => {
    const segments = buildSyntheticConversation(30)
    const toolsIdx = segments.findIndex((s) => s.kind === 'tools')
    assert.ok(toolsIdx > 0, 'expected a tools segment')

    const { virtualizer, unmount } = createHeadlessVirtualizer(segments, 720, 0)
    try {
      const beforeItems = virtualizer.getVirtualItems()
      const beforeTools = beforeItems.find((i) => i.index === toolsIdx)!
      const beforeNext = beforeItems.find((i) => i.index === toolsIdx + 1)!
      assert.ok(beforeTools && beforeNext)
      const initialTotal = virtualizer.getTotalSize()

      // Expand WorkLog from 36px -> 360px
      virtualizer.resizeItem(toolsIdx, 360)
      const expandedItems = virtualizer.getVirtualItems()
      const expandedTools = expandedItems.find((i) => i.index === toolsIdx)!
      const expandedNext = expandedItems.find((i) => i.index === toolsIdx + 1)!
      assert.equal(expandedTools.size, 360)
      assert.equal(expandedNext.start, expandedTools.end, 'following segment must shift below expanded WorkLog without overlap')
      assert.equal(expandedNext.start - beforeNext.start, 360 - beforeTools.size)
      assert.equal(virtualizer.getTotalSize() - initialTotal, 360 - beforeTools.size)

      // Collapse WorkLog back to 36px
      virtualizer.resizeItem(toolsIdx, 36)
      const collapsedItems = virtualizer.getVirtualItems()
      const collapsedTools = collapsedItems.find((i) => i.index === toolsIdx)!
      const collapsedNext = collapsedItems.find((i) => i.index === toolsIdx + 1)!
      assert.equal(collapsedTools.size, 36)
      assert.equal(collapsedNext.start, collapsedTools.end)
      assert.equal(virtualizer.getTotalSize(), initialTotal)
    } finally {
      unmount()
    }
  })

  it('preserves reading anchor position when prepending an older page of messages', () => {
    const newerSegments = buildSyntheticConversation(40, 100)
    const olderSegments = buildSyntheticConversation(20, 0)
    const combinedSegments = [...olderSegments, ...newerSegments]

    const prevKeys = newerSegments.map(segmentKey)
    const nextKeys = combinedSegments.map(segmentKey)

    const { virtualizer, scrollTo, updateSegments, unmount } = createHeadlessVirtualizer(newerSegments, 720, 140)
    try {
      const beforeVisible = virtualizer.getVirtualItems().find((vi) => vi.end > 140)!
      assert.ok(beforeVisible)
      const anchorKey = String(beforeVisible.key)
      const prevAnchorStart = beforeVisible.start
      const prevRelativeOffset = prevAnchorStart - 140

      // Prepend older segments
      updateSegments(combinedSegments)

      const anchor = findPrependAnchor(prevKeys, nextKeys, anchorKey)
      assert.ok(anchor)
      assert.equal(anchor.anchorKey, anchorKey)
      assert.equal(anchor.prependedCount, olderSegments.length)

      // Trigger measurement build and compute compensated scrollTop
      virtualizer.getTotalSize()
      const nextMeasurement = virtualizer.measurementsCache[anchor.nextIndex]!
      assert.ok(nextMeasurement)

      const compensatedScrollTop = computePrependScrollTop({
        prevScrollTop: 140,
        prevAnchorStart,
        nextAnchorStart: nextMeasurement.start,
        fallbackInsertedHeight: 0,
      })
      scrollTo(compensatedScrollTop)

      // Verify anchor sits at the exact same pixel offset in the viewport
      assert.equal(nextMeasurement.start - compensatedScrollTop, prevRelativeOffset)
      const visibleAfter = virtualizer.getVirtualItems()
      assert.ok(visibleAfter.some((vi) => String(vi.key) === anchorKey))
    } finally {
      unmount()
    }
  })
})

describe('Prepend anchor detection, size-change scroll policy & layout helpers (#205)', () => {
  it('distinguishes prepend from append, thread switches, and handles boundary tool-group merges', () => {
    // Normal append at tail -> null
    assert.equal(findPrependAnchor(['a', 'b', 'c'], ['a', 'b', 'c', 'd']), null)

    // Unrelated thread switch -> null
    assert.equal(findPrependAnchor(['a', 'b'], ['x', 'y', 'z', 'w']), null)

    // Shrinking list -> null
    assert.equal(findPrependAnchor(['a', 'b', 'c'], ['b', 'c']), null)

    // Standard prepend with preferred visible anchor
    assert.deepEqual(
      findPrependAnchor(['m10', 'm11', 'm12'], ['m8', 'm9', 'm10', 'm11', 'm12'], 'm11'),
      { anchorKey: 'm11', prevIndex: 1, nextIndex: 3, prependedCount: 2 },
    )

    // Boundary merge: old leading key 'tools-10' merged into 'tools-8', next key 'it-11' anchors cleanly
    assert.deepEqual(
      findPrependAnchor(['tools-10', 'it-11', 'in-12'], ['in-7', 'tools-8', 'it-11', 'in-12'], 'tools-10'),
      { anchorKey: 'it-11', prevIndex: 1, nextIndex: 2, prependedCount: 1 },
    )

    // Fallback height when measurement snapshot is absent
    assert.equal(
      computePrependScrollTop({
        prevScrollTop: 40,
        prevAnchorStart: null,
        nextAnchorStart: null,
        fallbackInsertedHeight: 620,
      }),
      660,
    )
  })

  it('yields scroll writes to use-stick-to-bottom when stuck and compensates above-fold resizes when reading history', () => {
    // Stuck at bottom: never let virtualizer write competing scroll adjustments
    assert.equal(
      shouldAdjustScrollForSizeChange({
        isStickingToBottom: true,
        isFirstMeasure: true,
        itemStart: 100,
        itemEnd: 200,
        scrollOffset: 1000,
        scrollDirection: null,
      }),
      false,
    )

    // Detached: item in/below viewport does not shift scrollTop
    assert.equal(
      shouldAdjustScrollForSizeChange({
        isStickingToBottom: false,
        isFirstMeasure: true,
        itemStart: 1000,
        itemEnd: 1120,
        scrollOffset: 1000,
        scrollDirection: null,
      }),
      false,
    )

    // Detached: first measurement above viewport compensates estimate -> actual delta
    assert.equal(
      shouldAdjustScrollForSizeChange({
        isStickingToBottom: false,
        isFirstMeasure: true,
        itemStart: 400,
        itemEnd: 520,
        scrollOffset: 1000,
        scrollDirection: 'backward',
      }),
      true,
    )

    // Detached: re-measurement fully above viewport compensates when idle or scrolling forward, skips during backward scroll
    assert.equal(
      shouldAdjustScrollForSizeChange({
        isStickingToBottom: false,
        isFirstMeasure: false,
        itemStart: 400,
        itemEnd: 520,
        scrollOffset: 1000,
        scrollDirection: null,
      }),
      true,
    )
    assert.equal(
      shouldAdjustScrollForSizeChange({
        isStickingToBottom: false,
        isFirstMeasure: false,
        itemStart: 400,
        itemEnd: 520,
        scrollOffset: 1000,
        scrollDirection: 'backward',
      }),
      false,
    )

    // Detached: re-measurement spanning the top fold must not drag reading position down
    assert.equal(
      shouldAdjustScrollForSizeChange({
        isStickingToBottom: false,
        isFirstMeasure: false,
        itemStart: 920,
        itemEnd: 1140,
        scrollOffset: 1000,
        scrollDirection: null,
      }),
      false,
    )
  })

  it('computes queued-aware bottom padding and pill offset cleanly', () => {
    assert.deepEqual(timelineBottomLayout(0), { bottomPadCls: 'pb-40', scrollPillBottomCls: 'bottom-[136px]' })
    assert.deepEqual(timelineBottomLayout(1), { bottomPadCls: 'pb-56', scrollPillBottomCls: 'bottom-[208px]' })
    assert.deepEqual(timelineBottomLayout(2), { bottomPadCls: 'pb-72', scrollPillBottomCls: 'bottom-[242px]' })
    assert.deepEqual(timelineBottomLayout(3), { bottomPadCls: 'pb-80', scrollPillBottomCls: 'bottom-[278px]' })
    assert.deepEqual(timelineBottomLayout(5), { bottomPadCls: 'pb-80', scrollPillBottomCls: 'bottom-[278px]' })
    assert.equal(TIMELINE_OVERSCAN >= 4, true)
    assert.equal(effectiveTimelineOverscan(18), 18)
    assert.equal(effectiveTimelineOverscan(30), 30)
    assert.equal(effectiveTimelineOverscan(31), TIMELINE_OVERSCAN)
    assert.equal(effectiveTimelineOverscan(600), TIMELINE_OVERSCAN)
    assert.equal(TIMELINE_INITIAL_RECT.height > 0, true)
  })
})

describe('Static architecture contracts, testids, render safety & PD-02 hygiene (#205)', () => {
  const timelineSrc = readWeb('src/views/chat/ChatTimeline.tsx')
  const chatViewSrc = readWeb('src/views/ChatView.tsx')
  const helperSrc = readWeb('src/lib/chat-timeline.ts')

  it('removes hand-rolled < 90 sticky scroll and delegates to use-stick-to-bottom + @tanstack/react-virtual', () => {
    assert.equal(timelineSrc.includes('< 90'), false, 'hand-rolled < 90px bottom threshold must be removed')
    assert.equal(
      timelineSrc.includes('scrollHeight - el.scrollTop - el.clientHeight'),
      false,
      'hand-rolled scrollHeight bottom polling must be removed',
    )
    assert.ok(timelineSrc.includes("from 'use-stick-to-bottom'"))
    assert.ok(timelineSrc.includes('useStickToBottom('))
    assert.ok(timelineSrc.includes("from '@tanstack/react-virtual'"))
    assert.ok(timelineSrc.includes('useVirtualizer('))
    assert.ok(timelineSrc.includes('virtualizer.measureElement'))
    assert.ok(timelineSrc.includes('useAnimationFrameWithResizeObserver: true'))
    assert.ok(timelineSrc.includes('shouldAdjustScrollPositionOnItemSizeChange'))

    // ChatView no longer owns manual sticky state or scrollToBottom effect polling
    assert.equal(chatViewSrc.includes('const [sticky, setSticky]'), false)
    assert.equal(chatViewSrc.includes('const scrollToBottom ='), false)
    assert.equal(chatViewSrc.includes('onStickyChange='), false)
    assert.equal(chatViewSrc.includes('onScrollToBottom='), false)
    assert.ok(chatViewSrc.includes('scrollToBottomSeq={scrollToBottomSeq}'))
  })

  it('preserves all existing ChatTimeline data-testid attributes and adds virtualization/pill hooks', () => {
    for (const tid of [
      'empty-init-shortcut',
      'chat-plan-steps-${seg.item.run_id}',
      'chat-task-batch',
      'delivery-failed-notice',
      'run-error-notice',
      'retry-failed-run',
      'thread-task-steps',
      'run-thinking',
      'run-thinking-elapsed',
      'run-failed-banner',
      'retry-failed-banner',
      'chat-timeline-scroll',
      'chat-virtual-list',
      'scroll-to-bottom-pill',
      'load-older-messages',
    ]) {
      assert.ok(timelineSrc.includes(tid), `ChatTimeline.tsx must keep data-testid hook: ${tid}`)
    }
  })

  it('enforces zero raw HTML injection and zero PD-02 banned honorifics across all touched files', () => {
    for (const [name, src] of [
      ['ChatTimeline.tsx', timelineSrc],
      ['ChatView.tsx', chatViewSrc],
      ['chat-timeline.ts', helperSrc],
    ] as const) {
      assert.equal(src.includes(BANNED_TERM), false, `${name} must not contain banned honorific`)
      assert.equal(/dangerouslySetInnerHTML|\.innerHTML\b/.test(src), false, `${name} must not inject raw HTML`)
      assert.equal(/<iframe[\s>]/i.test(src), false, `${name} must not embed iframes`)
      assert.equal(/<a[\s>]/.test(src), false, `${name} must not render raw <a> links`)
      assert.equal(/<img\b[^>]*https?:\/\//i.test(src), false, `${name} must not load remote images`)
    }
  })
})
