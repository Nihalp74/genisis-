import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { NEEDS, createHost, type CallName, type Calls } from '../src/index.ts'
import type { Principal } from '@genesis/identity'
import { SqliteBackups } from '@genesis/storage/backups'
import { SqliteDirectory } from '@genesis/storage/directory'
import { SqliteRegistry } from '@genesis/storage/sqlite'
import { checkStore } from '@genesis/transfer'

const PW = 'correct horse battery'
function setUp(t: TestContext, from?: string) {
  const dir = mkdtempSync(join(tmpdir(), 'genesis-'))
  if (from) cpSync(from, dir, { recursive: true })
  let now = Date.parse('2026-12-29T10:00:00Z')
  const clock = () => now
  const registry = new SqliteRegistry(dir), directory = new SqliteDirectory(registry, clock)
  const backups = new SqliteBackups(registry, join(dir, 'backups'), checkStore, clock)
  const host = createHost(registry, 't', { access: directory, backups })
  t.after(async () => { await host.close(); rmSync(dir, { recursive: true, force: true }) })
  const as = (who: Principal) => async <N extends CallName>(w: string, name: N, args: Calls[N][0]): Promise<Calls[N][1]> => {
    const r = await host.call(who, w, name, args)
    if (!r.ok) throw Object.assign(new Error(r.error.message), { code: r.error.code })
    return r.result as Calls[N][1]
  }
  return { dir, registry, directory, backups, host, as, pass: (ms: number) => { now += ms } }
}
const talk = { title: 'P', text: 'A: We need to test this\nB: secretword', source: { kind: 'paste' as const } }

test('every operation refuses an outsider, and each role gets exactly its rights', async t => {
  const { directory, as, host } = setUp(t)
  const ann = await directory.createFirst('Ann', PW), a = as(ann)
  const w = (await a('', 'workspaces.list', {}))[0]!.id
  const { projectId } = await a(w, 'conversation.collect', talk)
  const joinAs = async (name: string, role: 'member' | 'reviewer', canExport = false) => directory.join((await a(w, 'members.invite', { role, canExport })).code, name, PW)
  const people = { member: await joinAs('Mo', 'member'), reviewer: await joinAs('Ro', 'reviewer'), exporter: await joinAs('Ex', 'reviewer', true) }
  const outsider = await directory.join((await as(ann)((await a('', 'workspaces.create', { name: 'Elsewhere' })).id, 'members.invite', { role: 'owner', canExport: true })).code, 'Out', PW)

  for (const [name, need] of Object.entries(NEEDS)) {
    // Empty arguments: a refusal must come before anything about the content is said.
    const code = async (p: Principal) => { const r = await host.call(p, w, name, {}); return r.ok ? 'ok' : r.error.code }
    assert.equal(await code(outsider), 'not-found', `outsider, ${name}`)
    if (name === 'workspace.leave') continue
    const refused = async (p: Principal) => (await code(p)) === 'denied'
    assert.equal(await refused(people.member), need === 'manage' || need === 'export', `member, ${name}`)
    assert.equal(await refused(people.reviewer), need !== 'read' && need !== 'review', `reviewer, ${name}`)
    assert.equal(await refused(people.exporter), need === 'manage' || need === 'write', `reviewer who may take copies, ${name}`)
    assert.equal(await refused(ann), false, `owner, ${name}`)
  }

  await as(people.reviewer)(w, 'project.open', { projectId })
  await a(w, 'members.remove', { accountId: people.reviewer.id })
  await assert.rejects(as(people.reviewer)(w, 'project.open', { projectId }), { code: 'not-found' }, 'removal works at once')
  const h = await as(people.member)(w, 'project.open', { projectId })
  assert.equal(h.history[0]!.by, 'Ann')
  assert.equal((await a(w, 'project.open', { projectId })).history[0]!.by, 'You')
})
test('a workspace always keeps an owner', async t => {
  const { directory, as } = setUp(t)
  const ann = await directory.createFirst('Ann', PW), a = as(ann)
  const w = (await a('', 'workspaces.list', {}))[0]!.id
  await assert.rejects(a(w, 'workspace.leave', {}), { code: 'invalid' })
  await assert.rejects(a(w, 'members.set', { accountId: ann.id, role: 'reviewer', canExport: false }), { code: 'invalid' })
  await assert.rejects(directory.deleteAccount(ann, PW), { code: 'invalid' })
  assert.equal((await a(w, 'members.list', {}))[0]!.role, 'owner', 'a refused change is undone')
  const bo = await directory.join((await a(w, 'members.invite', { role: 'owner', canExport: true })).code, 'Bo', PW)
  await a(w, 'workspace.leave', {})
  assert.equal((await as(bo)(w, 'members.list', {})).length, 1)
})

test('passwords, sessions and codes', async t => {
  const { directory: d, dir, pass, as } = setUp(t)
  await assert.rejects(d.createFirst('Ann', 'short'), { code: 'invalid' })
  await assert.rejects(d.createFirst('Ann', 'aaaaaaaaaaaa'), { code: 'invalid' })
  const ann = await d.createFirst('Ann', PW)
  await assert.rejects(d.createFirst('Eve', PW), { code: 'denied' }, 'setup works once')
  assert.equal((await d.signIn(' ANN ', PW)).id, ann.id)

  const one = d.startSession(ann.id, 'a'), two = d.startSession(ann.id, 'b')
  await d.changePassword(ann, one, PW, 'another long phrase')
  assert.equal(d.session(two), null, 'a new password ends the other sessions')
  assert.equal(d.session(one)?.id, ann.id)
  pass(31 * 86_400_000)
  assert.equal(d.session(one), null, 'sessions run out')
  assert.equal(d.session('made-up'), null)

  for (let i = 0; i < 5; i++) await assert.rejects(d.signIn('Ann', 'wrong wrong'), /do not match/)
  await assert.rejects(d.signIn('Ann', 'another long phrase'), /Too many tries/)
  await assert.rejects(d.signIn('Nobody', PW), /do not match/)
  pass(31_000)
  await d.signIn('Ann', 'another long phrase')

  const code = d.recoveryCode('ann')
  await d.recover(code.toLowerCase(), 'a third long phrase')
  await assert.rejects(d.recover(code, 'a fourth long phrase'), { code: 'denied' }, 'codes work once')
  const late = d.recoveryCode('Ann')
  pass(3_600_001)
  await assert.rejects(d.recover(late, 'a fourth long phrase'), { code: 'denied' })

  const w = (await as(ann)('', 'workspaces.list', {}))[0]!.id
  const invite = await as(ann)(w, 'members.invite', { role: 'member', canExport: false })
  await assert.rejects(d.join(invite.code, 'Ann', PW), { code: 'conflict' })
  await d.join(invite.code, 'Bo', PW)
  await assert.rejects(d.join(invite.code, 'Cy', PW), { code: 'denied' })
  assert.ok(!d.accountNames().includes('Cy'), 'a refused code leaves no account behind')
  const stored = readdirSync(dir).map(f => readFileSync(join(dir, f), 'latin1')).join('')
  for (const s of [PW, 'a third long phrase', one, invite.code, invite.code.replaceAll('-', '')]) assert.ok(!stored.includes(s), 'secrets are stored only as hashes')
})

test('recovery drill: back up, lose data, restore, and deletion reaches the backups', async t => {
  const { directory, as, backups, dir, pass } = setUp(t)
  const ann = await directory.createFirst('Ann', PW), a = as(ann)
  const w = (await a('', 'workspaces.list', {}))[0]!.id
  assert.deepEqual((await backups.daily()).made, [], 'an empty workspace needs no backup')
  const { projectId } = await a(w, 'conversation.collect', talk)
  const before = await a(w, 'project.open', { projectId })
  assert.deepEqual(await backups.daily(), { made: [w], failed: [] })
  assert.deepEqual((await backups.daily()).made, [], 'not twice in a day')
  pass(86_400_001)
  assert.deepEqual((await backups.daily()).made, [], 'not when nothing changed')
  await a(w, 'task.add', { projectId, title: 'Later' })
  assert.deepEqual((await backups.daily()).made, [w])

  const list = await a(w, 'backups.list', {})
  assert.equal(list.length, 2)
  const back = await a(w, 'backups.restore', { backupId: list[1]!.id, name: 'Restored' })
  assert.deepEqual(await a(back.id, 'project.open', { projectId }), before)
  assert.equal((await a(w, 'project.open', { projectId })).tasks.length, 1, 'the original is untouched')
  await assert.rejects(a(w, 'backups.restore', { backupId: '../../x', name: 'Bad' }), { code: 'not-found' })

  const file = join(dir, 'backups', w, `${list[0]!.id}.sqlite`), bytes = readFileSync(file)
  bytes.fill(0x5a, 4096, Math.min(bytes.length, 40_000))
  writeFileSync(file, bytes)
  await assert.rejects(a(w, 'backups.restore', { backupId: list[0]!.id, name: 'Damaged' }))
  assert.ok(!(await a('', 'workspaces.list', {})).some(x => x.name === 'Damaged'), 'a damaged backup leaves no workspace behind')
  rmSync(file)

  for (let i = 0; i < 9; i++) { pass(1000); await a(w, 'backups.make', {}) }
  assert.equal((await a(w, 'backups.list', {})).length, 7)
  await a(w, 'project.delete', { projectId, confirmTitle: 'P' })
  const folder = join(dir, 'backups', w)
  for (const f of readdirSync(folder)) assert.ok(!readFileSync(join(folder, f), 'latin1').includes('secretword'), 'deleted words are gone from backups')
  assert.ok(!readFileSync(join(dir, `${w}.sqlite`), 'latin1').includes('secretword'))
  await a(w, 'workspace.delete', { confirmName: 'Main' })
  assert.ok(!existsSync(folder) && !existsSync(join(dir, `${w}.sqlite`)))
})

test('data from 0.1.0 opens, belongs to the first account, and is copied before it changes', async t => {
  const { directory, as, dir } = setUp(t, fileURLToPath(new URL('./fixtures/0.1.0', import.meta.url)))
  assert.ok(existsSync(join(dir, 'profiles.sqlite.before-update-0')))
  const a = as(await directory.createFirst('Nia', PW))
  const [w] = await a('', 'workspaces.list', {})
  assert.equal(w!.role, 'owner')
  const [p] = await a(w!.id, 'projects.list', {})
  assert.deepEqual([p!.title, p!.progress.done, p!.progress.total], ['Kept from 0.1.0', 1, 2])
  assert.equal((await a(w!.id, 'capsule.get', {})).view, 'kanban')
  await a(w!.id, 'task.add', { projectId: p!.id, title: 'New in this version' })
})
