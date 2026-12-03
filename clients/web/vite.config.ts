import path from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

const here = path.dirname(fileURLToPath(import.meta.url))
const clientsRoot = path.resolve(here, '..')
const repoRoot = path.resolve(clientsRoot, '..')
const nm = path.join(clientsRoot, 'node_modules')
const noWasm = path.join(clientsRoot, 'shared/src/task/no-wasm.js')
const patchesJsdiff = path.join(clientsRoot, 'shared/src/task/patches-jsdiff.js')

const KEEP_SHIKI_LANGS = new Set([
  'javascript', 'js', 'typescript', 'ts', 'tsx', 'jsx', 'json', 'jsonc',
  'bash', 'sh', 'shellscript', 'zsh', 'python', 'py', 'go', 'rust', 'rs',
  'sql', 'yaml', 'yml', 'markdown', 'md', 'html', 'css', 'diff',
  'plaintext', 'text', 'txt', 'toml', 'xml', 'dockerfile', 'regexp',
])
const EMPTY_LANG_ID = '\0ut-empty-shiki-lang'
const EMPTY_THEME_ID = '\0ut-empty-shiki-theme'

/**
 * Mirrors clients/app/metro.config.js WASM stubs and trims shiki languages/themes so:
 * 1) @pierre/diffs never touches WebAssembly (strict Electron CSP `script-src 'self'` without wasm-unsafe-eval).
 * 2) lowlight never bundles 1.5 MiB of unused highlight.js languages.
 * 3) shiki only bundles common languages and pierre's own themes (not 350+ unused grammars/themes).
 */
function utNoWasmPlugin(): Plugin {
  return {
    name: 'ut-no-wasm',
    enforce: 'pre',
    resolveId(source, importer) {
      if (source === '@pierre/patches') return patchesJsdiff
      if (source === 'shiki/wasm' || source === 'shiki/engine/oniguruma') return noWasm
      if (source === './backends/highlights.js' && importer?.includes('@pierre/diffs')) return noWasm
      if (source === 'lowlight') return path.join(nm, 'lowlight/lib/index.js')
      if (source.startsWith('@shikijs/themes/')) return EMPTY_THEME_ID
      if (source.startsWith('@shikijs/langs/')) {
        const lang = source.slice('@shikijs/langs/'.length)
        if (!KEEP_SHIKI_LANGS.has(lang)) return EMPTY_LANG_ID
      }
      return null
    },
    load(id) {
      if (id === EMPTY_LANG_ID) return 'export default []'
      if (id === EMPTY_THEME_ID) return 'export default {}'
      return null
    },
  }
}

export default defineConfig({
  root: here,
  plugins: [utNoWasmPlugin(), tailwindcss(), react()],
  resolve: {
    extensions: ['.web.tsx', '.web.ts', '.tsx', '.ts', '.jsx', '.js', '.json'],
    dedupe: ['react', 'react-dom'],
    alias: [
      { find: /^zod$/, replacement: path.join(nm, 'zod') },
      { find: /^@noble\/(.+)$/, replacement: `${path.join(nm, '@noble')}/$1` },
    ],
  },
  server: {
    fs: {
      allow: [clientsRoot, path.join(repoRoot, 'protocol')],
    },
  },
  build: {
    outDir: path.join(here, 'dist'),
    emptyOutDir: true,
    target: 'es2022',
    rollupOptions: {
      output: {
        // Match clients/scripts/bundle-report.ts (`/entry-[^/]+\.js$/`) and desktop/protocol.ts MIME (.js only)
        entryFileNames: 'assets/entry-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
})
