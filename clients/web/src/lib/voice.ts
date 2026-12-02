// The voice draft behind 「确定沟通口吻」 and the VOICE.md card in 自己 (DESIGN §寸7). Pure functions, so the draft and
// the before/after samples are tested without a browser. A draft is only shown; nothing reaches VOICE.md until I
// press 「就按这个来」 (or save an edit myself) — no silent rewrite.

/** hub/src/ledgers/self.ts VOICE_MAX: the hub refuses a longer file, since the prompt would cut it */
export const VOICE_MAX = 3000
export const VOICE_PATH = 'VOICE.md'
/** the line the seed's default carries until it is set together (hub/seed/agent-home/VOICE.md) */
export const DEFAULT_MARK = '还没和他一起定过'

/** the seed's default voice: 说透 by default, never the cautious kind (§寸7 默认) */
export const BASE_RULES = [
  '中文，简洁，像一个熟悉他的老朋友兼助理。先说结论，再说必要的理由。',
  '说就说透：给明确的判断和具体的建议，不绕，不拿"可能""也许"稀释。太保守等于没说。',
  '给几个选项时，先说差在哪，再说推荐哪个。',
  '不说教，不灌鸡汤，不用"作为 AI"一类的话。',
  '不确定就说不确定；没做到的事不说做到了。',
  '他状态不好时先陪着，不急着分析、复盘或给建议。',
]

export type VoicePrefId = 'shorter' | 'firmer' | 'gentler' | 'reasons' | 'casual' | 'prose'

export const VOICE_PREFS: { id: VoicePrefId; label: string; rule: string }[] = [
  { id: 'shorter', label: '再短一点', rule: '每条回复三五句以内；一句能说完的不写两句。' },
  { id: 'firmer', label: '别太软', rule: '少铺垫、少安慰，直接给判断；他问"要不要"就答要或不要。' },
  { id: 'gentler', label: '语气缓一点', rule: '语气放缓，先接住他的状态再给判断；判断照给，不打折。' },
  { id: 'reasons', label: '多给依据', rule: '判断后面跟一句依据：哪条事实、哪句他说过的话。' },
  { id: 'casual', label: '口语一点', rule: '像朋友聊天那样说，用口语，不用书面腔。' },
  { id: 'prose', label: '少用列表', rule: '少用列表和标题，用整句说。' },
]

/** pairs that pull opposite ways: picking one drops the other */
const OPPOSITE: Partial<Record<VoicePrefId, VoicePrefId>> = { firmer: 'gentler', gentler: 'firmer' }

export function togglePref(prefs: readonly VoicePrefId[], id: VoicePrefId): VoicePrefId[] {
  if (prefs.includes(id)) return prefs.filter((p) => p !== id)
  const other = OPPOSITE[id]
  return [...prefs.filter((p) => p !== other), id]
}

/** my own words, one rule per line: trimmed, list marks dropped, at most 8 lines of 120 characters */
export function ownWordsLines(words: string): string[] {
  return words
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.、)])\s*/, '').trim())
    .filter(Boolean)
    .slice(0, 8)
    .map((l) => (l.length > 120 ? l.slice(0, 120) : l))
}

/**
 * The draft for VOICE.md. Only how to talk; the basis keeps the date and what was picked, never chart text (§寸7).
 * My own words carry more weight than any lens (§寸1), so they come right after the base rules.
 */
export function composeVoiceDraft(o: { prefs: readonly VoicePrefId[]; words: string; date: string }): string {
  const picked = VOICE_PREFS.filter((p) => o.prefs.includes(p.id))
  const own = ownWordsLines(o.words)
  const rules = [...BASE_RULES, ...picked.map((p) => p.rule), ...own]
  const basis = [
    `${o.date} 桌面端「确定沟通口吻」，他点了确认。`,
    picked.length ? `他选的：${picked.map((p) => p.label).join('、')}。` : '他选了默认的说透，没有另加调整。',
    ...(own.length ? [`他的原话：${o.date}（${own.length} 句，已写进上面的口吻）。`] : []),
  ]
  return [
    '# VOICE：怎么跟他说话（DESIGN §寸7）',
    '',
    '他亲自确认过的口吻。只写怎么说话；依据只记 readings id 和他原话的日期，不写盘面原文。改这份只在他点头时（他随口要改、月复盘），见 AGENTS.md「口吻」。',
    '',
    '## 口吻',
    ...rules.map((r) => `- ${r}`),
    '',
    '## 依据',
    ...basis.map((b) => `- ${b}`),
    '',
  ].join('\n')
}

/** set together = the default's mark is gone, or my latest version was written through the hub (console / chat) */
export function voiceConfirmed(text: string | null | undefined, latestVia: string | null | undefined): boolean {
  if (!text || !text.trim()) return false
  return !text.includes(DEFAULT_MARK) || Boolean(latestVia)
}

export type VoiceSample = { ask: string; before: string; after: string }

type Parts = { warm?: string; verdict: string; reasons: string[]; basis?: string; option?: string }

function render(p: Parts, prefs: readonly VoicePrefId[]): string {
  const has = (id: VoicePrefId) => prefs.includes(id)
  const reasons = has('shorter') ? p.reasons.slice(0, 1) : p.reasons
  const head = [has('gentler') && p.warm, p.verdict].filter(Boolean).join('')
  const tail = [...reasons, has('reasons') && p.basis, !has('shorter') && p.option].filter((x): x is string => Boolean(x))
  // the default reply lists its reasons; 「少用列表」 says them as sentences
  if (!has('prose') && tail.length > 1) return `${head}\n${tail.map((t) => `- ${t}`).join('\n')}`
  return [head, ...tail].join('')
}

/** two made-up exchanges, each as the default voice says it and as the picked adjustments would */
export function voiceSamples(prefs: readonly VoicePrefId[]): VoiceSample[] {
  const work = (ps: readonly VoicePrefId[]): Parts => ({
    warm: '机会确实难得，想接很正常。',
    verdict: ps.includes('firmer') ? '不接。' : ps.includes('casual') ? '这周先别接了。' : '先不接。',
    reasons: ['手上那件还差两周收尾，再接会两头都拖。', '下周还有一次评审要准备。'],
    basis: '（依据：上周你自己把收尾排在第一。）',
    option: ps.includes('firmer') ? '真要接，就把开始时间定在下月。' : '真想接，就把开始时间推到下月，先说清楚你能给多少时间。',
  })
  const tired = (ps: readonly VoicePrefId[]): Parts => ({
    warm: '辛苦了，累成这样就别硬撑。',
    verdict: ps.includes('firmer') ? '那就歇。' : ps.includes('casual') ? '那就先躺会儿。' : '那今天就先停一停。',
    reasons: ['今天没有非交不可的事，明早再看。'],
    basis: '（依据：日程里今天没有截止的事。）',
    option: ps.includes('firmer') ? '下午的会我建议挪到明天，要挪回个"挪"。' : '要不要我把下午那个会挪到明天？',
  })
  return [
    { ask: '这周要不要接下新项目？', before: render(work([]), []), after: render(work(prefs), prefs) },
    { ask: '今天好累，什么都不想干。', before: render(tired([]), []), after: render(tired(prefs), prefs) },
  ]
}
