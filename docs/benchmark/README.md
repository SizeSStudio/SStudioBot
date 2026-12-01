# UnTread 竞品持续对比工作台 (`docs/benchmark/`)

持续以 1.0 行业标杆（本地工作台阵营 + 大厂云端 Personal Agent 阵营）对照 UnTread 实盘现状的活文档与交互工作台，**禁止拿半成品自嗨，所有评分必须对应实盘代码或一手来源**。

## 文件组成
- [`data.json`](./data.json)：唯一结构化数据源（竞品档案、12 维评分与实证依据、偷师/止血决策单、来源台账）。
- [`workbench.html`](./workbench.html)：零依赖单文件交互工作台（可直接双击或 `open docs/benchmark/workbench.html` 在浏览器打开，所有勾选、批注与自定义观察自动存于 `localStorage` 并支持一键导出 JSON/Markdown）。
- [`sync.mjs`](./sync.mjs)：把更新后的 `data.json` 同步嵌入 `workbench.html`，确保 `file://` 离线打开零 CORS 报错。

## 持续维护流程（每次竞品发版或 UnTread 大改后）
1. 编辑 `docs/benchmark/data.json`（或在浏览器工作台里直接增补记录后点「导出 JSON」覆盖 `data.json`）。
2. 运行 `node docs/benchmark/sync.mjs` 刷新内嵌快照。
3. 运行 `open docs/benchmark/workbench.html` 核验矩阵、雷达图与 5 秒主屏结论，再随 PR 一同提交。
