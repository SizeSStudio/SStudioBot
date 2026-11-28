// 它自己 › 配置 (P5 #41): the files I can edit (form or raw), and the ways to models, secrets and the change log.
// self.yaml is edited from 读 › 命盘.
import { ConfigListRes } from '../../../../protocol/api/itself.ts'
import { GetLine, Go, Muted, Page, Section } from '../../src/ui/page.tsx'
import { when } from '../../src/w5/dates.ts'
import { useGet } from '../../src/w5/useGet.ts'

export default function Config() {
  const g = useGet('/api/v1/config', ConfigListRes)
  return (
    <Page title="配置" back={{ href: '/self', label: '它自己' }} testID="config">
      <Go href="/self/models" label="模型" hint="各档模型、端点、预算" testID="go-models" />
      <Go href="/self/secrets" label="密钥" hint="只写不读" testID="go-secrets" />
      <Go href="/self/config-changes" label="改动记录" testID="go-config-changes" />
      <Section title="文件">
        <Muted>改了会放宽限制的，保存时会单独问我。</Muted>
        <GetLine g={g} has={!!g.data?.files.length} empty="没有可改的文件" />
        {g.data?.files.map((f) => (
          <Go key={f.file} testID="config-file"
            href={f.owner ? '/du/chart' : { pathname: '/self/config/[file]', params: { file: f.file } }}
            label={f.title} hint={[f.file, f.form ? '表单' : '原文', f.exists ? null : '还没有', f.mtime ? when(f.mtime) : null].filter(Boolean).join(' · ')} />
        ))}
      </Section>
    </Page>
  )
}
