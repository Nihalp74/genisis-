/** Drives the real interface through the whole loop, on both editions and two screen sizes. */
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core'

/** Pass `desktop` or `phone` to run one half, so both can run at the same time. */
const part = process.argv[2]
const shots = process.env.SHOTS ?? 'dist/shots'
mkdirSync(shots, { recursive: true })
const NODE = process.env.GENESIS_NODE ?? process.execPath
const PORT = 4199, URL_SERVER = `http://localhost:${PORT}`
const errors: string[] = []
let kept: BrowserContext | undefined
let running: ChildProcess | undefined

async function startServer(data: string): Promise<ChildProcess> {
  const p = spawn(NODE, ['--disable-warning=ExperimentalWarning', 'dist/server/genesis.mjs', '--port', String(PORT), '--data', data], { stdio: ['ignore', 'pipe', 'inherit'] })
  running = p
  await new Promise<void>((ok, no) => { p.stdout!.on('data', (d: Buffer) => { if (d.toString().includes('running at')) ok() }); p.on('exit', c => no(new Error(`server exited ${c}`))) })
  return p
}
const stopServer = (p: ChildProcess, how: NodeJS.Signals) => new Promise<void>(r => { p.removeAllListeners('exit'); p.on('exit', () => r()); p.kill(how) })
const wire = (page: Page) => { page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !m.text().includes('ERR_CONNECTION')) errors.push(m.text()) }) }
const app = (page: Page, name: string) => page.getByRole('navigation').getByRole('button', { name, exact: true }).click()
async function fits(page: Page, where: string) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  assert.ok(over <= 0, `${where} is ${over}px too wide`)
}

async function demo(ctx: BrowserContext, tag: string, url: string, restart: (page: Page) => Promise<Page>) {
  ctx.setDefaultTimeout(8000)
  let page = await ctx.newPage()
  wire(page)
  const shot = async (n: string) => { await fits(page, `${tag} ${n}`); await page.waitForTimeout(250); await page.screenshot({ path: `${shots}/${tag}-${n}.png` }) }
  await page.goto(url)
  if (tag === 'desktop') {
    await page.getByRole('heading', { name: 'Create your account' }).waitFor()
    await shot('0-account')
    await page.getByLabel('Name').fill('Asha')
    await page.getByLabel('New password', { exact: true }).fill('a long enough phrase')
    await page.getByLabel('New password again').fill('a long enough phrase')
    await page.getByRole('button', { name: 'Create account' }).click()
  }
  await page.getByRole('heading', { name: /Turn a conversation/ }).waitFor()
  await shot('1-home')
  await page.getByRole('button', { name: 'Collect a conversation' }).click()
  await page.getByRole('button', { name: 'Use the sample' }).click()
  await page.getByText('10 messages found').waitFor()
  await shot('2-collect')
  await page.getByRole('button', { name: 'Collect conversation' }).click()
  await page.getByRole('button', { name: 'Find tasks offline' }).click()
  await page.getByText('No AI model was used').waitFor()
  await page.getByRole('checkbox').nth(3).uncheck()
  await shot('3-hero')
  await page.getByRole('button', { name: 'Accept 3 tasks' }).click()

  await page.getByText('0 of 3 done').waitFor()
  await page.getByRole('button', { name: 'List', exact: true }).click()
  assert.equal(await page.locator('.list li').count(), 3)
  await shot('4-list')
  await page.getByRole('button', { name: 'Kanban' }).click()
  assert.equal(await page.locator('.kanban article').count(), 3)

  await page.locator('.kanban article .open').first().click()
  await page.getByRole('dialog').getByText(/We need to build flashcards/).waitFor()
  await shot('5-task')
  await page.getByRole('button', { name: 'Show in Atlas' }).click()
  await page.getByText(/came from message 2, said by Dev/).waitFor()
  assert.equal(await page.locator('.messages li.lit').count(), 1)
  assert.equal(await page.locator('.messages li.tied').count(), 3)
  await shot('6-atlas')

  await page.locator('[data-task]:visible[aria-pressed=true]').first().click()
  await app(page, 'Board')
  await page.locator('.kanban article').first().getByRole('button', { name: / to Done$/ }).click()
  await page.getByText('1 of 3 done', { exact: true }).waitFor()
  await shot('7-kanban')
  await page.waitForTimeout(500)

  page = await restart(page)
  await page.getByText('1 of 3 done', { exact: true }).waitFor()
  assert.equal(await page.locator('.kanban section[data-status=done] article').count(), 1, 'resumed on the Kanban view with the work kept')

  await page.getByRole('button', { name: 'History' }).click()
  const history = await page.locator('.history li').allInnerTexts()
  await app(page, 'Copies')
  if (tag === 'phone') await page.getByLabel(/Password for the copy/).fill('three plain words')
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /^Save a (protected )?copy$/ }).click()])
  assert.equal(dl.suggestedFilename(), 'malayalam-study-app.gproj.json')
  const file = await dl.path()
  await app(page, 'Workspace')
  await shot('7-workspace')
  await page.getByLabel('New workspace name').fill('Clean')
  await page.getByRole('button', { name: 'Create and switch' }).click()
  await page.getByRole('heading', { name: 'Clean', level: 1 }).waitFor()
  await app(page, 'Copies')
  await page.getByText('There is no project in this workspace yet.').waitFor()
  await page.locator('input[type=file]').setInputFiles({ name: dl.suggestedFilename(), mimeType: 'application/json', buffer: readFileSync(file) })
  if (tag === 'phone') {
    await page.getByRole('heading', { name: 'This copy is protected' }).waitFor()
    await page.getByLabel('Password', { exact: true }).fill('three plain words')
    await page.getByRole('button', { name: 'Open copy' }).click()
  }
  await page.getByRole('button', { name: 'Restore project' }).click()
  await page.getByText('is restored and matches the copy').waitFor()
  assert.equal(await page.locator('.agrees [data-ok=true]').count(), 3)
  await shot('8-restored')
  await page.getByRole('button', { name: 'Open the board' }).click()
  await page.getByText('1 of 3 done', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'History' }).click()
  assert.deepEqual(await page.locator('.history li').allInnerTexts(), history, 'history agrees on screen')
  await shot('9-history')
  await app(page, 'Atlas')
  await page.locator('[data-task]:visible').first().click()
  await page.getByText(/came from message 2, said by Dev/).waitFor()
  await more(page, shot)
  console.log(`ok ${tag}`)
  return page
}

/** Notes, plan reviews, Pulse, and taking a task off the board. */
async function more(page: Page, shot: (n: string) => Promise<void>) {
  const said = (t: string | RegExp) => page.getByText(t).first().waitFor()
  await page.getByRole('button', { name: 'Add a conversation or note' }).click()
  await page.getByRole('button', { name: 'Note', exact: true }).click()
  await page.getByLabel('Name', { exact: false }).first().fill('Lesson ideas')
  await page.getByRole('textbox', { name: 'Note', exact: true }).fill('We need to print the word cards\nMaybe add songs later\nShould we invite a teacher to check?\nWe need to print the word cards again')
  await shot('10-note')
  await page.getByRole('button', { name: 'Save note' }).click()
  await page.getByRole('heading', { name: 'Lesson ideas' }).waitFor()
  await page.getByRole('button', { name: 'Use: Maybe add songs later' }).click()
  await page.getByLabel('Title of the new task').fill('Add songs')
  await shot('11-use')
  await page.getByRole('button', { name: 'Make a task' }).click()
  await said(/“Add songs” came from line 2 of “Lesson ideas”/)
  await page.getByRole('button', { name: 'Use: Should we invite' }).click()
  await page.getByLabel('Existing task').selectOption({ label: 'Add songs' })
  await page.getByRole('button', { name: 'Tie it' }).click()
  await said('Task tied to these words.')
  assert.equal(await page.locator('.messages li.lit').count(), 2)
  await page.getByRole('button', { name: 'Edit note' }).click()
  await page.getByRole('dialog').getByRole('textbox', { name: 'Note', exact: true }).fill('We need to print the word cards\nShould we invite a teacher to check?\nWe need to print the word cards again')
  await page.getByRole('button', { name: 'Save note' }).click()
  await said(/which then said “Maybe add songs later”/)
  await shot('12-atlas-note')

  // Two reviewers disagree with a pasted plan, and only the approved points change it.
  await app(page, 'HERO')
  await page.getByLabel('Plan from').selectOption({ label: 'Lesson ideas (note)' })
  await page.getByLabel('Planner’s name').fill('Planner one')
  await page.getByLabel('Assistant’s reply').fill(JSON.stringify({ goal: 'Print cards', tasks: [{ title: 'Print the word cards', source: 1 }, { title: 'Print word cards', source: 3 }, { title: 'Hire a designer', source: null }] }))
  await page.getByRole('button', { name: 'Preview this plan' }).click()
  await said(/Planned by Planner one/)
  await page.getByRole('button', { name: 'Run the checks' }).click()
  await said(/Disagrees on/)
  await page.getByText('Get a second opinion').click()
  await page.getByLabel('Reviewer’s name').fill('Reviewer two')
  await page.getByLabel('Reviewer’s reply').fill(JSON.stringify({ findings: [{ task: 'T1', verdict: 'change', title: 'Print twenty word cards', source: 1, reason: 'A number makes it checkable.' }, { task: 'T3', verdict: 'agree', reason: 'Useful.' }, { task: null, verdict: 'add', title: 'Invite a teacher to check', source: 2, reason: 'The note asks for it.' }] }))
  await page.getByRole('button', { name: 'Add this review' }).click()
  const two = page.locator('.review').filter({ hasText: 'Reviewer two' }), checks = page.locator('.review').filter({ hasText: 'Offline checks' })
  await two.waitFor()
  await shot('13-reviews')
  await two.getByRole('checkbox').first().check()
  await two.getByRole('checkbox').nth(1).check()
  await two.getByRole('button', { name: 'Approve 2 selected' }).click()
  await said('2 changes made to the plan.')
  await checks.getByRole('checkbox', { name: /Leave out Hire a designer/ }).check()
  await checks.getByRole('button', { name: 'Approve 1 selected' }).click()
  await said('Left out after review')
  await shot('14-settled')
  await page.getByRole('button', { name: /^Accept \d tasks?$/ }).click()
  await page.getByText(/of \d done/).first().waitFor()
  assert.ok(await page.getByText('Print twenty word cards').count(), 'the reworded task reached the board')
  assert.equal(await page.locator('.kanban, .list').getByText('Hire a designer').count(), 0)

  // Pulse runs once, can be undone, and can be stopped.
  await page.getByRole('button', { name: 'Pulse' }).click()
  await page.getByLabel('When this is done').selectOption({ label: 'Print twenty word cards' })
  await page.getByLabel('Add this task').fill('Cut out the cards')
  await page.getByRole('button', { name: 'Turn on this rule' }).click()
  await said('ran 0 of 1 time')
  await page.getByRole('button', { name: 'List', exact: true }).click()
  await page.getByRole('button', { name: 'Mark Print twenty word cards done' }).click()
  await said('Completed, and Pulse added 1 task.')
  await page.locator('.list').getByText('Cut out the cards').waitFor()
  await page.getByRole('button', { name: 'Reopen Print twenty word cards' }).click()
  await page.getByRole('button', { name: 'Mark Print twenty word cards done' }).click()
  await said(/^Completed\. /)
  assert.equal(await page.locator('.list').getByText('Cut out the cards').count(), 1, 'the rule ran only once')
  await page.getByRole('button', { name: 'Pulse' }).click()
  await page.getByLabel('Add this task').fill('Write down what we learned')
  await page.getByLabel('Runs at most').selectOption('20')
  await page.getByRole('button', { name: 'Turn on this rule' }).click()
  await said('ran 0 of 20 times')
  await shot('15-pulse')
  await page.getByRole('button', { name: 'Undo adding Cut out the cards' }).click()
  await page.getByText('Undone', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Stop all' }).click()
  await said(/^Off: ran 0 of 20/)
  await page.getByRole('button', { name: 'List', exact: true }).click()
  await page.getByRole('button', { name: 'Mark Add songs done' }).click()
  await said(/^Completed\. /)
  assert.equal(await page.locator('.list').getByText('Write down what we learned').count(), 0, 'a stopped rule does nothing')

  await page.locator('.list').getByRole('button', { name: /^Add songs/ }).first().click()
  await page.getByRole('button', { name: 'Remove this task' }).click()
  await page.getByText(/Removed tasks/).click()
  assert.equal(await page.locator('.list').getByText('Add songs').count(), 0)
  await shot('16-removed')
  await page.getByRole('button', { name: 'Bring back Add songs' }).click()
  await page.locator('.list .title').getByText('Add songs').waitFor()
}

const desktop = { viewport: { width: 1280, height: 800 }, acceptDownloads: true, colorScheme: 'dark' as const }
const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, acceptDownloads: true, colorScheme: 'light' as const }
const browser: Browser = await chromium.launch({ executablePath: process.env.CHROME })
const dir = mkdtempSync(join(tmpdir(), 'genesis-e2e-'))
const cleanup: (() => unknown)[] = [() => rmSync(dir, { recursive: true, force: true })]
try {
  if (part !== 'phone') {
  // Server edition: the server is killed outright, the page says so, and it reconnects by itself.
  let server = await startServer(join(dir, 'desktop'))
  const ctx = await browser.newContext(desktop)
  await demo(ctx, 'desktop', URL_SERVER, async page => {
    await stopServer(server, 'SIGKILL')
    await page.locator('.kanban article').first().getByRole('button', { name: / to Done$/ }).click()
    await page.getByText('Genesis stopped.').waitFor()
    await page.screenshot({ path: `${shots}/desktop-offline.png` })
    server = await startServer(join(dir, 'desktop'))
    await page.getByText('Reconnected').waitFor()
    await page.close()
    const next = await ctx.newPage()
    wire(next)
    await next.goto(URL_SERVER)
    return next
  })
  // Two apps side by side: arrange them, restart, and find the same arrangement.
  let owner = ctx.pages().at(-1)!
  const pane = (n: string) => owner.getByRole('region', { name: n, exact: true })
  await owner.getByLabel('Open beside').selectOption('atlas')
  await pane('Atlas').locator('[data-task]:visible', { hasText: 'Add songs' }).first().click()
  await pane('Board').locator('[data-chosen] .title', { hasText: 'Add songs' }).waitFor()
  assert.equal(await owner.getByRole('dialog').count(), 0, 'choosing a task in Atlas does not cover it')
  await owner.screenshot({ path: `${shots}/desktop-17-split.png` })
  await pane('Board').locator('.open', { hasText: 'Add songs' }).click()
  await owner.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
  const order = () => owner.getByRole('region').evaluateAll(els => els.map(e => e.getAttribute('aria-label')))
  assert.deepEqual(await order(), ['Board', 'Atlas'])
  await owner.getByRole('button', { name: 'Move Atlas to the left' }).click()
  assert.deepEqual(await order(), ['Atlas', 'Board'])
  const bar = () => owner.getByRole('separator')
  await bar().press('ArrowRight')
  const at = (await bar().boundingBox())!
  await owner.mouse.move(at.x + 8, at.y + 200); await owner.mouse.down(); await owner.mouse.move(at.x + 90, at.y + 200, { steps: 4 }); await owner.mouse.up()
  const split = await bar().getAttribute('aria-valuenow')
  assert.ok(Number(split) > 58, `dragged to ${split}`)
  await fits(owner, 'side by side')
  await owner.waitForTimeout(600)
  await owner.close()
  await stopServer(server, 'SIGTERM')
  server = await startServer(join(dir, 'desktop'))
  owner = await ctx.newPage()
  wire(owner)
  await owner.goto(URL_SERVER)
  await pane('Board').waitFor()
  assert.deepEqual([await order(), await bar().getAttribute('aria-valuenow')], [['Atlas', 'Board'], split], 'the arrangement is back after a restart')
  await owner.screenshot({ path: `${shots}/desktop-18-split-restored.png` })
  await owner.setViewportSize({ width: 800, height: 800 })
  await owner.getByRole('separator').waitFor({ state: 'detached' })
  await fits(owner, 'narrowed')
  await owner.setViewportSize(desktop.viewport)
  await pane('Board').waitFor()
  await owner.getByRole('button', { name: 'Close Atlas' }).click()
  await owner.getByRole('button', { name: 'Close', exact: true }).click({ timeout: 2000 }).catch(() => {})
  console.log('ok side by side')
  // A second person joins as a reviewer from another browser, sees the work, and cannot change it.
  await app(owner, 'Workspace')
  await owner.getByLabel('Role for the invitation').selectOption('reviewer')
  await owner.getByRole('button', { name: 'Make an invitation' }).click()
  const code = await owner.locator('.bigcode').innerText()
  const ctx2 = await browser.newContext({ ...desktop, colorScheme: 'light' })
  ctx2.setDefaultTimeout(8000)
  const guest = await ctx2.newPage()
  wire(guest)
  await guest.goto(URL_SERVER)
  await guest.getByRole('button', { name: 'I have an invitation' }).click()
  await guest.getByLabel('Code').fill(code)
  await guest.getByLabel('Name').fill('Ravi')
  await guest.getByLabel('New password', { exact: true }).fill('a different phrase')
  await guest.getByLabel('New password again').fill('a different phrase')
  await guest.getByRole('button', { name: 'Join' }).click()
  await guest.getByRole('button', { name: /Open the board/ }).click()
  await guest.getByText('You can read here but not change anything.').waitFor()
  assert.equal(await guest.getByLabel('New task').count(), 0)
  assert.equal(await guest.locator('.tick:enabled').count(), 0)
  // A reviewer can give an opinion on the plan, and only the owner can act on it.
  await app(guest, 'HERO')
  await guest.getByLabel('Plan from').selectOption({ index: 0 })
  await guest.getByLabel('Reason').fill('Someone has to try it.')
  await guest.getByLabel('Task to add').fill('Test it with one learner')
  await guest.getByRole('button', { name: 'Record my point' }).click()
  await guest.locator('.review').filter({ hasText: 'Ravi' }).getByText('Test it with one learner').waitFor()
  assert.equal(await guest.locator('.review input[type=checkbox]').count(), 0)
  assert.equal(await guest.getByRole('button', { name: 'Make a different plan' }).count(), 0)
  await fits(guest, 'reviewer')
  await guest.screenshot({ path: `${shots}/desktop-reviewer.png` })
  await app(guest, 'Copies')
  await guest.getByText('An owner has not allowed you to take copies').waitFor()
  // The owner removes them, and their next step is refused.
  await app(owner, 'Home')
  await app(owner, 'Workspace')
  await owner.getByRole('button', { name: 'Remove Ravi' }).waitFor()
  await owner.screenshot({ path: `${shots}/desktop-people.png`, fullPage: true })
  await owner.getByRole('button', { name: 'Remove Ravi' }).click()
  await owner.getByText('Ravi no longer has access.').waitFor()
  await app(guest, 'Home')
  await guest.getByRole('button', { name: /Open the board/ }).click()
  await guest.evaluate(() => dispatchEvent(new Event('focus')))
  await guest.getByRole('button', { name: 'Collect a conversation' }).waitFor()
  assert.equal(await guest.getByText('Malayalam study app').count(), 0, 'a removed person sees nothing')
  await ctx2.close()
  await owner.getByRole('button', { name: 'Sign out', exact: true }).click()
  await owner.getByRole('heading', { name: 'Sign in to Genesis' }).waitFor()
  console.log('ok people')
  await ctx.close()
  await stopServer(server, 'SIGTERM')
  }

  if (part !== 'desktop') {
  // Browser edition: the whole browser closes and opens again on the same storage.
  const page = readFileSync('dist/browser/index.html')
  const http = createServer((_q, r) => { r.setHeader('Content-Type', 'text/html'); r.end(page) }).listen(4198, '127.0.0.1')
  cleanup.push(() => { http.close(); http.closeAllConnections() })
  await browser.close()
  const open = () => chromium.launchPersistentContext(join(dir, 'phone'), { ...phone, executablePath: process.env.CHROME })
  let pctx = kept = await open()
  await demo(pctx, 'phone', 'http://localhost:4198', async () => {
    await pctx.close()
    pctx = kept = await open()
    const next = await pctx.newPage()
    wire(next)
    await next.goto('http://localhost:4198')
    return next
  })
  await pctx.close()
  }
  assert.deepEqual(errors, [], 'no errors in the browser console')
  console.log(`The whole loop works on ${part ?? 'both editions'}`)
} catch (e) {
  for (const [i, pg] of [...browser.contexts(), ...(kept ? [kept] : [])].flatMap(c => c.pages()).entries()) await pg.screenshot({ path: `${shots}/failed-${part ?? ''}${i}.png` }).catch(() => {})
  throw e
} finally { running?.removeAllListeners('exit'); running?.kill(); await browser.close().catch(() => {}); for (const f of cleanup) f() }
