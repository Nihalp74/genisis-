import { existsSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline/promises'
import { createHost } from '@genesis/host'
import { SqliteBackups } from '@genesis/storage/backups'
import { SqliteDirectory } from '@genesis/storage/directory'
import { SqliteRegistry } from '@genesis/storage/sqlite'
import { checkStore } from '@genesis/transfer'
import { createGenesisServer } from './server.ts'

declare const __VERSION__: string

const here = dirname(fileURLToPath(import.meta.url))
const flag = (n: string) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : undefined }
const port = Number(flag('port') ?? process.env.GENESIS_PORT ?? 4144)
/**
 * On Windows the data lives with the person's account, so a newer Genesis folder finds it.
 * A "data" folder beside the program makes the copy portable instead, for example on a USB drive.
 */
const beside = join(here, 'data')
const account = process.platform === 'win32' ? process.env.LOCALAPPDATA : undefined
const data = flag('data') ?? process.env.GENESIS_DATA ?? (account && !existsSync(beside) ? join(account, 'Genesis') : beside)
const url = `http://localhost:${port}`

function openBrowser(): void {
  if (!process.argv.includes('--open')) return
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] as const : process.platform === 'darwin' ? ['open', [url]] as const : ['xdg-open', [url]] as const
  spawn(cmd, [...args], { stdio: 'ignore', detached: true }).on('error', () => {}).unref()
}

const registry = new SqliteRegistry(data)
const directory = new SqliteDirectory(registry)

const reset = process.argv.indexOf('--reset-password')
if (reset > 0) {
  // Whoever runs this can already read the data folder, so it gives away nothing new.
  const names = directory.accountNames()
  let name = process.argv[reset + 1] ?? (names.length === 1 ? names[0] : undefined)
  if (!name && names.length && process.stdin.isTTY) {
    const ask = createInterface({ input: process.stdin, output: process.stdout })
    name = await ask.question(`Whose password? ${names.join(', ')}: `)
    ask.close()
  }
  if (!names.length) console.log('Genesis has no accounts yet. Start it to create one.')
  else if (!name) console.log(`Say whose password to reset: ${names.join(', ')}`)
  else {
    try { console.log(`Recovery code for ${name}: ${directory.recoveryCode(name)}\nOn the sign-in page choose "Forgot password" and enter it within one hour.`) } catch (e) { console.error((e as Error).message); process.exitCode = 1 }
  }
  await registry.close()
  process.exit()
}

const backups = new SqliteBackups(registry, join(data, 'backups'), checkStore)
const host = createHost(registry, __VERSION__, { access: directory, backups })
const server = createGenesisServer({ host, directory, page: readFileSync(join(here, 'index.html'), 'utf8'), version: __VERSION__ })

async function backUp(): Promise<void> {
  try {
    const { failed } = await backups.daily()
    for (const f of failed) console.error(new Date().toISOString(), `Backup failed for ${f.workspaceId}:`, f.error)
  } catch (e) { console.error(new Date().toISOString(), 'Backup failed:', e) }
}
server.on('error', (e: NodeJS.ErrnoException) => {
  if (e.code !== 'EADDRINUSE') throw e
  // Starting twice is normal: show the copy that is already running, if it is Genesis.
  fetch(`${url}/api/health`).then(r => r.json()).then((h: unknown) => {
    if ((h as { app?: string }).app !== 'genesis') throw new Error()
    console.log(`Genesis is already running at ${url}`)
    openBrowser()
    process.exit(0)
  }).catch(() => { console.error(`Another program is using port ${port}. Start Genesis with --port and a different number.`); process.exit(1) })
})
server.listen(port, '127.0.0.1', () => {
  console.log(`Genesis ${__VERSION__} is running at ${url}\nYour data is in ${data}\nClose this window to stop it.`)
  openBrowser()
  void backUp()
  setInterval(() => void backUp(), 3_600_000).unref()
})

let stopping = false
function stop(): void {
  if (stopping) return
  stopping = true
  server.close(() => { void host.close().then(() => process.exit(0)) })
  server.closeAllConnections()
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
process.on('SIGHUP', stop)
