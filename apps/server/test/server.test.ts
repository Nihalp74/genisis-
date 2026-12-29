import test from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createHost } from '@genesis/host'
import { MemoryRegistry } from '@genesis/storage/memory'
import { createGenesisServer } from '../src/server.ts'

test('only this computer and only the Genesis page can make calls', async () => {
  const s = createGenesisServer(createHost(new MemoryRegistry(), 't'), '<p>page', 't')
  await new Promise<void>(r => s.listen(0, '127.0.0.1', r))
  const port = (s.address() as AddressInfo).port
  const hit = (headers: Record<string, string>, body = '{"name":"profiles.list"}', path = '/api/call') => new Promise<number>((ok, no) => {
    const r = request({ port, host: '127.0.0.1', path, method: 'POST', headers }, x => { x.resume(); ok(x.statusCode!) })
    r.on('error', no); r.end(body)
  })
  const good = { host: `localhost:${port}`, 'x-genesis': '1' }
  try {
    assert.equal(await hit(good), 200)
    assert.equal(await hit({ ...good, origin: `http://localhost:${port}` }), 200)
    assert.equal(await hit({ ...good, host: 'evil.example' }), 403)
    assert.equal(await hit({ host: good.host }), 403)
    assert.equal(await hit({ ...good, origin: 'https://evil.example' }), 403)
    assert.equal(await hit(good, 'not json'), 400)
    assert.equal(await hit(good, 'null'), 200)
  } finally { s.close(); s.closeAllConnections() }
})
