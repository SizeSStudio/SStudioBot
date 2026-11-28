// 读 (§触6.1, §读): the record of my life and what it sees in me — timeline, people and 因缘, body, its view of me,
// self/, charts. All of it is whole only here and in my DM (§读5.1).
import { Go, Muted, Page } from '../../src/ui/page.tsx'

export default function Du() {
  return (
    <Page title="读" testID="du">
      <Go href="/du/timeline" label="时间线" hint="按天、按类、记一句" testID="go-timeline" />
      <Go href="/du/persons" label="人" hint="和因缘" testID="go-persons" />
      <Go href="/du/body" label="身体" testID="go-body" />
      <Go href="/du/self-items" label="它对我的看法" hint="习气和节律，带依据" testID="go-self-items" />
      <Go href="/du/pages" label="self/" hint="它记下的关于我的页" testID="go-self-pages" />
      <Go href="/du/chart" label="命盘" hint="出生信息和盘面" testID="go-chart" />
      <Muted>这些只在客户端和我的私聊里整份给；群里和工作台最多提一两句。</Muted>
    </Page>
  )
}
