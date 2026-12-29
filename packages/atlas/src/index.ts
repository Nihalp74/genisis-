import { passagesOf, type Edge, type Passage, type PlanItem, type PlanObject, type SourceObject, type TaskObject } from '@genesis/contracts'

export interface Origin {
  id: string; kind: SourceObject['kind']; title: string
  /** The version that was read, and the words as they were then. */
  version: number; passage: Passage; position: number
  /** True when those words are no longer in the source. */
  gone: boolean
}
/** The path from a task back to the words it came from. */
export interface Trace {
  taskId: string
  plan: { id: string; origin: PlanObject['data']['origin']; item: PlanItem } | null
  source: Origin | null
  /** Words a person tied to the task later. */
  links: Origin[]
}
export type SourceReader = (id: string, version?: number) => SourceObject | undefined

export function traceTask(taskId: string, edges: Iterable<Edge>, plans: PlanObject[], read: SourceReader): Trace {
  const t: Trace = { taskId, plan: null, source: null, links: [] }
  const origin = (e: Edge): Origin | null => {
    const then = read(e.to, e.toVersion), now = read(e.to)
    if (!then || !now) return null
    const position = passagesOf(then).findIndex(p => p.id === e.locator), passage = passagesOf(then)[position]
    return passage ? { id: now.id, kind: now.kind, title: now.data.title, version: e.toVersion, passage, position: position + 1, gone: !passagesOf(now).some(p => p.id === e.locator) } : null
  }
  for (const e of edges) {
    if (e.from !== taskId) continue
    if (e.type === 'accepted_from') {
      const p = plans.find(x => x.id === e.to), item = p?.data.items.find(i => i.id === e.locator)
      if (p && item) t.plan = { id: p.id, origin: p.data.origin, item }
    } else if (e.type === 'derived_from') t.source = origin(e)
    else if (e.type === 'linked_to') { const o = origin(e); if (o) t.links.push(o) }
  }
  return t
}
export const traceAll = (tasks: TaskObject[], edges: Iterable<Edge>, plans: PlanObject[], read: SourceReader): Trace[] => {
  const all = [...edges]
  return tasks.map(t => traceTask(t.id, all, plans, read))
}
