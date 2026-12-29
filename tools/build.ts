/** Builds both editions from one source: a portable local server and a single browser page. */
import { build } from 'esbuild'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }
const define = { __VERSION__: JSON.stringify(version) }
const fonts = 'node_modules/@fontsource-variable/anek-malayalam/files/anek-malayalam-'
const face = (file: string, range: string) => `@font-face{font-family:Anek;font-weight:100 800;font-stretch:75% 125%;font-display:swap;src:url(data:font/woff2;base64,${readFileSync(`${fonts}${file}.woff2`).toString('base64')}) format('woff2');unicode-range:${range}}`
const css = face('latin-standard-normal', 'U+0000-00FF,U+2000-206F,U+20AC,U+2122') + face('malayalam-wght-normal', 'U+0D00-0D7F,U+200C-200D,U+25CC') + (await build({ entryPoints: ['apps/shell/src/style.css'], minify: true, write: false, target: 'chrome123' })).outputFiles[0]!.text

async function page(entry: string, format: 'esm' | 'iife'): Promise<string> {
  const js = (await build({ entryPoints: [entry], bundle: true, minify: true, write: false, format, target: 'es2022', define, jsx: 'automatic', jsxImportSource: 'preact' })).outputFiles[0]!.text
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Genesis</title><meta name="claude:search" content="Genesis turns a pasted conversation into a plan, tasks on a list or Kanban board, and a map from each task back to the message it came from. Work is saved in the browser and moves between devices as a file. A personal project planner in midnight blue and warm light."><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" media="(prefers-color-scheme: dark)" content="#232a5e"><meta name="theme-color" content="#d8daf3"><style>${css}</style></head><body><div id="app"></div><script type="module">${js.replaceAll('</script', '<\\/script')}</script></body></html>`
}
mkdirSync('dist/server', { recursive: true })
mkdirSync('dist/browser', { recursive: true })
writeFileSync('dist/server/index.html', await page('apps/shell/src/main-server.tsx', 'esm'))
writeFileSync('dist/browser/index.html', await page('apps/shell/src/main-browser.tsx', 'esm'))
await build({ entryPoints: ['apps/server/src/main.ts'], bundle: true, platform: 'node', format: 'esm', target: 'node22', outfile: 'dist/server/genesis.mjs', define })
console.log(`Built Genesis ${version}`)
