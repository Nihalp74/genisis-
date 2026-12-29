import type { Passage } from '@genesis/contracts'

/**
 * The offline planner. It is a short list of text rules, not a model, and the interface says so.
 * It finds sentences that state work to do, and shows which wording it matched.
 */
export interface Draft { goal: string; items: { title: string; messageId: string | null; quote: string; reason: string }[] }

const MAX_ITEMS = 12
const LEAD = /^(?:(?:so|and|but|ok|okay|yes|yeah|right|then|also|first|next|finally|plus|great|agreed)\b[,.:]?\s+)+/i
export const REFUSAL = /\b(?:not|never|don['’]t|do not|shouldn['’]t|won['’]t|can['’]t|cannot|no need|instead of|rather than)\b/i
const VERBS = 'add|arrange|ask|book|build|call|check|choose|collect|compare|create|design|draft|draw|find|finish|fix|gather|improve|install|list|make|measure|order|organise|organize|pick|plan|prepare|publish|record|remove|rename|review|schedule|send|set up|share|sketch|test|translate|update|write'
const RULES: { test: RegExp; reason: string }[] = [
  { test: /^(?:we|i|you)(?:['’]ll| will)? (?:need|have|ought) to (.+)$/i, reason: 'Says something needs to be done' },
  { test: /^(?:we|i|you) (?:should|must) (.+)$/i, reason: 'Says something should be done' },
  { test: /^let['’]?s (.+)$/i, reason: 'Suggests doing something together' },
  { test: /^(?:to-?do|task|action)\s*[:-]\s*(.+)$/i, reason: 'Is marked as a task' },
  { test: /^(?:i|we)['’]ll (.+)$/i, reason: 'Promises to do something' },
  { test: new RegExp(`^(?:please )?((?:${VERBS})\\b .+)$`, 'i'), reason: 'Is written as an instruction' },
]
const GOAL = /\b(?:i|we) (?:want|would like|['’]d like|hope|plan) to (.+)$/i

function sentences(text: string): string[] {
  return text.split(/(?<=[.!?。])\s+|\n+/).map(s => s.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim()).filter(Boolean)
}
function title(s: string): string {
  // Keep the action, drop the explanation that follows it.
  const t = s.replace(/[,;] (?:so|because|since|which)\b.*$/i, '').replace(/[.!…\s]+$/, '').trim()
  const cut = t.length <= 90 ? t : `${t.slice(0, 90).replace(/\s+\S*$/, '')}…`
  return cut.charAt(0).toUpperCase() + cut.slice(1)
}

export function planFromRules(messages: Passage[]): Draft {
  const items: Draft['items'] = []
  const seen = new Set<string>()
  let goal = ''
  for (const m of messages) {
    for (const sentence of sentences(m.text)) {
      const s = sentence.replace(LEAD, '')
      if (!goal && GOAL.test(s)) goal = title(sentence)
      if (s.endsWith('?') || GOAL.test(s)) continue
      for (const r of RULES) {
        const hit = r.test.exec(s)?.[1]
        if (!hit) continue
        if (REFUSAL.test(s.split(/[,;]/)[0] ?? s)) break
        const t = title(hit)
        const key = t.toLowerCase()
        if (t.length > 3 && !seen.has(key)) { seen.add(key); items.push({ title: t, messageId: m.id, quote: sentence, reason: r.reason }) }
        break
      }
      if (items.length >= MAX_ITEMS) return { goal, items }
    }
  }
  return { goal, items }
}
