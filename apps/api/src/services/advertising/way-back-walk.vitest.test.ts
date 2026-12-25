/**
 * Every small case of the walk, not a sample: up to five wishes out of three numbers, each taken, refused, not sent or stopped by
 * the person; the stop between any two of them; the bid from before known or not; ended by an engine, a person or the clock; the
 * campaign closed, the connection off or ads halted when it ends. The expected answers are found the other way round: a pile of
 * wishes that grows forward in time, while the walk goes back over the lines. Pure.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../db.js', () => ({ default: {} }))
const { TIMES_ASKED, afterRefusal, fellAway } = await import('./way-back-walk.js')
const { typedLine, withoutTheStops } = await import('./refused-wish.js')
type Line = import('./way-back-walk.js').BidLine

const NUMBERS = [60, 72, 96] as const, LOW = 2, BEFORE = 35, REFUSED = 'HTTP 400 INVALID_ARGUMENT bid'
type Fate = 'taken' | 'refused' | 'not sent' | 'stopped'
const FATES: readonly Fate[] = ['taken', 'refused', 'not sent', 'stopped']
interface Wish { cents: number; fate: Fate }
/** Wishes [from, to) are set while the stop is on: kept in the log, never a line of their own. `back`: what became of its way back when another line or stop came after it. */
interface Stop { from: number; to: number; back: 'not sent' | 'taken' }
interface Case { wishes: Wish[]; stops: Stop[]; before: number | null; had: number | null }
interface End { who: string; payload: object; closed: string | null }

/** WALK_ALL=1: also each of the 3.8 million cases with five wishes (a minute and a half); else every fiftieth of those. */
const ALL = process.env.WALK_ALL === '1'
let clock = 0
const row = (l: { actor: string; cents: number; previous: number | null; state: string; error?: string; payload: object }): Line =>
  typedLine({ id: `l${String(clock).padStart(4, '0')}`, actor: l.actor, state: l.state, intendedValue: String(l.cents), previousValue: l.previous == null ? null : String(l.previous), lastError: l.error ?? null, createdAt: new Date(++clock) }, l.payload, null)!
const STATE: Record<Fate, { state: string; error?: string }> = { taken: { state: 'APPLIED' }, refused: { state: 'FAILED', error: REFUSED }, 'not sent': { state: 'SUPERSEDED' }, stopped: { state: 'CANCELLED' } }
const stopLine = (previous: number | null) => row({ actor: 'automation:rank-defend-s', cents: LOW, previous, state: 'APPLIED', payload: { lowBid: 'stop', force: true } })

/** The lines as Nexus writes them, what it remembers at the end (each wish moved the memory, each refusal or stop moved it back), and the pile. */
function play(c: Case) {
  clock = 0
  const lines: Line[] = []
  let holds = c.before as number | null, bottom = c.before, newest: number | null = null
  let pile: number[] = [], chain: Array<number | null> = [], queuedOnTop = 0
  const ends = () => { chain = []; queuedOnTop = 0 }
  for (let k = 0; k <= c.wishes.length; k++) {
    for (const s of c.stops) {
      if (s.to === k && s.from <= k && s !== c.stops.at(-1) && lines.some((l) => l.what === 'stop')) {
        // This stop ended before the next line: its way back was asked for.
        if (holds != null) { lines.push(row({ actor: 'automation:rank-defend-s', cents: holds, previous: LOW, state: s.back === 'taken' ? 'APPLIED' : 'SUPERSEDED', payload: { lowBid: 'back', force: true } })); if (s.back === 'taken') { pile = []; bottom = holds; newest = null; ends() } }
      }
      if (s.from === k) { lines.push(stopLine(holds)); ends() }
    }
    const w = c.wishes[k]
    if (!w) break
    if (c.stops.some((s) => k >= s.from && k < s.to)) {
      if (holds !== w.cents) { lines.push({ at: ++clock, id: `k${k}`, queued: false, what: 'wish', cents: w.cents, before: holds, end: 'waits' }); pile.push(w.cents); newest = w.cents }
      holds = w.cents
      continue
    }
    if (holds === w.cents) continue // the bid that stands already: no change, no line
    lines.push(row({ actor: 'user:u-1', cents: w.cents, previous: holds, state: STATE[w.fate].state, error: STATE[w.fate].error, payload: { manual: true } }))
    if (w.fate === 'taken') { pile = []; bottom = w.cents; holds = w.cents; newest = null; ends(); continue }
    if (w.fate !== 'stopped') newest = w.cents
    if (w.fate !== 'not sent') { // back over all that it had replaced before they left (stop-writes.ts beforeTheUnsent)
      holds = chain.length ? chain[0]! : holds; if (queuedOnTop) pile.splice(pile.length - queuedOnTop); ends()
      if (w.fate === 'refused') pile = pile.filter((n) => n !== w.cents)
      continue
    }
    chain.push(holds); queuedOnTop++; pile.push(w.cents); holds = w.cents
  }
  lines.push(stopLine(holds))
  // Never higher than the newest wish, or the bid from before.
  const most = Math.max(newest ?? 0, bottom ?? 0)
  return { lines: withoutTheStops(lines), holds, pile: pile.filter((n) => n <= most), bottom, most }
}

/** What Nexus asks Amazon for, one after the other, when Amazon refuses everything. A closed end first, if any. */
function asks(p: ReturnType<typeof play>, had: number | null, end: End): Array<number> {
  const lines = [...p.lines], out: number[] = []
  let holds = p.holds
  if (holds == null) return out
  const look = () => { if (fellAway(lines, holds!)) holds = afterRefusal(lines, holds!) ?? afterRefusal(lines, holds!, had) ?? holds }
  look()
  // Closed: it is tried, and nothing is said about the bid. Each later look sees those tries.
  if (end.closed) for (let k = 0; k < 3; k++) { lines.push(row({ actor: end.who, cents: holds, previous: LOW, state: 'CANCELLED', error: `${end.closed}: not now`, payload: end.payload })); look() }
  for (let guard = 0; guard < 40; guard++) {
    look()
    out.push(holds)
    lines.push(row({ actor: end.who, cents: holds, previous: LOW, state: 'FAILED', error: REFUSED, payload: end.payload }))
    const next = afterRefusal(lines, holds) ?? afterRefusal(lines, holds, had)
    if (next == null) return out
    if (next === holds && out.filter((n) => n === holds).length >= TIMES_ASKED) { const older = afterRefusal(lines, holds, had); if (older == null || older === holds) return out; holds = older; continue }
    holds = next
  }
  throw new Error('it does not end')
}

/** The pile from the top, each number once; then the bid from before and the one Amazon had, twice in all. */
/** The bid Amazon had counts when nobody knows the one from before, or when it is not higher. */
const hadOf = (p: ReturnType<typeof play>, had: number | null) => (had != null && (p.bottom == null || had <= p.most) ? had : null)
function expected(p: ReturnType<typeof play>, given: number | null): number[] {
  const had = hadOf(p, given)
  const out: number[] = []
  for (const n of [...p.pile].reverse()) if (!out.includes(n)) out.push(n)
  for (const n of [p.bottom, had]) if (n != null) while (out.filter((x) => x === n).length < TIMES_ASKED) out.push(n)
  return out
}

function* cases(wishes: number, had: readonly (number | null)[], before: readonly (number | null)[], stops: 1 | 2 = 1): Generator<Case> {
  const spans: Stop[][] = []
  for (let from = 0; from <= wishes; from++) for (let to = from; to <= wishes; to++) {
    if (stops === 1) { if (from < wishes || to === from) spans.push([{ from, to, back: 'not sent' }]); continue }
    for (let from2 = to; from2 <= wishes; from2++) for (let to2 = from2; to2 <= wishes; to2++) for (const back of ['not sent', 'taken'] as const) spans.push([{ from, to, back }, { from: from2, to: to2, back: 'not sent' }])
  }
  for (const span of spans) {
    const inside = (k: number) => span.some((s) => k >= s.from && k < s.to)
    const each = Array.from({ length: wishes }, (_, k) => (inside(k) ? NUMBERS.map((cents) => ({ cents, fate: 'not sent' as Fate })) : NUMBERS.flatMap((cents) => FATES.map((fate) => ({ cents, fate })))))
    const pick = Array<number>(wishes).fill(0)
    for (;;) {
      const list = pick.map((p, k) => each[k]![p]!)
      for (const b of before) for (const h of had) yield { wishes: list, stops: span, before: b, had: h }
      let k = 0
      while (k < wishes && ++pick[k]! === each[k]!.length) pick[k++] = 0
      if (k === wishes) break
    }
  }
}
const words = (c: Case) => `${c.wishes.map((w, k) => `${c.stops.map((s) => (s.from === k ? 'STOP ' : '')).join('')}${w.cents} ${c.stops.some((s) => k >= s.from && k < s.to) ? 'kept' : w.fate}${c.stops.map((s, n) => (s.to === k + 1 && s.from <= k ? ` END${n < c.stops.length - 1 ? ` (${s.back})` : ''}` : '')).join('')}`).join(', ')} | before ${c.before} had ${c.had}`

const ENGINE: End = { who: 'automation:rank-defend-s', payload: { lowBid: 'back', force: true }, closed: null }
function check(c: Case, end: End): void {
  const p = play(c)
  if (p.holds == null) return // nothing was ever remembered: no way back
  const got = asks(p, c.had, end), what = () => `${words(c)} | ${end.who} ${end.closed ?? 'open'} asked ${got.join(' ')}`
  const standing = [...new Set([...p.pile].reverse())], real = [p.bottom, hadOf(p, c.had)].filter((n) => n != null)
  if (!standing.length && !real.length) { // nobody knows another bid: what is remembered is asked for, then a person is told
    if (got.length > TIMES_ASKED || got.some((n) => n !== p.holds)) throw new Error(`(f) nothing else is known: ${what()}`)
    return
  }
  if (got.length > standing.length + 2 * new Set(real).size) throw new Error(`(a) too many: ${what()}`)
  if (got.some((n) => got.filter((x) => x === n).length > TIMES_ASKED)) throw new Error(`(b) a number more than twice: ${what()}`)
  if (standing.length ? got[0] !== standing[0] : got.length && got[0] !== real[0]) throw new Error(`(c) not the newest wish that stands: ${what()}`)
  for (const n of real) if (!got.includes(n)) throw new Error(`(d) ${n} is known and was not asked for: ${what()}`)
  if (got.some((n) => !standing.includes(n) && !real.includes(n))) throw new Error(`(e) neither a wish that stands nor a bid from before: ${what()}`)
  if (p.bottom != null && got.some((n) => n > p.most)) throw new Error(`(e) higher than the newest wish and the bid from before: ${what()}`)
  const want = expected(p, c.had)
  if (got.join() !== want.join()) throw new Error(`${what()}, expected ${want.join(' ')}`)
}

describe('which bid comes back', () => {
  it.each([0, 1, 2, 3, 4, 5])('every case with %i wishes', (n) => {
    let count = 0
    let k = 0
    for (const c of cases(n, n > 3 ? [null] : [null, BEFORE, 50], [BEFORE, null])) if (n < 5 || ALL || k++ % 50 === 0) { check(c, ENGINE); count++ }
    console.log(`W cases with ${n} wishes: ${count}`); expect(count).toBeGreaterThan(0)
  }, 120_000)

  it.each([1, 2, 3])('two stops, the way back of the first one taken or not sent: every case with %i wishes', (n) => {
    let count = 0
    for (const c of cases(n, n > 2 ? [null] : [null, 50], [BEFORE, null], 2)) { check(c, ENGINE); count++ }
    console.log(`W two stops, ${n} wishes: ${count}`); expect(count).toBeGreaterThan(0)
  }, 120_000)

  const WHO = [['an engine', 'automation:rank-defend-s'], ['a person', 'user:budget-manager'], ['the clock', 'automation:low-bid-finish']] as const
  const CLOSED = ['campaign_allowlist', 'connection', 'connection_writes', 'automation_halted', 'daily_cap', 'authority_pin', 'brain_killed'] as const
  it.each(WHO.flatMap(([name, who]) => [{ name, who, mark: 'marked', payload: { lowBid: 'back', force: true } }, { name, who, mark: 'as the release before wrote it', payload: { force: true, manual: true } }]))('$name ends the stop ($mark) while it is closed, and it opens later: the same bids, in the same order', ({ who, payload }) => {
    let count = 0
    for (const closed of CLOSED) for (const n of [0, 1, 2, 3]) for (const c of cases(n, [null, 50], [BEFORE])) { check(c, { who, payload, closed }); count++ }
    console.log(`W ${who}: ${count}`); expect(count).toBeGreaterThan(0)
  }, 120_000)
})
