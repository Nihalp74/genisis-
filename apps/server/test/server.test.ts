import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHost } from '@genesis/host'
import { SqliteDirectory } from '@genesis/storage/directory'
import { SqliteRegistry } from '@genesis/storage/sqlite'
import { createGenesisServer } from '../src/server.ts'

test('only this computer, only the Genesis page, and only someone signed in', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'genesis-'))
  const registry = new SqliteRegistry(dir), directory = new SqliteDirectory(registry), host = createHost(registry, 't', { access: directory })
  const s = createGenesisServer({ host, directory, page: '<p>page', version: 't' })
  await new Promise<void>(r => s.listen(0, '127.0.0.1', r))
  const port = (s.address() as AddressInfo).port
  const hit = (path: string, headers: Record<string, string>, body: unknown) => new Promise<{ status: number; cookie: string; body: string }>((ok, no) => {
    const r = request({ port, host: '127.0.0.1', path, method: 'POST', headers }, x => {
      let t = ''
      x.on('data', d => { t += d }).on('end', () => ok({ status: x.statusCode!, cookie: x.headers['set-cookie']?.[0] ?? '', body: t }))
    })
    r.on('error', no)
    r.end(typeof body === 'string' ? body : JSON.stringify(body))
  })
  const good = { host: `localhost:${port}`, 'x-genesis': '1' }, list = { name: 'workspaces.list' }
  try {
    assert.equal((await hit('/api/call', good, list)).status, 401)
    const made = await hit('/api/auth', good, { action: 'setup', name: 'Ann', password: 'correct horse battery' })
    assert.match(made.cookie, /HttpOnly; SameSite=Strict/)
    assert.ok(!made.body.includes(made.cookie.split(/[=;]/)[1]!), 'the token is only in the cookie')
    const cookie = made.cookie.split(';')[0]!, signed = { ...good, cookie }
    assert.equal((await hit('/api/call', signed, list)).status, 200)
    assert.equal((await hit('/api/call', { ...signed, origin: `http://localhost:${port}` }, list)).status, 200)
    assert.equal((await hit('/api/call', { ...signed, host: 'evil.example' }, list)).status, 403)
    assert.equal((await hit('/api/call', { host: good.host, cookie }, list)).status, 403)
    assert.equal((await hit('/api/call', { ...signed, origin: 'https://evil.example' }, list)).status, 403)
    assert.equal((await hit('/api/auth', { ...signed, origin: 'https://evil.example' }, { action: 'sign-out' })).status, 403)
    assert.equal((await hit('/api/call', signed, 'not json')).status, 400)
    assert.equal((await hit('/api/auth', good, { action: 'x'.repeat(20_000) })).status, 413)
    assert.match((await hit('/api/auth', good, { action: 'sessions' })).body, /signed-out/)
    assert.match((await hit('/api/auth', good, { action: 'setup', name: 'Eve', password: 'correct horse battery' })).body, /already has an account/)
    await hit('/api/auth', signed, { action: 'sign-out' })
    assert.equal((await hit('/api/call', signed, list)).status, 401, 'a signed-out token is dead')
  } finally { s.close(); s.closeAllConnections(); await host.close(); rmSync(dir, { recursive: true, force: true }) }
})
