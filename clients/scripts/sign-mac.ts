// Sign a packaged macOS UnTread.app bundle.
// Prefers UT_MAC_SIGN_IDENTITY, then a locally installed "UnTread Local Dev" code-signing certificate
// (so macOS Keychain binds Safe Storage to a stable certificate leaf instead of a per-build cdhash),
// and falls back to ad-hoc (`-`) on machines/CI without a local signing identity.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const defaultApp = path.resolve(here, '../desktop/release/UnTread-darwin-arm64/UnTread.app')
const PREFERRED_LOCAL_CERT = 'UnTread Local Dev'

export function resolveMacSignIdentity(env = process.env): string {
  const explicit = env.UT_MAC_SIGN_IDENTITY?.trim()
  if (explicit) return explicit
  try {
    const out = execFileSync('security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' })
    if (out.includes(`"${PREFERRED_LOCAL_CERT}"`)) return PREFERRED_LOCAL_CERT
  } catch {
    // non-macOS or keychain unavailable
  }
  return '-'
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
