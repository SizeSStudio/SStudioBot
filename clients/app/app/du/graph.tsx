// 读 › 因缘图 (P5 #24): the graph around one node, laid out by rings (src/w5/graph.ts, plain Views, no canvas or
// WebView); tap a node to centre on it; the shortest chain between two nodes; rebuild now. No self/, body or readings
// in it (the hub leaves them out). Labels are untrusted text.
import { useMemo, useState } from 'react'
import { useLocalSearchParams } from 'expo-router'
import { Pressable, Text, View, useWindowDimensions } from 'react-native'
import { GraphPathRes, GraphRebuildRes, GraphRes } from '../../../../protocol/api/ledgers.ts'
import { w5 } from '../../src/conn/client.ts'
import { Btn, Row } from '../../src/ui/kit.tsx'
import { Chips, GetLine, Muted, Page, Section, TargetRefusal, Txt, useTarget } from '../../src/ui/page.tsx'
import { when } from '../../src/w5/dates.ts'
import { layout, segment } from '../../src/w5/graph.ts'
import { refRoute } from '../../src/w5/refs.ts'
import { Go } from '../../src/ui/page.tsx'
import { useGet } from '../../src/w5/useGet.ts'

const LIMITS = [{ v: '30', label: '30' }, { v: '80', label: '80' }, { v: '200', label: '200' }] as const

export default function Graph() {
  const params = useLocalSearchParams<{ focus?: string }>()
  const [focus, setFocus] = useState<string | null>(params.focus ?? null)
  const [limit, setLimit] = useState<'30' | '80' | '200'>('80')
  const [matters, setMatters] = useState(true)
  const [pathEnds, setPathEnds] = useState<string[]>([])
  const g = useGet('/api/v1/graph', GraphRes, { focus: focus ?? undefined, limit, matters: matters ? '1' : '0' })
  const path = useGet(pathEnds.length === 2 ? '/api/v1/graph/path' : null, GraphPathRes, { a: pathEnds[0], b: pathEnds[1] })
  const { width } = useWindowDimensions()
  const size = Math.max(260, Math.min(width - 48, 640))
  const onPath = useMemo(() => new Set(path.data?.nodes.map((n) => n.id) ?? []), [path.data])
  const drawn = useMemo(() => layout(g.data?.nodes ?? [], g.data?.edges ?? [], focus, size), [g.data, focus, size])
  const { busy } = useTarget('graph')
  const picked = drawn.placed.find((p) => p.node.id === focus)?.node
  const pick = (id: string) => {
    if (pathEnds.length === 1 && pathEnds[0] !== id) setPathEnds([pathEnds[0]!, id])
    else setFocus(id)
  }
  const route = picked ? refRoute(picked.id) : null
  return (
    <Page title="因缘图" back={{ href: '/du/persons', label: '人' }} testID="graph">
      <Row wrap>
        <Chips options={LIMITS} value={limit} onChange={setLimit} />
        <Btn small variant={matters ? 'primary' : 'outline'} label="带上事" onPress={() => setMatters((m) => !m)} />
        <View className="flex-1" />
        <Btn small label="现在重建" busy={busy} onPress={() => void w5.rebuildGraph().then((r) => { if (r.ok && GraphRebuildRes.safeParse(r.body).success) g.reload() })} />
      </Row>
      <TargetRefusal target="graph" />
      <GetLine g={g} has={drawn.placed.length > 0} empty="图还是空的" />
      {g.data?.built_at ? <Muted>建于 {when(g.data.built_at)} · {g.data.nodes.length} 个点 · {g.data.edges.length} 条线</Muted> : null}
      {drawn.placed.length ? (
        <View testID="graph-canvas" style={{ width: size, height: size }} className="self-center rounded-lg border border-border overflow-hidden">
          {drawn.edges.map(({ a, b, e }, i) => {
            const s = segment(a.x, a.y, b.x, b.y)
            const hot = onPath.has(a.node.id) && onPath.has(b.node.id)
            return <View key={i} pointerEvents="none" style={{ position: 'absolute', left: s.left, top: s.top, width: s.width, height: hot ? 2 : 1, transform: [{ rotate: `${s.deg}deg` }], opacity: e.conf === 'INFERRED' ? 0.35 : 0.7 }} className={hot ? 'bg-primary' : 'bg-muted-foreground'} />
          })}
          {drawn.placed.map((p) => (
            <Pressable key={p.node.id} onPress={() => pick(p.node.id)} accessibilityRole="button" testID="graph-node"
              style={{ position: 'absolute', left: p.x - 40, top: p.y - 10, width: 80 }} className="items-center">
              <View className={`w-3 h-3 rounded-full ${p.node.id === focus ? 'bg-primary' : onPath.has(p.node.id) ? 'bg-primary' : p.node.kind === 'matter' ? 'bg-muted-foreground' : 'bg-foreground'}`} />
              <Text numberOfLines={1} className="text-foreground text-[10px]">{p.node.label ?? p.node.id}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {picked ? (
        <Section title={picked.label ?? picked.id}>
          <Muted>{picked.kind}{picked.ts ? ` · ${when(picked.ts)}` : ''}</Muted>
          <Row wrap>
            {route ? <Go href={route} label="打开" /> : null}
            <Btn small label={pathEnds.length === 1 && pathEnds[0] === picked.id ? '再点另一个点…' : '从这里找一条路'} onPress={() => setPathEnds([picked.id])} />
            {pathEnds.length ? <Btn small variant="ghost" label="不找了" onPress={() => setPathEnds([])} /> : null}
          </Row>
        </Section>
      ) : <Muted>点一个点，以它为中心。</Muted>}
      {pathEnds.length === 2 ? (
        <Section title="中间隔着">
          <GetLine g={path} has={!!path.data} />
          {path.data && !path.data.nodes.length ? <Muted>连不上</Muted> : null}
          {path.data?.nodes.map((n, i) => <Txt key={n.id}>{i ? '→ ' : ''}{n.label ?? n.id}</Txt>)}
        </Section>
      ) : null}
    </Page>
  )
}
