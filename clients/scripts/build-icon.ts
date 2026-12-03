// Generate macOS App Icon (clients/desktop/assets/icon.icns + icon.png) from docs/brand/assets/logo-e3-light.svg.
// Uses macOS Big Sur+ 1024x1024 icon grid proportions (824x824 centered squircle tile with subtle shadow)
// so UnTread matches native macOS Dock visual weight and never falls back to Electron's default icon.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const CHROME_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
]

function findChrome(): string {
  const fromEnv = process.env.CHROME_BIN?.trim()
  if (fromEnv && existsSync(fromEnv)) return fromEnv
  for (const p of CHROME_CANDIDATES) {
    if (existsSync(p)) return p
  }
  throw new Error('build-icon: Chrome/Chromium binary not found (set CHROME_BIN to override)')
}

function buildMacIconSvg(sourceSvg: string): string {
  const paths = [...sourceSvg.matchAll(/<path\b[^>]*>/g)].map((m) => m[0])
  if (paths.length < 3) {
    throw new Error(`build-icon: expected 3 Logo E3 paths in logo-e3-light.svg, found ${paths.length}`)
  }
  // 824x824 tile centered at (100, 100) inside 1024x1024 canvas; scale 300 -> 824 = 2.7466667
  const scale = (824 / 300).toFixed(6)
  return `<!doctype html>
<html>
<head><meta charset="utf-8"><style>
html, body { margin: 0; padding: 0; width: 1024px; height: 1024px; background: transparent; overflow: hidden; }
svg { display: block; width: 1024px; height: 1024px; }
</style></head>
<body>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
  <defs>
    <linearGradient id="ut-porcelain" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#F7F9FB"/>
      <stop offset="100%" stop-color="#E7ECF1"/>
    </linearGradient>
    <filter id="ut-shadow" x="-12%" y="-10%" width="124%" height="128%">
      <feDropShadow dx="0" dy="14" stdDeviation="18" flood-color="#0E1A24" flood-opacity="0.22"/>
    </filter>
    <clipPath id="ut-squircle">
      <rect x="100" y="100" width="824" height="824" rx="184" ry="184"/>
    </clipPath>
  </defs>
  <g filter="url(#ut-shadow)">
    <rect x="100" y="100" width="824" height="824" rx="184" ry="184" fill="url(#ut-porcelain)"/>
  </g>
  <g clip-path="url(#ut-squircle)">
    <g transform="translate(100 100) scale(${scale})">
      ${paths.join('\n      ')}
    </g>
    <rect x="101.5" y="101.5" width="821" height="821" rx="182.5" ry="182.5" fill="none" stroke="rgba(255,255,255,0.85)" stroke-width="3"/>
  </g>
  <rect x="100.5" y="100.5" width="823" height="823" rx="183.5" ry="183.5" fill="none" stroke="rgba(17,30,40,0.12)" stroke-width="2"/>
</svg>
</body>
</html>`
}

export function buildIcons(): void {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const clientsDir = path.resolve(here, '..')
  const repoDir = path.resolve(clientsDir, '..')
  const srcSvgPath = path.join(repoDir, 'docs/brand/assets/logo-e3-light.svg')
  const outDir = path.join(clientsDir, 'desktop/assets')
  mkdirSync(outDir, { recursive: true })

  const chrome = findChrome()
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'ut-icon-build-'))
  try {
    const htmlPath = path.join(tmpDir, 'icon.html')
    const masterPng = path.join(tmpDir, 'icon_1024.png')
    const iconsetDir = path.join(tmpDir, 'UnTread.iconset')
    mkdirSync(iconsetDir, { recursive: true })

    writeFileSync(htmlPath, buildMacIconSvg(readFileSync(srcSvgPath, 'utf8')))
    execFileSync(chrome, [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--default-background-color=00000000',
      '--force-device-scale-factor=1',
      '--window-size=1024,1024',
      `--screenshot=${masterPng}`,
      `file://${htmlPath}`,
    ], { stdio: 'inherit' })

    const sizes: [string, number][] = [
      ['icon_16x16.png', 16],
      ['icon_16x16@2x.png', 32],
      ['icon_32x32.png', 32],
      ['icon_32x32@2x.png', 64],
      ['icon_128x128.png', 128],
      ['icon_128x128@2x.png', 256],
      ['icon_256x256.png', 256],
      ['icon_256x256@2x.png', 512],
      ['icon_512x512.png', 512],
      ['icon_512x512@2x.png', 1024],
    ]
    for (const [name, px] of sizes) {
      execFileSync('sips', ['-z', String(px), String(px), masterPng, '--out', path.join(iconsetDir, name)], {
        stdio: 'ignore',
      })
    }

    const icnsOut = path.join(outDir, 'icon.icns')
    const pngOut = path.join(outDir, 'icon.png')
    execFileSync('iconutil', ['-c', 'icns', iconsetDir, '-o', icnsOut], { stdio: 'inherit' })
    execFileSync('sips', ['-z', '512', '512', masterPng, '--out', pngOut], { stdio: 'ignore' })
    console.log(`build-icon: wrote ${path.relative(repoDir, icnsOut)} and ${path.relative(repoDir, pngOut)}`)
  } finally {
    rmSync(tmpDir, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  buildIcons()
}
