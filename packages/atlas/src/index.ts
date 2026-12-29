import type { ConversationObject, Edge, Message, PlanItem, PlanObject, TaskObject } from '@genesis/contracts'

/** The path from a task back to the words it came from. */
export interface Trace {
  taskId: string
  plan: { id: string; origin: PlanObject['data']['origin']; item: PlanItem } | null
  source: { conversation: string; conversationTitle: string; version: number; message: Message; position: number } | null
}

export function traceTask(taskId: string, edges: Iterable<Edge>, plans: PlanObject[], conversations: ConversationObject[]): Trace {
  const t: Trace = { taskId, plan: null, source: null }
  for (const e of edges) {
    if (e.from !== taskId) continue
    if (e.type === 'accepted_from') {
      const p = plans.find(x => x.id === e.to)
      const item = p?.data.items.find(i => i.id === e.locator)
      if (p && item) t.plan = { id: p.id, origin: p.data.origin, item }
    } else if (e.type === 'derived_from') {
      const c = conversations.find(x => x.id === e.to)
      const position = c?.data.messages.findIndex(m => m.id === e.locator) ?? -1
      const message = c?.data.messages[position]
      if (c && message) t.source = { conversation: c.id, conversationTitle: c.data.title, version: e.toVersion, message, position: position + 1 }
    }
  }
  return t
}

export const traceAll = (tasks: TaskObject[], edges: Iterable<Edge>, plans: PlanObject[], conversations: ConversationObject[]): Trace[] => {
  const all = [...edges]
  return tasks.map(t => traceTask(t.id, all, plans, conversations))
}
