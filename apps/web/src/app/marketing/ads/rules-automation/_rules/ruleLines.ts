/**
 * The Rules list of the Bids page: what each cell says about a rule. Pure, over the rows of GET /advertising/bid-rules
 * (`bidRulesModel.ts` holds the row and the rules of its modes).
 */
import { reasonSaid, holdsOf, isBrain, last7Text, noEffectWords, plural, worksOn, MODE_WORD, type BidRuleRow, type Effect } from '../bid/rules/bidRulesModel'

/** The place of each rule when two want the same bid: 1 goes first (the evaluator's own order: the number, then the older). */
export function placesOf(rows: readonly BidRuleRow[]): Map<string, number> {
  const inOrder = rows.filter((r) => !isBrain(r) && !r.archived)
    .sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100) || (a.madeAt ?? '').localeCompare(b.madeAt ?? '') || a.name.localeCompare(b.name))
  return new Map(inOrder.map((r, i) => [r.id, i + 1]))
}

/**
 * The numbers to save for a new order: as few rules as possible change. Rules keep their number while it still rises (two
 * the same count only when the older one stays first); the others get the next free number. Null when 1 to 999 has no room:
 * then every rule gets its place × 10.
 */
export function prioritiesFor(ids: readonly string[], rows: readonly BidRuleRow[]): Map<string, number> {
  const byId = new Map(rows.map((r) => [r.id, r]))
  const now = (id: string) => byId.get(id)?.priority ?? 100
  const made = (id: string) => byId.get(id)?.madeAt ?? ''
  const out = new Map<string, number>()
  let last = 0, before = ''
  for (const id of ids) {
    const p = now(id)
    const fits = p > last || (p === last && made(before) < made(id))
    const next = fits ? p : last + 1
    if (next > 999) return new Map(ids.map((x, i) => [x, Math.min(999, (i + 1) * 10)] as const).filter(([x, n]) => now(x) !== n))
    if (next !== p) out.set(id, next)
    last = next; before = id
  }
  return out
}

/** One small line under the mode: what it may do now when that is less than what is set, or the part that is held. */
export interface ModeNote { text: string; why: string; less: boolean }
/** What it really does now, when that is not what is set. A rule made to ask also asks on Watch: that is more, not less. */
export const nowWords = (m: Pick<BidRuleRow['mode'], 'set' | 'acts'>): string => (m.acts === 'OFF' ? 'Now it does nothing' : m.set === 'WATCH' ? 'It asks you too' : `Now only ${MODE_WORD[m.acts]}`)
export function modeNote(row: BidRuleRow): ModeNote | null {
  const holds = holdsOf(row.mode)
  const why = holds.map((h) => reasonSaid(h)).join(' ')
  if (row.mode.acts !== row.mode.set) return { text: nowWords(row.mode), why: why || 'Something holds it lower now.', less: true }
  const h = holds[0]
  if (!h) return null
  const n = /^(\d+)\b/.exec(h.label)?.[1]
  return { text: h.kind === 'brain' && n ? `Brain in ${n} of ${worksOn(row, 'campaigns').total}` : h.label, why, less: false }
}

/** Changes of 7 days: how many bids, and under it what a person should know first. */
export function changesCell(row: BidRuleRow): { n: number; under: string | null; bad: boolean; title: string } {
  const l = row.last7d, n = Math.max(row.changed7d.bids, l.written)
  return { n, under: l.refused ? `${l.refused} refused` : l.asks ? `${l.asks} asked` : null, bad: l.refused > 0, title: last7Text(row) }
}

const whole = (v: number) => Math.round(v)
/** ACoS before → now of the keywords it changed; without sales on one side, the orders; null with the reason. */
export function helpedCell(row: BidRuleRow): { what: 'acos' | 'orders'; from: number; to: number; by: number; good: boolean | null } | null {
  const e: Effect | null = row.effect
  if (!e || e.keywords <= 0) return null
  const a = e.before.acosPct, b = e.after.acosPct
  if (typeof a === 'number' && typeof b === 'number') return { what: 'acos', from: whole(a), to: whole(b), by: whole(b) - whole(a), good: whole(a) === whole(b) ? null : b < a }
  if (e.before.orders === e.after.orders) return null
  return { what: 'orders', from: e.before.orders, to: e.after.orders, by: e.after.orders - e.before.orders, good: e.after.orders > e.before.orders }
}
export const helpedWhy = (row: BidRuleRow): string => noEffectWords(row)

/** "3 ask you, 1 watches, 1 is off". */
export function modesSaid(rows: readonly BidRuleRow[]): string {
  const n = (m: string) => rows.filter((r) => r.mode.set === m).length
  return ([['ASK', 'asks you', 'ask you'], ['WATCH', 'watches', 'watch'], ['OFF', 'is off', 'are off']] as const)
    .flatMap(([m, one, more]) => { const c = n(m); return c ? [`${c} ${c === 1 ? one : more}`] : [] }).join(', ')
}

/** How far a rule is on its way to Auto, 0 to 100, and in words. */
export function wayToAuto(row: BidRuleRow): { pct: number; words: string } | null {
  const w = row.autoWay
  if (!w || w.days.length !== 2) return null
  const parts = [w.days, w.checks, w.finds], done = parts.reduce((s, [have, need]) => s + have / Math.max(1, need), 0) / parts.length
  if (done >= 1) return null
  return { pct: Math.round((w.days[0] / Math.max(1, w.days[1])) * 100), words: `${w.days[0]} of ${w.days[1]} days, ${w.checks[0]} of ${plural(w.checks[1], 'check')}, ${w.finds[0]} of ${plural(w.finds[1], 'find')}` }
}

/** Is a rule in the chosen markets? A rule without a market works in all. null: every market. */
export const inMarkets = (row: BidRuleRow, markets: readonly string[] | null): boolean => !markets || isBrain(row) || !row.market || markets.includes(row.market)
