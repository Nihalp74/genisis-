import { type Passage, type PlanItem, type Verdict } from '@genesis/contracts'
import { REFUSAL, planFromRules, type Draft } from './rules.ts'

export interface CheckFinding { itemId: string | null; verdict: Verdict; title?: string; passageId?: string; reason: string }
export const CHECKER = 'Offline checks'

const words = (s: string) => new Set((s.toLowerCase().match(/[\p{L}\p{M}\p{N}]{3,}/gu) ?? []).map(w => w.replace(/(?:ing|ed|es|s)$/, '')))
const shared = (a: Set<string>, b: Set<string>) => [...a].filter(x => b.has(x)).length

/**
 * The offline reviewer. It compares a plan with its source by four fixed rules and says which one it used.
 * It cannot judge whether a plan is wise.
 */
export function checkPlan(items: PlanItem[], passages: Passage[]): CheckFinding[] {
  const out: CheckFinding[] = []
  const open = items.filter(i => i.state === 'open')
  open.forEach((item, n) => {
    const mine = words(item.title), source = passages.find(p => p.id === item.messageId)
    const twin = open.slice(0, n).find(o => { const w = words(o.title), both = shared(mine, w); return both > 0 && both / (mine.size + w.size - both) >= 0.7 })
    const say = (verdict: Verdict, reason: string) => out.push({ itemId: item.id, verdict, reason, ...(source && { passageId: source.id }) })
    if (twin) say('drop', `It repeats “${twin.title}”.`.slice(0, 500))
    else if (!source) say('drop', 'No message or note is named as its source.')
    else if (!shared(mine, words(source.text))) say('drop', 'It shares no words with the source it names.')
    else if (REFUSAL.test(item.quote || source.text) && !planFromRules([{ ...source, text: item.quote || source.text }]).items.length) say('drop', 'The source it names says not to do something.')
    else say('agree', 'Its words match its source.')
  })
  const used = new Set(items.map(i => i.messageId))
  const missed: Draft['items'] = planFromRules(passages).items.filter(i => !used.has(i.messageId))
  for (const m of missed) out.push({ itemId: null, verdict: 'add', title: m.title, ...(m.messageId && { passageId: m.messageId }), reason: `The plan leaves this out. The source ${m.reason.charAt(0).toLowerCase()}${m.reason.slice(1)}.` })
  return out
}
