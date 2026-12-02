// 「确定沟通口吻」 and the VOICE.md card (DESIGN §寸7, issue #92): the draft, the before/after samples, when it counts
// as set, and that the screens wire the confirm-before-write flow without raw HTML or remote assets.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  BASE_RULES,
  DEFAULT_MARK,
  VOICE_MAX,
  VOICE_PREFS,
  composeVoiceDraft,
  ownWordsLines,
  togglePref,
  voiceConfirmed,
  voiceSamples,
} from '../src/lib/voice.ts'

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(here, '../../..')
const web = path.resolve(here, '../src')
const read = (p: string) => readFileSync(p, 'utf8')

test('the default draft is the seed voice (说透) and no longer carries the default mark', () => {
  const seed = read(path.join(repo, 'hub/seed/agent-home/VOICE.md'))
  for (const r of BASE_RULES) assert.ok(seed.includes(`- ${r}`), `seed has: ${r}`)
  assert.ok(seed.includes(DEFAULT_MARK), 'the seed marks itself as not set yet')
  const d = composeVoiceDraft({ prefs: [], words: '', date: '2026-11-30' })
  for (const r of BASE_RULES) assert.ok(d.includes(`- ${r}`), r)
  assert.ok(!d.includes(DEFAULT_MARK))
  assert.match(d, /## 依据\n- 2026-11-30 桌面端「确定沟通口吻」，他点了确认。/)
  assert.match(d, /他选了默认的说透/)
})

test('picks and my own words go into the draft; the basis keeps dates, not the words; it fits VOICE_MAX', () => {
  const words = '- 我烦躁的时候别跟我讲道理（虚构）\n\n2. 先给结论\n' + '长'.repeat(400) + '\n' + Array.from({ length: 10 }, (_, i) => `第${i}条`).join('\n')
  assert.equal(ownWordsLines(words).length, 8)
  assert.equal(ownWordsLines(words)[0], '我烦躁的时候别跟我讲道理（虚构）')
  assert.equal(ownWordsLines(words)[2]!.length, 120)
  const d = composeVoiceDraft({ prefs: VOICE_PREFS.map((p) => p.id), words, date: '2026-11-30' })
  for (const p of VOICE_PREFS) assert.ok(d.includes(p.rule), p.id)
  assert.ok(d.includes('- 我烦躁的时候别跟我讲道理（虚构）'))
  const basis = d.split('## 依据')[1]!
  assert.ok(!basis.includes('讲道理'), 'the basis only notes the date of my words')
  assert.match(basis, /他的原话：2026-11-30（8 句/)
  assert.ok([...d].length <= VOICE_MAX, `${[...d].length}`)
  // the hub refuses past the same number
  assert.match(read(path.join(repo, 'hub/src/ledgers/self.ts')), new RegExp(`VOICE_MAX = ${String(VOICE_MAX).replace(/(\d)(\d{3})$/, '$1_$2')};`))
})

test('opposite picks drop each other', () => {
  assert.deepEqual(togglePref(['firmer', 'shorter'], 'gentler'), ['shorter', 'gentler'])
  assert.deepEqual(togglePref(['gentler'], 'firmer'), ['firmer'])
  assert.deepEqual(togglePref(['shorter'], 'shorter'), [])
})

test('two before/after samples that change with the picks', () => {
  const none = voiceSamples([])
  assert.equal(none.length, 2)
  for (const s of none) assert.equal(s.after, s.before, 'no picks: same as the default')
  const short = voiceSamples(['shorter'])
  for (let i = 0; i < 2; i++) assert.ok(short[i]!.after.length < short[i]!.before.length, short[i]!.after)
  assert.match(voiceSamples(['firmer'])[0]!.after, /^不接。/)
  assert.match(voiceSamples(['gentler'])[1]!.after, /^辛苦了/)
  assert.match(voiceSamples(['reasons'])[0]!.after, /依据/)
  assert.ok(!voiceSamples(['prose'])[0]!.after.includes('\n- '), 'sentences, not a list')
  assert.ok(none[0]!.before.includes('\n- '), 'the default lists its reasons')
})

test('when VOICE.md counts as set together', () => {
  const seed = read(path.join(repo, 'hub/seed/agent-home/VOICE.md'))
  assert.equal(voiceConfirmed(seed, null), false)
  assert.equal(voiceConfirmed(seed, 'console'), true, 'I saved or rolled back to it myself')
  assert.equal(voiceConfirmed(composeVoiceDraft({ prefs: [], words: '', date: '2026-11-30' }), null), true)
  assert.equal(voiceConfirmed('', 'console'), false)
  assert.equal(voiceConfirmed(undefined, undefined), false)
})

test('init step 5 and 自己 wire the confirm-before-write flow, with no raw HTML or remote assets', () => {
  const setup = read(path.join(web, 'views/settings/VoiceSetup.tsx'))
  const card = read(path.join(web, 'components/VoiceCard.tsx'))
  const profile = read(path.join(web, 'views/settings/ProfilePane.tsx'))
  const self = read(path.join(web, 'views/SelfView.tsx'))
  assert.ok(profile.includes('5. 确定沟通口吻') && profile.includes('<VoiceSetup'), 'step 5 in the init checklist')
  assert.ok(profile.includes("'已确认' : '待确认'"), 'step 5 says whether it is set')
  assert.ok(setup.includes('就按这个来') && setup.includes('voiceSamples(') && setup.includes('voice-receipt'), 'draft, samples, receipt')
  // VOICE.md is written only from the confirm handler
  const writesIn = (src: string) => src.split('putSelfPage(').length - 1
  assert.equal(writesIn(setup), 1)
  assert.match(setup, /const confirm = async[\s\S]*putSelfPage\(VOICE_PATH/)
  assert.ok(self.includes('<VoiceCard'), '自己 shows VOICE.md')
  assert.ok(card.includes('rollbackSelfPage(') && card.includes('voice-history'), 'history and rollback')
  assert.ok(setup.includes("'/api/v1/self/page/history'"))
  for (const [name, src] of [['VoiceSetup', setup], ['VoiceCard', card]] as const) {
    assert.equal(/dangerouslySetInnerHTML|\.innerHTML\b/.test(src), false, name)
    assert.equal(/<img[\s>]|<a[\s>]/.test(src), false, name)
    assert.equal(/https?:\/\//.test(src), false, name)
  }
})
