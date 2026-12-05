// The test bench the Maestro flows (E7-*) talk to: the real relay + hub of scripts/clients-e2e-hub.ts (a child process,
// since clients/ may not import hub/), fictional data on a throwaway home, plus a small HTTP control port on loopback so
// a flow's runScript can say "the hub replies", "an outgoing card arrives", "the hub goes offline".
//
//   node clients/app/e2e/hub.ts [--ctl 7851]
//
// Prints one JSON line when ready: { ready, relay_port, ctl_port, link }. `adb reverse` maps the emulator's
// 127.0.0.1:<relay_port> to ours, so the pairing link's ws://127.0.0.1 relay URL (06: ws:// only on loopback) works
// unchanged on the device. Nothing listens beyond 127.0.0.1.
import { spawn, execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i > 0 ? String(process.argv[i + 1]) : d }
const CTL_PORT = Number(arg('--ctl', process.env.UT_E2E_CTL_PORT ?? '7851'))
const ADB = process.env.ADB ?? (process.env.ANDROID_HOME ? path.join(process.env.ANDROID_HOME, 'platform-tools/adb') : 'adb')
const MAIN = 'console:main'

const hub = spawn(process.execPath, [path.join(repo, 'scripts/clients-e2e-hub.ts')], { stdio: ['pipe', 'pipe', 'inherit'] })
hub.on('exit', (code) => { console.error(`bench: hub exited (${code})`); process.exit(code ?? 1) })
let ready: (port: number) => void
const relayPort = new Promise<number>((r) => { ready = r })
const waiters = new Map<number, (v: Record<string, unknown>) => void>()
createInterface({ input: hub.stdout }).on('line', (line) => {
  let v: Record<string, unknown>
  try { v = JSON.parse(line) } catch { return }
  if (v.ready) ready(Number(v.port))
  else if (typeof v.id === 'number') { waiters.get(v.id)?.(v); waiters.delete(v.id) }
})
let n = 0
function ctl(cmd: string, args: Record<string, unknown> = {}, ms = 15_000): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const id = ++n
    const t = setTimeout(() => { waiters.delete(id); reject(new Error(`hub didn't answer ${cmd} in ${ms} ms`)) }, ms)
    waiters.set(id, (v) => { clearTimeout(t); v.error ? reject(new Error(String(v.error))) : resolve(v) })
    hub.stdin.write(JSON.stringify({ id, cmd, ...args }) + '\n')
  })
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** A main-conversation reply streamed in a few deltas, then the final message (what a run would do). */
async function reply(text: string) {
  const { run } = await ctl('run', { lane: MAIN })
  const parts = text.match(/.{1,4}/gsu) ?? [text]
  let sofar = ''
  for (const p of parts) { sofar += p; await ctl('delta', { run, lane: MAIN, text: p }); await sleep(60) }
  await ctl('message', { run, lane: MAIN, text: sofar })
  await ctl('end_run', { run })
  return { run }
}

/** The pairing link for the Android app: the hub hands out untread://pair#…; both schemes carry the same code. */
async function invite() {
  const r = await ctl('invite')
  const link = String(r.link)
  return { link, code: link.slice(link.indexOf('#') + 1) }
}

const port = await relayPort
try { execFileSync(ADB, ['reverse', `tcp:${port}`, `tcp:${port}`], { stdio: 'ignore' }) }
catch { console.error(`bench: adb reverse tcp:${port} failed; is an emulator up?`) }

type Body = Record<string, unknown>
const routes: Record<string, (b: Body) => Promise<unknown>> = {
  '/invite': () => invite(),
  '/reply': (b) => reply(String(b.text ?? '收到。')),
  // messages the hub says while nobody is looking (E7-5): fire and return; they land `delay_ms` apart
  '/later': async (b) => {
    const texts = (b.texts as string[] | undefined) ?? []
    const gap = Number(b.delay_ms ?? 3000)
    void (async () => { for (const t of texts) { await sleep(gap); await reply(t).catch((e) => console.error('bench:', e)) } })()
    return { scheduled: texts.length }
  },
  // the card the flows look for: a fictional group, as me (the harness's own defaults are other fictional names)
  '/send-card': (b) => ctl('send_card', {
    chat_name: '虚构项目群', sender_name: '小样', trigger_text: '周四上午方便碰一下吗？', title: '发到群「虚构项目群」',
    draft: String(b.draft ?? '周四上午十点可以，到时见。'),
  }),
  '/offline': (b) => ctl('offline', { on: b.on !== false }),
  '/state': () => ctl('state'),
  '/ctl': (b) => ctl(String(b.cmd), b),
}

const server = createServer((req, res) => {
  let raw = ''
  req.on('data', (d) => { raw += d })
  req.on('end', () => {
    const f = routes[(req.url ?? '').split('?')[0]!]
    if (!f || req.method !== 'POST') { res.writeHead(404).end('{}'); return }
    let body: Body = {}
    try { body = raw ? JSON.parse(raw) : {} } catch { res.writeHead(400).end('{"error":"json"}'); return }
    f(body).then((out) => { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(out)) },
      (e: Error) => { res.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ error: e.message })) })
  })
})
server.listen(CTL_PORT, '127.0.0.1', async () => {
  const { link } = await invite()
  process.stdout.write(JSON.stringify({ ready: true, relay_port: port, ctl_port: CTL_PORT, link }) + '\n')
})
const quit = () => { server.close(); hub.stdin.end(); setTimeout(() => process.exit(0), 1500).unref() }
process.on('SIGINT', quit)
process.on('SIGTERM', quit)
