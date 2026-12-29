/** Makes the Windows download: the built server, the official Node.js program, and a file to double-click. */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'

const NODE = 'v26.15.1'
const SHA256 = 'd2547f11d5f9b9d227c73ae32ce7c47ea9acfdf1fe77421268909c5e0c37de1e'
const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }
const name = `node-${NODE}-win-x64`, cache = 'dist/cache', zip = `${cache}/${name}.zip`

mkdirSync(cache, { recursive: true })
if (!existsSync(zip)) execFileSync('curl', ['-fsSL', '-o', zip, `https://nodejs.org/dist/${NODE}/${name}.zip`], { stdio: 'inherit' })
if (createHash('sha256').update(readFileSync(zip)).digest('hex') !== SHA256) throw new Error('The Node.js download does not match its published checksum.')

const out = 'dist/Genesis'
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
execFileSync('unzip', ['-qjo', zip, `${name}/node.exe`, `${name}/LICENSE`, '-d', out])
execFileSync('mv', [`${out}/LICENSE`, `${out}/node-license.txt`])
copyFileSync('node_modules/@fontsource-variable/anek-malayalam/LICENSE', `${out}/font-license.txt`)
for (const f of ['genesis.mjs', 'index.html']) copyFileSync(`dist/server/${f}`, `${out}/${f}`)
const crlf = (lines: string[]) => lines.join('\r\n') + '\r\n'
for (const f of ['install.ps1', 'uninstall.ps1']) writeFileSync(`${out}/${f}`, crlf(readFileSync(`tools/windows/${f}`, 'utf8').replaceAll('__VERSION__', version).trimEnd().split('\n')))
const cmd = (name: string, ...lines: string[]) => writeFileSync(`${out}/${name}.cmd`, crlf(['@echo off', 'cd /d "%~dp0"', ...lines]))
cmd('Start Genesis', 'title Genesis', 'node.exe --disable-warning=ExperimentalWarning genesis.mjs --open %*', 'if errorlevel 1 pause')
cmd('Install Genesis', 'powershell -NoProfile -ExecutionPolicy Bypass -File install.ps1 %*', 'if errorlevel 1 pause')
cmd('Reset password', 'node.exe --disable-warning=ExperimentalWarning genesis.mjs --reset-password', 'pause')
writeFileSync(`${out}/Read me.txt`, crlf([
  `Genesis ${version}`, '',
  'Unzip the whole folder first. Then double-click "Install Genesis".',
  'Genesis goes into the Start menu for your Windows account. No administrator rights are needed.',
  'To update, do the same with a newer download. Your work is kept.', '',
  'You can also run it without installing: double-click "Start Genesis".',
  'Your browser opens at http://localhost:4144. Keep the Genesis window open while you use it.', '',
  'Windows may say it does not know this program, because it is not signed.',
  'Choose "More info" and then "Run anyway" if you trust where you got it.', '',
  'Forgot your password? Double-click "Reset password" on this computer.', '',
  'Your work and its daily backups are kept in %LOCALAPPDATA%\\Genesis. Uninstalling leaves them there.',
  'To keep them with the program instead, for example on a USB drive, make a folder named "data"',
  'here before the first start and use "Start Genesis" without installing.', '',
  'Genesis listens on this computer only and sends nothing to the internet.',
  'The files on disk are not encrypted. Use Windows device encryption if others can reach this computer.',
]))
const file = `Genesis-${version}-windows-x64.zip`
rmSync(`dist/${file}`, { force: true })
execFileSync('zip', ['-qr', file, 'Genesis'], { cwd: 'dist' })
console.log(`dist/${file}`)
