import { GenesisError, LIMITS, passagesOf, text, type Finding, type PlanItem, type ReviewOrigin } from '@genesis/contracts'
import { cleanTitle, fresh, get, getSource, granted, label, next, person, put, sameVersion, type Ctx } from './commands.ts'
import { record } from './state.ts'

export type FindingDraft = Omit<Finding, 'id' | 'state'>

/** Records what a reviewer thinks of a plan. It changes nothing in the plan. */
export async function recordReview(c: Ctx, planId: string, origin: ReviewOrigin, author: string, drafts: FindingDraft[]): Promise<string> {
  const plan = get(c, planId, 'plan')
  granted(c, plan.data.conversationId)
  if (!drafts.length) throw new GenesisError('invalid', 'The review says nothing about the plan.')
  if (drafts.length > LIMITS.findings) throw new GenesisError('invalid', `A review can hold at most ${LIMITS.findings} findings.`)
  const source = getSource(c, plan.data.conversationId)
  const findings = drafts.map((d): Finding => {
    if (d.itemId !== null && !plan.data.items.some(i => i.id === d.itemId)) throw new GenesisError('not-found', 'The review names a task that is not in the plan.')
    if (d.passageId && !passagesOf(source).some(p => p.id === d.passageId)) throw new GenesisError('not-found', 'The review names words that are not in the source.')
    return { ...d, reason: text(d.reason, 'A reason', 500), ...(d.title !== undefined && { title: cleanTitle(d.title, 'A proposed title') }), id: c.env.id('find'), state: 'open' }
  })
  const review = fresh(c, c.env.id('rev'), 'review', { planId, planVersion: plan.version, origin, author: text(author, 'The reviewer’s name', 60), findings })
  const against = findings.filter(f => f.verdict !== 'agree').length
  await record(c.state, c.env, label(c.actor), 'review.recorded', `${review.data.author} reviewed the plan and ${against ? `disagreed on ${against} ${against === 1 ? 'point' : 'points'}` : 'agreed'}`, [
    put(review), { op: 'link', edge: { id: c.env.id('edge'), projectId: c.state.id, type: 'reviews', from: review.id, to: plan.id, toVersion: plan.version } },
  ])
  return review.id
}

/** Applies the findings a person chose and sets aside the ones they refused, as one step. */
export async function settleReview(c: Ctx, reviewId: string, reviewVersion: number, planVersion: number, choice: { approve: string[]; dismiss: string[] }): Promise<void> {
  person(c)
  const review = get(c, reviewId, 'review'), plan = get(c, review.data.planId, 'plan')
  sameVersion(review, reviewVersion)
  sameVersion(plan, planVersion)
  const source = getSource(c, plan.data.conversationId)
  const chosen = new Set([...choice.approve, ...choice.dismiss])
  if (!chosen.size || chosen.size !== choice.approve.length + choice.dismiss.length) throw new GenesisError('invalid', 'Choose each point once, to approve or to set aside.')
  const items: PlanItem[] = plan.data.items.map(i => ({ ...i })), touched = new Set<string>()
  const findings = review.data.findings.map(f => ({ ...f }))
  for (const id of chosen) {
    const f = findings.find(x => x.id === id)
    if (!f || f.verdict === 'agree') throw new GenesisError('not-found', 'That point is not in this review.')
    if (f.state !== 'open') throw new GenesisError('conflict', 'That point was already decided.')
    f.state = choice.approve.includes(id) ? 'approved' : 'dismissed'
    if (f.state === 'dismissed') continue
    if (f.verdict === 'add') {
      items.push({ id: c.env.id('item'), title: f.title!, messageId: f.passageId ?? null, quote: passagesOf(source).find(p => p.id === f.passageId)?.text ?? '', reason: f.reason, state: 'open' })
      continue
    }
    const item = items.find(i => i.id === f.itemId)!
    if (item.state !== 'open') throw new GenesisError('conflict', `“${item.title}” was already ${item.state}, so the plan can no longer change it.`)
    if (touched.has(item.id)) throw new GenesisError('conflict', `Two approved points disagree about “${item.title}”. Choose one.`)
    touched.add(item.id)
    if (f.verdict === 'drop') item.state = 'declined'
    else item.title = f.title!
  }
  if (items.length > LIMITS.planItems) throw new GenesisError('invalid', `A plan can hold at most ${LIMITS.planItems} tasks.`)
  const n = choice.approve.length
  await record(c.state, c.env, label(c.actor), 'review.settled', n ? `Approved ${n} ${n === 1 ? 'change' : 'changes'} from ${review.data.author}` : `Kept the plan as it was after ${review.data.author}’s review`, [
    put(next(c, review, { findings })), ...(n ? [put(next(c, plan, { items }))] : []),
  ])
}
