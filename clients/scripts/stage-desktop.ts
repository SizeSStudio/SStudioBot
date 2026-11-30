// Assemble a self-contained staging directory (clients/desktop/stage/) for electron-packager.
// Preserves the exact relative directory depth so main.ts's imports (../../protocol/pair.ts, ../app/src/…)
// and its two runtime npm packages (zod, @noble/hashes) resolve cleanly inside the packaged .app bundle.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const clientsDir = path.resolve(here, '..')
const repoDir = path.resolve(clientsDir, '..')
const desktopDir = path.join(clientsDir, 'desktop')
const stageDir = path.join(desktopDir, 'stage')

const pkg = JSON.parse(readFileSync(path.join(desktopDir, 'package.json'), 'utf8')) as {
  name: string
  version: string
  productName?: string
}

const webDir = path.join(desktopDir, 'web')
if (!existsSync(path.join(webDir, 'index.html'))) {
  console.error('stage-desktop: clients/desktop/web/index.html missing; run `npm run web && npm run desktop:web` first')
  process.exit(1)
}

rmSync(stageDir, { recursive: true, force: true })
mkdirSync(stageDir, { recursive: true })

function copyFile(relFromRepo: string) {
  const src = path.join(repoDir, relFromRepo)
  const dst = path.join(stageDir, relFromRepo)
  if (!existsSync(src)) throw new Error(`stage-desktop: missing ${relFromRepo}`)
  mkdirSync(path.dirname(dst), { recursive: true })
  cpSync(src, dst)
}

// 1) Shared protocol & app helpers imported by desktop main process
for (const rel of [
  'protocol/pair.ts',
  'clients/app/src/conn/pairCode.ts',
  'clients/app/src/render/links.ts',
]) copyFile(rel)

// 2) Desktop main/preload sources (no tests, no tsconfig) + built web assets
for (const name of readdirSync(desktopDir)) {
  if (name.endsWith('.ts') || name === 'preload.cjs') copyFile(`clients/desktop/${name}`)
}
cpSync(webDir, path.join(stageDir, 'clients/desktop/web'), { recursive: true })

// 3) Only the two runtime npm packages imported by protocol/pair.ts (zod + @noble/hashes)
for (const dep of ['zod', '@noble/hashes']) {
  const src = path.join(clientsDir, 'node_modules', dep)
  const dst = path.join(stageDir, 'node_modules', dep)
  if (!existsSync(src)) throw new Error(`stage-desktop: missing dependency ${dep} in clients/node_modules`)
  mkdirSync(path.dirname(dst), { recursive: true })
  cpSync(src, dst, { recursive: true, dereference: true })
}

// 4) Minimal stage package.json pointing main at the mirrored desktop entry
writeFileSync(
  path.join(stageDir, 'package.json'),
  JSON.stringify(
    {
      name: pkg.name,
      private: true,
      version: pkg.version,
      productName: pkg.productName ?? 'SStudioBot',
      type: 'module',
      main: 'clients/desktop/main.ts',
    },
    null,
    2,
  ) + '\n',
)

console.log(`stage-desktop: staged ${pkg.productName ?? 'SStudioBot'} v${pkg.version} into ${path.relative(repoDir, stageDir)}`)
