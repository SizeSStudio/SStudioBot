import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  parseCodesigningIdentities,
  pickMacSignIdentity,
  resolveMacSignIdentity,
} from '../../scripts/sign-mac.ts'
import { isExcludedStagePackage, resolveDesktopAppVersion } from '../../scripts/stage-desktop.ts'

describe('sign-mac identity resolution', () => {
  it('parses valid security find-identity output and skips annotated invalid entries', () => {
    const raw = [
      '  1) 1111111111111111111111111111111111111111 "UnTread Local Dev"',
      '  2) 2222222222222222222222222222222222222222 "Apple Development: Example Dev (TEAM123456)"',
      '  3) 3333333333333333333333333333333333333333 "Apple Development: Untrusted (BAD0000000)" (CSSMERR_TP_NOT_TRUSTED)',
      '     2 valid identities found',
    ].join('\n')
    assert.deepEqual(parseCodesigningIdentities(raw), [
      { hash: '1111111111111111111111111111111111111111', name: 'UnTread Local Dev' },
      { hash: '2222222222222222222222222222222222222222', name: 'Apple Development: Example Dev (TEAM123456)' },
    ])
  })

  it('prefers UT_MAC_SIGN_IDENTITY > Developer ID Application > Apple Development > UnTread Local Dev > ad-hoc', () => {
    const all = [
      { hash: '1111111111111111111111111111111111111111', name: 'UnTread Local Dev' },
      { hash: '2222222222222222222222222222222222222222', name: 'Apple Development: Example Dev (TEAM123456)' },
      { hash: '3333333333333333333333333333333333333333', name: 'Developer ID Application: Example Studio (TEAM999999)' },
    ]
    assert.equal(pickMacSignIdentity(all, { UT_MAC_SIGN_IDENTITY: '-' }), '-')
    assert.equal(pickMacSignIdentity(all, { UT_MAC_SIGN_IDENTITY: 'Custom Cert' }), 'Custom Cert')
    assert.equal(pickMacSignIdentity(all, {}), 'Developer ID Application: Example Studio (TEAM999999)')
    assert.equal(pickMacSignIdentity(all.slice(0, 2), {}), 'Apple Development: Example Dev (TEAM123456)')
    assert.equal(pickMacSignIdentity(all.slice(0, 1), {}), 'UnTread Local Dev')
    assert.equal(pickMacSignIdentity([], {}), '-')
  })

  it('returns the SHA-1 hash when multiple valid identities share the same name', () => {
    const dupes = [
      { hash: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', name: 'Apple Development: Example Dev (TEAM123456)' },
      { hash: 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB', name: 'Apple Development: Example Dev (TEAM123456)' },
    ]
    assert.equal(pickMacSignIdentity(dupes, {}), 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA')
  })

  it('resolveMacSignIdentity bypasses keychain lookup when UT_MAC_SIGN_IDENTITY is set and handles errors cleanly', () => {
    let called = false
    assert.equal(
      resolveMacSignIdentity({ UT_MAC_SIGN_IDENTITY: '-' }, () => { called = true; return '' }),
      '-',
    )
    assert.equal(called, false)
    assert.equal(
      resolveMacSignIdentity({}, () => { throw new Error('no security binary') }),
      '-',
    )
    assert.equal(
      resolveMacSignIdentity(
        {},
        () => '  1) 2222222222222222222222222222222222222222 "Apple Development: Example Dev (TEAM123456)"\n',
      ),
      'Apple Development: Example Dev (TEAM123456)',
    )
  })
})

describe('stage-desktop version resolution', () => {
  it('picks max(package.json version, highest client-v* tag) and ignores non-client tags', () => {
    assert.equal(
      resolveDesktopAppVersion('0.2.0', ['v9.9.9', 'client-v0.1.2', 'client-v0.2.1', 'client-v0.2.0'], {}),
      '0.2.1',
    )
    assert.equal(
      resolveDesktopAppVersion('0.3.0', ['client-v0.2.1', 'client-v0.2.9'], {}),
      '0.3.0',
    )
    assert.equal(resolveDesktopAppVersion('0.2.1', [], {}), '0.2.1')
  })

  it('honors explicit UT_APP_VERSION override (with or without client-v/v prefix)', () => {
    assert.equal(
      resolveDesktopAppVersion('0.2.1', ['client-v0.9.0'], { UT_APP_VERSION: '0.1.5' }),
      '0.1.5',
    )
    assert.equal(
      resolveDesktopAppVersion('0.2.1', ['client-v0.9.0'], { UT_APP_VERSION: 'client-v0.2.4' }),
      '0.2.4',
    )
    // Invalid UT_APP_VERSION falls back to normal resolution.
    assert.equal(
      resolveDesktopAppVersion('0.2.0', ['client-v0.2.1'], { UT_APP_VERSION: 'not-a-semver' }),
      '0.2.1',
    )
  })
})

describe('stage-desktop shared workspace layout', () => {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const clientsDir = path.resolve(here, '../..')

  it('stages clients/shared without referencing clients/app', () => {
    const src = readFileSync(path.join(clientsDir, 'scripts/stage-desktop.ts'), 'utf8')
    assert.equal(src.includes('clients/app/'), false, 'stage-desktop.ts must not reference clients/app/')
    assert.equal(src.includes("copyDir('clients/shared/src')"), true)
    assert.equal(src.includes("copyFile('clients/shared/package.json')"), true)
  })

  it('ships real desktop-consumed shared modules loadable directly by Node 24', async () => {
    for (const rel of [
      'shared/src/bridge.ts',
      'shared/src/conn/pairCode.ts',
      'shared/src/render/links.ts',
    ]) {
      assert.equal(existsSync(path.join(clientsDir, rel)), true, `missing ${rel}`)
    }
    const pairCode = await import('../../shared/src/conn/pairCode.ts')
    const links = await import('../../shared/src/render/links.ts')
    const bridge = await import('../../shared/src/bridge.ts')
    assert.equal(typeof pairCode.readPairCode, 'function')
    assert.equal(typeof links.classifyLink, 'function')
    assert.equal('bridge' in bridge, true)
  })

  it('ships valid UnTread Logo E3 desktop icons and passes --icon to electron-packager', () => {
    const icnsPath = path.join(clientsDir, 'desktop/assets/icon.icns')
    const pngPath = path.join(clientsDir, 'desktop/assets/icon.png')
    assert.equal(existsSync(icnsPath), true, 'clients/desktop/assets/icon.icns must exist')
    assert.equal(existsSync(pngPath), true, 'clients/desktop/assets/icon.png must exist')
    const icnsHead = readFileSync(icnsPath).subarray(0, 4).toString('ascii')
    const pngHead = readFileSync(pngPath).subarray(0, 8)
    assert.equal(icnsHead, 'icns', 'icon.icns must have valid Apple ICNS header')
    assert.deepEqual(
      [...pngHead],
      [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
      'icon.png must have valid PNG header',
    )
    const pkg = JSON.parse(readFileSync(path.join(clientsDir, 'desktop/package.json'), 'utf8')) as {
      scripts?: Record<string, string>
    }
    assert.match(pkg.scripts?.['package:mac'] ?? '', /--icon=assets\/icon\.icns/, 'package:mac must pass --icon=assets/icon.icns')
    const stageSrc = readFileSync(path.join(clientsDir, 'scripts/stage-desktop.ts'), 'utf8')
    assert.equal(stageSrc.includes("copyDir('clients/desktop/assets')"), true, 'stage-desktop.ts must stage desktop assets')
  })

  it('excludes only @anthropic-ai/claude-agent-sdk-* platform binary packages while keeping pure-JS @anthropic-ai/claude-agent-sdk', () => {
    assert.equal(isExcludedStagePackage('@anthropic-ai/claude-agent-sdk'), false)
    assert.equal(isExcludedStagePackage('@anthropic-ai/claude-agent-sdk-darwin-arm64'), true)
    assert.equal(isExcludedStagePackage('@anthropic-ai/claude-agent-sdk-darwin-x64'), true)
    assert.equal(isExcludedStagePackage('@anthropic-ai/claude-agent-sdk-linux-x64'), true)
    assert.equal(isExcludedStagePackage('@anthropic-ai/claude-agent-sdk-linux-arm64-musl'), true)
    assert.equal(isExcludedStagePackage('@anthropic-ai/claude-agent-sdk-win32-x64'), true)
    assert.equal(isExcludedStagePackage('electron'), true)
    assert.equal(isExcludedStagePackage('typescript'), true)
    assert.equal(isExcludedStagePackage('@typescript/native-preview'), true)
    assert.equal(isExcludedStagePackage('zod'), false)
    assert.equal(isExcludedStagePackage('yaml'), false)

    const stageSrc = readFileSync(path.join(clientsDir, 'scripts/stage-desktop.ts'), 'utf8')
    assert.equal(
      stageSrc.includes("name.startsWith('@anthropic-ai/claude-agent-sdk-')"),
      true,
      'stage-desktop.ts must narrow exclusion to @anthropic-ai/claude-agent-sdk- platform binary packages',
    )
    assert.equal(
      stageSrc.includes("name.startsWith('@anthropic-ai/claude-agent-sdk')"),
      false,
      'stage-desktop.ts must not exclude the pure-JS @anthropic-ai/claude-agent-sdk package',
    )
  })
})
