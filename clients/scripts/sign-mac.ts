// Sign a packaged macOS UnTread.app bundle.
// Identity priority:
//   1. Explicit UT_MAC_SIGN_IDENTITY env var (use "-" to force ad-hoc)
//   2. First valid Apple-issued code-signing cert ("Developer ID Application:" then "Apple Development:"),
//      which provides a stable TeamIdentifier so macOS Keychain binds Safe Storage to teamid:<TEAM>
//      instead of a per-build cdhash
//   3. Legacy local self-signed "UnTread Local Dev" certificate
//   4. Ad-hoc ("-") fallback on CI or machines without a local signing identity
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const defaultApp = path.resolve(here, '../desktop/release/UnTread-darwin-arm64/UnTread.app')
const PREFERRED_PREFIXES = ['Developer ID Application:', 'Apple Development:'] as const
const PREFERRED_LOCAL_CERT = 'UnTread Local Dev'

export type CodesigningIdentity = {
  hash: string
  name: string
}

/** Parse valid code-signing identities from `security find-identity -v -p codesigning` output. */
export function parseCodesigningIdentities(output: string): CodesigningIdentity[] {
  const out: CodesigningIdentity[] = []
  for (const line of output.split(/\r?\n/)) {
    // Trailing $ excludes lines annotated with error suffixes such as (CSSMERR_TP_NOT_TRUSTED).
    const m = /^\s*\d+\)\s+([0-9A-Fa-f]{40})\s+"([^"]+)"\s*$/.exec(line)
    if (m) out.push({ hash: m[1]!, name: m[2]! })
  }
  return out
}

/** Pick the best macOS code-signing identity from a pre-parsed list. */
export function pickMacSignIdentity(
  identities: readonly CodesigningIdentity[],
  env: Record<string, string | undefined> = process.env,
): string {
  const explicit = env.UT_MAC_SIGN_IDENTITY?.trim()
  if (explicit) return explicit

  const select = (chosen: CodesigningIdentity): string => {
    const dupes = identities.filter((i) => i.name === chosen.name).length
    return dupes > 1 ? chosen.hash : chosen.name
  }

  for (const prefix of PREFERRED_PREFIXES) {
    const hit = identities.find((i) => i.name.startsWith(prefix))
    if (hit) return select(hit)
  }

  const local = identities.find((i) => i.name === PREFERRED_LOCAL_CERT)
  if (local) return select(local)

  return '-'
}

export function resolveMacSignIdentity(
  env: Record<string, string | undefined> = process.env,
  readIdentities?: () => string,
): string {
  const explicit = env.UT_MAC_SIGN_IDENTITY?.trim()
  if (explicit) return explicit
  try {
    const out = readIdentities
      ? readIdentities()
      : execFileSync('security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' })
    return pickMacSignIdentity(parseCodesigningIdentities(out), env)
  } catch {
    // non-macOS or keychain unavailable
    return '-'
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  const identity = resolveMacSignIdentity()
  if (args.includes('--print-identity')) {
    console.log(identity)
    process.exit(0)
  }
  const target = path.resolve(args[0] ?? defaultApp)
  if (!existsSync(target)) {
    console.error(`sign-mac: bundle not found: ${target}`)
    process.exit(1)
  }
  console.log(`sign-mac: signing ${target} with identity ${identity === '-' ? 'ad-hoc (-)' : `"${identity}"`}`)
  execFileSync('codesign', ['--force', '--deep', '--sign', identity, target], { stdio: 'inherit' })
  execFileSync('codesign', ['--verify', '--deep', '--strict', target], { stdio: 'inherit' })
  console.log('sign-mac: verified ok')
}
