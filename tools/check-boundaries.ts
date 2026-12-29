/** Fails when a module imports something it should not, so each stays extractable, or when versions drift. */
import { globSync, readFileSync } from 'node:fs'

const MAY: Record<string, string[]> = {
  contracts: [], identity: ['contracts'], storage: ['contracts', 'identity'], hero: ['contracts'], forge: ['contracts'], cosmos: ['contracts'], atlas: ['contracts'], kernel: ['contracts'],
  transfer: ['contracts', 'kernel', 'storage'], host: ['contracts', 'identity', 'kernel', 'hero', 'atlas', 'forge', 'cosmos', 'transfer', 'storage'],
  server: ['contracts', 'host', 'identity', 'storage', 'transfer'], shell: ['contracts', 'identity', 'kernel', 'hero', 'atlas', 'forge', 'cosmos', 'transfer', 'host', 'storage'],
}
const problems: string[] = []
for (const f of globSync('{packages,apps}/*/src/**/*.{ts,tsx}')) {
  const mod = f.split(/[\\/]/)[1]!
  const src = readFileSync(f, 'utf8')
  for (const m of src.matchAll(/(?:from|import)\s*\(?'([^']+)'/g)) {
    const to = m[1]!
    const g = /^@genesis\/([a-z]+)/.exec(to)?.[1]
    if (g && g !== mod && !MAY[mod]?.includes(g)) problems.push(`${f}: ${mod} may not use ${g}`)
    if (to.startsWith('node:') && mod !== 'server' && !/storage.src.(?:sqlite|directory|backups)\.ts$/.test(f)) problems.push(`${f}: ${to} would not work in a browser`)
    if (/^(?:\.\.\/){2,}/.test(to)) problems.push(`${f}: reaches into another module by path`)
  }
}
const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }
for (const f of globSync('{packages,apps}/*/package.json')) if ((JSON.parse(readFileSync(f, 'utf8')) as { version: string }).version !== version) problems.push(`${f}: version is not ${version}`)
if (!readFileSync('CHANGELOG.md', 'utf8').includes(`## ${version}`)) problems.push(`CHANGELOG.md has no entry for ${version}`)
if (problems.length) { console.error(problems.join('\n')); process.exit(1) }
console.log('Module boundaries and versions agree')
