// 读 › 我的页 › 一页 (P5 #53).
import { useLocalSearchParams } from 'expo-router'
import { SelfPagesRes } from '../../../../protocol/api/ledgers.ts'
import { Page } from '../../src/ui/page.tsx'
import { useGet } from '../../src/w5/useGet.ts'
import { PageEditor } from '../../src/w5ui/PageEditor.tsx'

export default function SelfPageScreen() {
  const { path } = useLocalSearchParams<{ path: string }>()
  const list = useGet('/api/v1/self/pages', SelfPagesRes)
  const info = list.data?.pages.find((p) => p.path === path)
  return (
    <Page title={info?.title ?? path ?? '页'} back={path?.startsWith('self/charts/') ? { href: '/du/chart', label: '命盘' } : { href: '/du/pages', label: '我的页' }} testID="self-page">
      {path ? <PageEditor key={path} path={path} editable={!!info?.editable} /> : null}
    </Page>
  )
}
