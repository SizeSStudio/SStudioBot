#!/usr/bin/env node
// Embeds docs/benchmark/data.json into docs/benchmark/workbench.html so the workbench opens cleanly over file://.
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = path.dirname(fileURLToPath(import.meta.url))
const dataPath = path.join(dir, 'data.json')
const htmlPath = path.join(dir, 'workbench.html')

const data = JSON.parse(readFileSync(dataPath, 'utf8'))
const html = readFileSync(htmlPath, 'utf8')
const START = '/* __BENCHMARK_DATA_START__ */'
const END = '/* __BENCHMARK_DATA_END__ */'

const i = html.indexOf(START)
const j = html.indexOf(END)
if (i < 0 || j < 0 || j <= i) {
  console.error('sync.mjs: data markers missing in workbench.html')
  process.exit(1)
}

const serialized = JSON.stringify(data, null, 2).replace(/<\/script/gi, '<\\/script')
const next = `${html.slice(0, i + START.length)}\nconst DEFAULT_DATA = ${serialized};\n${html.slice(j)}`
writeFileSync(htmlPath, next, 'utf8')
console.log(`sync.mjs: embedded ${data.competitors.length} products, ${data.dimensions.length} dimensions, ${data.triageItems.length} triage items into workbench.html`)
