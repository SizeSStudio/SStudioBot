// 读 › 我的页 (P5 #53): the files under self/ — profile notes, practice.md, charts and body summaries. Mine only.
import { SelfPagesRes } from '../../../../protocol/api/ledgers.ts'
import { GetLine, Go, Muted, Page } from '../../src/ui/page.tsx'
import { when } from '../../src/w5/dates.ts'
import { bytes } from '../../src/w5/labels.ts'
import { useGet } from '../../src/w5/useGet.ts'

export default function SelfPages() {
  const g = useGet('/api/v1/self/pages', SelfPagesRes)
  const pages = g.data?.pages ?? []
  return (
    <Page title="我的页" back={{ href: '/du', label: '读' }} testID="self-pages">
      <Muted>只给我看。能改的页在这里改；习气、节律在「它看我」里改，命盘在「命盘」里。</Muted>
      <GetLine g={g} has={pages.length > 0} empty="self/ 里还没有页" />
      {pages.map((p) => (
        <Go key={p.path} href={{ pathname: '/du/page', params: { path: p.path } }} testID="self-page-row"
          label={p.title ?? p.path} hint={[p.editable ? '可改' : null, bytes(p.bytes), p.mtime ? when(p.mtime) : null].filter(Boolean).join(' · ')} />
      ))}
    </Page>
  )
}
