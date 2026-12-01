/**
 * Zero-dependency bilingual tokenizer (English/alnum words + overlapping CJK bigrams)
 * plus fast conservative token estimator for budget accounting.
 */
export function cjkTokenize(input: string): string {
  const s = input.toLowerCase();
  const toks: string[] = [];
  const words = s.match(/[a-z0-9][a-z0-9_\-.]{1,}/g);
  if (words) toks.push(...words);
  const cjkRuns = s.match(/[\u4e00-\u9fff]+/g);
  if (cjkRuns) {
    for (const run of cjkRuns) {
      if (run.length === 1) {
        toks.push(run);
      } else {
        for (let i = 0; i < run.length - 1; i++) {
          toks.push(run.slice(i, i + 2));
        }
      }
    }
  }
  return toks.join(" ");
}

export function uniqueQueryTokens(query: string): string[] {
  const raw = cjkTokenize(query).split(/\s+/).filter(Boolean);
  return [...new Set(raw)].slice(0, 32);
}

/** Rough bilingual token estimate: ~1.5 chars per CJK token, ~4 chars per ASCII token. */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  let cjk = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0x4e00 && code <= 0x9fff) cjk++;
  }
  const ascii = text.length - cjk;
  return Math.ceil(cjk * 0.72 + ascii * 0.28);
}
