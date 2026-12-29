/**
 * COSMOS: one small town, simulated in fixed steps of fifteen minutes.
 * Everything is a whole number and every chance comes from the seed, so the same seed and the same
 * changes always give the same town, on any device. It describes this model and nothing else.
 */

/** Raised whenever a rule below changes, because old towns would then replay differently. */
export const MODEL = 1
export const STEP_MINUTES = 15
export const DAY = 96
export const WEEK = 7 * DAY
const at = (h: number, m = 0) => h * 4 + m / 15

export type Place = 'home' | 'school' | 'workshop' | 'library' | 'square'
export type Job = 'teacher' | 'student' | 'maker' | 'librarian' | 'retired'
export interface Resident { name: string; job: Job; house: number; /** Chance in 100 of wanting the library on a weekday. */ reads: number }
/** Twelve invented people. */
export const RESIDENTS: readonly Resident[] = [
  { name: 'Anju', job: 'teacher', house: 0, reads: 45 }, { name: 'Basil', job: 'teacher', house: 1, reads: 40 },
  { name: 'Chinnu', job: 'student', house: 0, reads: 65 }, { name: 'Dilip', job: 'student', house: 1, reads: 55 },
  { name: 'Esha', job: 'student', house: 2, reads: 70 }, { name: 'Farid', job: 'student', house: 3, reads: 50 },
  { name: 'Gita', job: 'maker', house: 2, reads: 50 }, { name: 'Hari', job: 'maker', house: 3, reads: 40 },
  { name: 'Isha', job: 'maker', house: 4, reads: 55 }, { name: 'Jose', job: 'librarian', house: 4, reads: 0 },
  { name: 'Kavya', job: 'librarian', house: 5, reads: 0 }, { name: 'Leela', job: 'retired', house: 5, reads: 75 },
]
const N = RESIDENTS.length
export const LIBRARY_OPENS = at(10)
export const USUAL_CLOSE = 18

/** Everything a person can change. Each is logged with the step it was made at. */
export interface TownInput { step: number; type: 'library-close'; hour: number }
export type Doing = 'asleep' | 'at home' | 'walking' | 'working' | 'learning' | 'waiting' | 'at the desk' | 'reading' | 'out'
export interface Person {
  place: Place; doing: Doing
  /** Today's wish to visit the library: when, and how long to read. -1 when there is none, or it is settled. */
  wants: number; reads: number
  out: number
  since: number; left: number
}
export interface DayRecord {
  day: number; closeHour: number
  /** People helped at the desk. */
  visits: number
  /** Wanted to come after closing time, so stayed away. */
  missed: number
  /** Came, but left without help: the wait was too long or the library closed. */
  turnedAway: number
  waitMinutes: number; longestQueue: number; openSteps: number; queueSum: number
  staffMinutes: number; deskMinutes: number; goods: number
}
export interface Town {
  step: number; closeHour: number
  people: Person[]; queue: number[]
  desk: { who: number; left: number } | null
  materials: number; goods: number; work: number
  /** Time spent near each other, for each pair. */
  bonds: number[]
  today: DayRecord; days: DayRecord[]
}

/** A whole number from 0 to n - 1. Named by what it decides, so one more draw somewhere never shifts the others. */
export function chance(seed: number, day: number, who: number, what: number, n: number): number {
  let h = (seed ^ 0x9e3779b9) >>> 0
  for (const v of [day, who, what]) { h = Math.imul(h ^ (v + 0x7f4a7c15), 0x85ebca6b) >>> 0; h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35) >>> 0; h ^= h >>> 16 }
  return (h >>> 0) % n
}
const WANTS = 1, WHEN = 2, READS = 3, OUT = 4, OUT_AT = 5, HELP = 6

const record = (day: number, closeHour: number): DayRecord => ({ day, closeHour, visits: 0, missed: 0, turnedAway: 0, waitMinutes: 0, longestQueue: 0, openSteps: 0, queueSum: 0, staffMinutes: 0, deskMinutes: 0, goods: 0 })
export function newTown(): Town {
  return {
    step: 0, closeHour: USUAL_CLOSE, queue: [], desk: null, materials: 12, goods: 0, work: 0, bonds: Array(N * (N - 1) / 2).fill(0), today: record(1, USUAL_CLOSE), days: [],
    people: RESIDENTS.map(() => ({ place: 'home', doing: 'asleep', wants: -1, reads: 0, out: -1, since: 0, left: 0 })),
  }
}
export const pair = (a: number, b: number): number => { const [x, y] = a < b ? [a, b] : [b, a]; return x * N - x * (x + 1) / 2 + (y - x - 1) }
export const dayOf = (step: number): number => Math.floor(step / DAY) + 1
export const isWeekend = (day: number): boolean => (day - 1) % 7 >= 5

/** Working or school hours, or null on a day off. Two librarians split the opening hours between them. */
function hours(who: number, day: number, closeHour: number): [number, number, Place] | null {
  const job = RESIDENTS[who]!.job
  if (job === 'librarian') { const close = at(closeHour), half = Math.floor((LIBRARY_OPENS + close) / 2); return who === 9 ? [LIBRARY_OPENS, half, 'library'] : [half, close, 'library'] }
  if (isWeekend(day)) return null
  return job === 'teacher' ? [at(8), at(15), 'school'] : job === 'student' ? [at(8, 30), at(14, 30), 'school'] : job === 'maker' ? [at(9), at(17), 'workshop'] : null
}

function wake(t: Town, seed: number, day: number): void {
  const close = at(t.closeHour)
  const wants = RESIDENTS.map((r, i) => {
    if (!r.reads) return false
    // The person they have spent most time with makes a visit a little more likely.
    let best = -1, most = 0
    for (let j = 0; j < N; j++) if (j !== i && t.bonds[pair(i, j)]! > most) { most = t.bonds[pair(i, j)]!; best = j }
    const nudge = best >= 0 && RESIDENTS[best]!.reads >= 60 ? 10 : 0
    return chance(seed, day, i, WANTS, 100) < r.reads + nudge + (isWeekend(day) ? 10 : 0)
  })
  t.people.forEach((p, i) => {
    const h = hours(i, day, t.closeHour), free = h && RESIDENTS[i]!.job !== 'librarian' ? h[1] + 1 : LIBRARY_OPENS
    p.wants = -1
    if (wants[i]) {
      const when = free + chance(seed, day, i, WHEN, Math.max(1, at(21) - free))
      if (when < close) p.wants = when; else t.today.missed++
    }
    p.reads = 2 + chance(seed, day, i, READS, 5)
    p.out = chance(seed, day, i, OUT, 100) < 35 ? Math.max(free, at(11)) + chance(seed, day, i, OUT_AT, 12) : -1
  })
  if ((day - 1) % 7 === 0) t.materials += 10
}

/** Moves the town on by one step. It changes the town it is given. */
export function step(t: Town, seed: number, inputs: readonly TownInput[]): void {
  const day = dayOf(t.step), now = t.step % DAY
  for (const x of inputs) if (x.step === t.step) t.closeHour = x.hour
  if (now === 0) { t.today = record(day, t.closeHour); wake(t, seed, day) }
  t.today.closeHour = t.closeHour
  const close = at(t.closeHour), open = now >= LIBRARY_OPENS && now < close
  const go = (p: Person, place: Place, doing: Doing) => { if (p.place !== place) { p.place = place; p.doing = 'walking'; p.since = t.step } else if (p.doing !== doing) { p.doing = doing; p.since = t.step } }

  // Closing time: whoever is still waiting goes home without help.
  if (!open) { t.today.turnedAway += t.queue.length; t.queue = []; if (t.desk) t.desk = null }
  if (t.desk && --t.desk.left <= 0) { const p = t.people[t.desk.who]!; p.doing = 'reading'; p.left = p.reads; p.since = t.step; t.desk = null }

  t.people.forEach((p, i) => {
    const h = hours(i, day, t.closeHour), busy = h && now >= h[0] && now < h[1]
    if (busy) { go(p, h[2], h[2] === 'school' && RESIDENTS[i]!.job === 'student' ? 'learning' : 'working'); return }
    if (t.queue.includes(i)) {
      p.doing = 'waiting'
      t.today.waitMinutes += STEP_MINUTES
      if (t.step - p.since >= 4) { t.queue = t.queue.filter(x => x !== i); t.today.turnedAway++; go(p, 'home', 'at home') }
      return
    }
    if (t.desk?.who === i) return
    if (p.doing === 'reading' && open && p.left-- > 0) return
    if (p.wants >= 0 && now >= p.wants) {
      if (!open) { p.wants = -1; t.today.missed++ }
      else if (p.place !== 'library') { go(p, 'library', 'waiting'); return }
      else { p.wants = -1; p.doing = 'waiting'; p.since = t.step; t.queue.push(i); return }
    }
    if (p.out >= 0 && now >= p.out && now < p.out + 6) { go(p, 'square', 'out'); return }
    go(p, 'home', now < at(6, 30) || now >= at(22, 30) ? 'asleep' : 'at home')
  })

  if (open) {
    if (!t.desk && t.queue.length) { const who = t.queue.shift()!; t.people[who]!.doing = 'at the desk'; t.desk = { who, left: 2 + chance(seed, day, who, HELP, 3) }; t.today.visits++ }
    t.today.openSteps++
    t.today.queueSum += t.queue.length
    t.today.longestQueue = Math.max(t.today.longestQueue, t.queue.length)
    t.today.staffMinutes += STEP_MINUTES
    if (t.desk) t.today.deskMinutes += STEP_MINUTES
  }
  t.people.forEach((p, i) => { if (p.place === 'workshop' && p.doing === 'working' && RESIDENTS[i]!.job === 'maker' && t.materials > 0 && ++t.work >= 40) { t.work = 0; t.materials--; t.goods++; t.today.goods++ } })
  for (let a = 0; a < N; a++) for (let b = a + 1; b < N; b++) { const p = t.people[a]!, q = t.people[b]!; if (p.place === q.place && p.place !== 'home' && p.doing !== 'walking' && q.doing !== 'walking') { const k = pair(a, b); t.bonds[k] = Math.min(10_000, t.bonds[k]! + 1) } }
  t.step++
  if (t.step % DAY === 0) t.days.push(t.today)
}

export function run(t: Town, seed: number, inputs: readonly TownInput[], steps: number): Town {
  const next = structuredClone(t)
  for (let i = 0; i < steps; i++) step(next, seed, inputs)
  return next
}
/** The town as it was at a step, rebuilt from the seed and the log alone. */
export const replayTo = (seed: number, inputs: readonly TownInput[], to: number): Town => run(newTown(), seed, inputs, to)

export interface Measures { visits: number; missed: number; turnedAway: number; averageQueue: number; longestQueue: number; waitPerVisit: number; staffHours: number; deskShare: number }
/** Sums the days given. Rounded, so the same days always read the same. */
export function measure(days: readonly DayRecord[]): Measures {
  const sum = (f: (d: DayRecord) => number) => days.reduce((n, d) => n + f(d), 0), r = (n: number, k: number) => Math.round(n * k) / k
  const visits = sum(d => d.visits), staff = sum(d => d.staffMinutes)
  return {
    visits, missed: sum(d => d.missed), turnedAway: sum(d => d.turnedAway), averageQueue: r(sum(d => d.queueSum) / Math.max(1, sum(d => d.openSteps)), 100),
    longestQueue: Math.max(0, ...days.map(d => d.longestQueue)), waitPerVisit: r(sum(d => d.waitMinutes) / Math.max(1, visits), 10), staffHours: r(staff / 60, 10), deskShare: Math.round(sum(d => d.deskMinutes) / Math.max(1, staff) * 100),
  }
}
export interface Trial { seed: number; same: Measures; longer: Measures }
/** For each seed: live to the fork, then live the following days twice, once as before and once with longer hours. */
export function compare(seeds: readonly number[], hour: number, forkDay = 7, days = 7): Trial[] {
  return seeds.map(seed => {
    const fork = replayTo(seed, [], forkDay * DAY), change: TownInput[] = [{ step: fork.step, type: 'library-close', hour }]
    const after = (t: Town) => measure(t.days.slice(forkDay))
    return { seed, same: after(run(fork, seed, [], days * DAY)), longer: after(run(fork, seed, change, days * DAY)) }
  })
}

/** What the numbers rest on. Shown next to every result. */
export const ASSUMPTIONS: readonly string[] = [
  'Twelve invented people. Nobody here stands for a real person or place.',
  'On a weekday each person has a fixed chance of wanting the library, from 40 to 75 in 100. On weekends it is 10 higher.',
  'After work or school they pick a time at random up to 21:00. If the library is closed then, they stay away.',
  'One desk helps one person at a time, for 30 to 60 minutes. People leave after waiting an hour.',
  'Two librarians split the opening hours. Longer hours mean longer shifts, with nobody extra.',
  'Longer hours do not make anyone want the library more often.',
  'Both branches use the same chances, so the difference comes from the hours and what follows from them.',
]
