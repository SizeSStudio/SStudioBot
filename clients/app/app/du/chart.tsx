// 读 › 命盘 (P5 #30, §读5.1): birth info and lens switches (self.yaml) as a form — same save path as the config
// editor, so a change that widens asks for the explicit tick (src/w5ui/FormEditor.tsx); the frozen fact charts, one per
// lens and profile version; which lenses there are. Mine only: never in notifications (src/w5/privacy.ts). Chart
// summaries are agent text: markdown whitelist only.
import { ChartsRes, LensesRes, ProfileRes, SelfPagesRes } from '../../../../protocol/api/ledgers.ts'
import { w5 } from '../../src/conn/client.ts'
import { chartPages } from '../../src/w5/charts.ts'
import { GetLine, Go, Md, Muted, Page, Section, Txt } from '../../src/ui/page.tsx'
import { when } from '../../src/w5/dates.ts'
import { useGet } from '../../src/w5/useGet.ts'
import { FormEditor } from '../../src/w5ui/FormEditor.tsx'

export default function Chart() {
  const profile = useGet('/api/v1/self/profile', ProfileRes)
  const charts = useGet('/api/v1/self/charts', ChartsRes)
  const lenses = useGet('/api/v1/lenses', LensesRes)
  const pages = useGet('/api/v1/self/pages', SelfPagesRes)
  return (
    <Page title="命盘" back={{ href: '/du', label: '读' }} testID="chart">
      <Muted>出生信息只在主上的 self.yaml 里，只给我看。</Muted>
      <Section title="出生信息和视角开关">
        <GetLine g={profile} has={!!profile.data} />
        {profile.data ? (
          <FormEditor form={profile.data} io={{
            target: 'profile',
            save: (values, hash, ack) => w5.saveProfile(values, hash, ack),
            rollback: (sha, ack) => w5.rollbackProfile(sha, ack),
            reload: profile.reload,
          }} />
        ) : null}
      </Section>
      <Section title="视角">
        <GetLine g={lenses} has={!!lenses.data?.lenses.length} empty="没有视角" />
        {lenses.data?.lenses.map((l) => (
          <Muted key={l.id}>{l.on ? '● ' : '○ '}{l.name}{l.needs_birth ? ' · 要出生信息' : ''}{l.unavailable ? ` · 用不了：${l.unavailable}` : ''}</Muted>
        ))}
      </Section>
      <Section title="事实盘（定下来的）">
        <GetLine g={charts} has={!!charts.data?.charts.length} empty="还没有排过盘" />
        <GetLine g={pages} has={!!pages.data} />
        {charts.data?.charts.map((c) => (
          <Section key={`${c.lens}:${c.profile_version}:${c.path}`} title={c.lens_name ?? c.lens}>
            <Muted>{[c.profile_version ? `版本 ${c.profile_version}` : null, c.at ? when(c.at) : null].filter(Boolean).join(' · ')}</Muted>
            {c.summary ? <Md text={c.summary} /> : null}
            {chartPages(pages.data?.pages ?? [], c.path).map((p) => (
              <Go key={p.path} href={{ pathname: '/du/page', params: { path: p.path } }} label={p.path.slice(c.path.length + 1)} />
            ))}
          </Section>
        ))}
      </Section>
      {charts.data && !charts.data.charts.length && profile.data?.exists === false ? <Txt>先填出生信息，才排得了盘。</Txt> : null}
    </Page>
  )
}
