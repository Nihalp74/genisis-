import { DAY, RESIDENTS, type Place, type Town } from '@genesis/cosmos'

const SPOT: Record<Exclude<Place, 'home'>, [number, number]> = { school: [118, 150], workshop: [300, 118], library: [520, 150], square: [318, 250] }
const HOUSE = (i: number): [number, number] => [70 + i * 104, 336]
const NAMES: Record<Exclude<Place, 'home'>, string> = { school: 'School', workshop: 'Workshop', library: 'Library', square: 'Square' }

/** Where to draw each person. Who waits at the library stands in line outside, so the queue can be seen. */
function spots(t: Town): [number, number][] {
  const used = new Map<string, number>()
  return t.people.map((p, i) => {
    const r = RESIDENTS[i]!, key = p.place === 'home' ? `h${r.house}` : p.place, n = used.get(key) ?? 0
    const line = t.queue.indexOf(i)
    if (line >= 0) return [452 - line * 24, 204]
    if (t.desk?.who === i) return [486, 178]
    used.set(key, n + 1)
    if (p.place === 'home') { const [x, y] = HOUSE(r.house); return [x - 13 + n * 26, y + 6] }
    const [x, y] = SPOT[p.place]
    if (p.place === 'library' && r.job === 'librarian') return [512, 178]
    const row = Math.floor(n / 4)
    return [x - 36 + (n % 4) * 24 + (p.place === 'library' ? 26 : 0), y + 10 + row * 24]
  })
}
const Building = ({ x, y, w, h, name, lit }: { x: number; y: number; w: number; h: number; name: string; lit: boolean }) => (
  <g class={`building${lit ? ' lit' : ''}`}>
    <path d={`M${x - w / 2 - 8} ${y - h / 2}L${x} ${y - h / 2 - 26}L${x + w / 2 + 8} ${y - h / 2}Z`} class="roof" />
    <rect x={x - w / 2} y={y - h / 2} width={w} height={h} rx="3" />
    {[-1, 0, 1].map(k => <rect key={k} class="window" x={x + k * w / 3.4 - 8} y={y - h / 2 + 9} width="16" height="13" rx="2" />)}
    <text x={x} y={y - h / 2 - 33}>{name}</text>
  </g>
)

/** The town from above. The list of people beside it says the same in words. */
export function Scene({ town, closeHour }: { town: Town; closeHour: number }) {
  const now = town.step % DAY, dark = now < 24 || now >= 80 ? 1 : now < 32 ? (32 - now) / 8 : now >= 72 ? (now - 72) / 8 : 0
  const open = now >= 40 && now < closeHour * 4, at = spots(town)
  const has = (p: Place) => town.people.some(x => x.place === p)
  return (
    <svg class="scene" viewBox="0 0 660 380" role="img" aria-label={`The town. The library is ${open ? `open, with ${town.queue.length} waiting` : 'closed'}.`}>
      <rect class="land" width="660" height="380" rx="14" />
      <rect class="night" width="660" height="380" rx="14" style={{ opacity: dark * .72 }} />
      <path class="road" d="M40 372H620M118 196V292M300 164V240M520 206V292M118 292H590M318 292V318M70 292V318M174 292V318M278 292V318M382 292V318M486 292V318M590 292V318" />
      <circle class="square" cx="318" cy="262" r="40" /><text x="318" y="216">{NAMES.square}</text>
      <Building x={118} y={158} w={116} h={76} name={NAMES.school} lit={has('school')} />
      <Building x={300} y={126} w={116} h={76} name={NAMES.workshop} lit={has('workshop')} />
      <Building x={530} y={158} w={136} h={88} name={`${NAMES.library}, ${open ? 'open' : 'closed'}`} lit={open} />
      {Array.from({ length: 6 }, (_, i) => { const [x, y] = HOUSE(i), awake = town.people.some((p, k) => RESIDENTS[k]!.house === i && p.place === 'home' && p.doing !== 'asleep'); return <g key={i} class={`building${awake && dark > .3 ? ' lit' : ''}`}><path class="roof" d={`M${x - 34} ${y - 14}L${x} ${y - 36}L${x + 34} ${y - 14}Z`} /><rect x={x - 29} y={y - 14} width="58" height="36" rx="3" /><rect class="window" x={x - 6} y={y - 11} width="12" height="7" rx="1.5" /></g> })}
      {RESIDENTS.map((r, i) => <g key={r.name} class={`person ${r.job}`} style={{ transform: `translate(${at[i]![0]}px, ${at[i]![1]}px)` }}><title>{`${r.name}, ${town.people[i]!.doing}`}</title><circle r="10.500" /><text y="4.500">{r.name[0]}</text></g>)}
    </svg>
  )
}
