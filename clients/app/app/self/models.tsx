// 它自己 › 配置 › 模型 (P5 #39): tiers, endpoints (address masked, key by name only), budgets; switch one tier's model
// (a hash-locked models.yaml write). The rest of models.yaml is edited in its form.
import { useState } from 'react'
import { View } from 'react-native'
import { ModelsRes } from '../../../../protocol/api/itself.ts'
import { w5 } from '../../src/conn/client.ts'
import { Btn, Row } from '../../src/ui/kit.tsx'
import { Field, GetLine, Go, Muted, Page, Section, TargetRefusal, Txt, useTarget } from '../../src/ui/page.tsx'
import { describe } from '../../src/w5/describe.ts'
import { money } from '../../src/w5/labels.ts'
import { useGet } from '../../src/w5/useGet.ts'

const MODEL = /^[\w./:@-]{2,120}$/

export default function Models() {
  const g = useGet('/api/v1/models', ModelsRes)
  const d = g.data
  return (
    <Page title="模型" back={{ href: '/self/config', label: '配置' }} testID="models" right={<Go href={{ pathname: '/self/config/[file]', params: { file: 'models.yaml' } }} label="改 models.yaml" />}>
      <GetLine g={g} has={!!d} />
      {d ? (
        <>
          <Section title="各档">
            {d.tiers.map((t) => <TierRow key={t.name} t={t} hash={d.hash} onDone={g.reload} />)}
          </Section>
          <Section title="端点">
            {d.endpoints.map((e) => (
              <View key={e.name} className="gap-0.5">
                <Txt>{e.name}</Txt>
                <Muted>{[e.base_url, e.auth, e.key_ref ? `密钥 ${e.key_ref}${e.key_set ? '' : '（没设）'}` : null].filter(Boolean).join(' · ')}</Muted>
                {e.key_ref && !e.key_set ? <Go href="/self/secrets" label="去设密钥" /> : null}
              </View>
            ))}
          </Section>
          {d.budgets ? <Section title="预算">{describe(d.budgets, 12).map((l, i) => <Muted key={i}>{l}</Muted>)}</Section> : null}
        </>
      ) : null}
    </Page>
  )
}

function TierRow({ t, hash, onDone }: { t: { name: string; endpoint: string | null; model: string | null; today: number }; hash: string; onDone: () => void }) {
  const target = `tier:${t.name}`
  const { busy } = useTarget(target)
  const [model, setModel] = useState<string | null>(null)
  return (
    <View testID="tier-row" className="gap-1 border-b border-border pb-2">
      <Row>
        <Txt bold>{t.name}</Txt>
        <View className="flex-1" />
        <Muted>今天 {money(t.today)}</Muted>
      </Row>
      <Muted>{t.endpoint ?? '—'} · {t.model ?? '—'}</Muted>
      {model === null ? <Btn small variant="ghost" label="换模型" onPress={() => setModel(t.model ?? '')} /> : (
        <>
          <Field value={model} onChange={setModel} placeholder="模型名" max={120} mono />
          <Row>
            <Btn small variant="primary" label="换" busy={busy} disabled={!MODEL.test(model.trim()) || model.trim() === t.model} onPress={() => void w5.setTierModel(t.name, model.trim(), hash).then((r) => { if (r.ok) { setModel(null); onDone() } else if (r.status === 409) onDone() })} />
            <Btn small variant="ghost" label="算了" onPress={() => setModel(null)} />
          </Row>
        </>
      )}
      <TargetRefusal target={target} />
    </View>
  )
}
