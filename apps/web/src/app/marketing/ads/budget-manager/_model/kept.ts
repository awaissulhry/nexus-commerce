/**
 * Changes that a person keeps on the page without sending them, and that have no box in the list: a goal, places, very low bids, the
 * bidding type, bids and "on or off" of ad groups and keywords. A window gives its steps, a draft gives its lines; both come together
 * here, go into a draft again, and are sent as one through the route that always took a draft. Pure (`kept.vitest.test.ts`).
 */
import type { Step } from '../../campaigns/_manager/changes'
import { campKey, changed, type Camp, type CampDraft, type CampField } from './camps'
import { changesOf, commitOf, leftOutOf, type Draft, type StagedChange } from './drafts'

export type Rest = Readonly<Record<string, StagedChange>>
type Mutable = Record<string, StagedChange>

const LANE: Readonly<Record<string, 'tos' | 'pdp' | 'ros'>> = { PLACEMENT_TOP: 'tos', PLACEMENT_PRODUCT_PAGE: 'pdp', PLACEMENT_REST_OF_SEARCH: 'ros' }
const cents = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : undefined)
const join = (a: StagedChange | undefined, b: StagedChange): StagedChange => ({ ...a, ...b, ...(a?.placements || b.placements ? { placements: { ...a?.placements, ...b.placements } } : {}), ...(a?.was || b.was ? { was: { ...a?.was, ...b.was } } : {}) })
/** The words about a change that change nothing themselves. */
const ABOUT = ['entityType', 'name', 'currency', 'was']
/** What it was when it was kept; a draft of before does not know it. */
export const wasOf = (s: StagedChange, field: keyof StagedChange): string => (s.was?.[field] ? `${s.was[field]} when kept` : 'As it is')

/** One step of a window as a draft holds it; null: no draft can hold it. */
function stagedOf(s: Step): StagedChange | null {
  if (s.line.channel !== 'AMAZON') return null
  const b = s.req.body, name = s.line.name, camp = { entityType: 'campaign' as const, name }
  if (s.kind === 'acos') return typeof b.targetAcos === 'number' ? { ...camp, targetAcos: b.targetAcos } : null
  if (s.kind === 'places') return { ...camp, placements: Object.fromEntries((b.adjustments as Array<{ placement: string; percentage: number }>).flatMap((a) => (LANE[a.placement] ? [[LANE[a.placement], a.percentage]] : []))) }
  if (s.kind === 'onoff') return s.many === 'suppress' ? { ...camp, suppress: true } : s.many === 'restore' ? { ...camp, suppress: false } : null
  if (s.kind === 'type') return { ...camp, biddingStrategy: String(b.biddingStrategy) }
  const under = /\/ad-groups\//.test(s.req.path) ? 'adgroup' : /\/ad-targets\//.test(s.req.path) ? 'target' : null
  if (!under) return null
  if (s.kind === 'bid') { const bid = cents(under === 'adgroup' ? b.defaultBidCents : (b.entries as Array<{ bidCents: number }> | undefined)?.[0]?.bidCents); return bid === undefined ? null : { entityType: under, name, bidCents: bid } }
  return s.kind === 'run' ? { entityType: under, name, status: String(b.status) } : null
}
/** The steps of a window, kept: what has a box in the list goes into its box, the rest beside it. `left`: what no draft holds. */
export function keptOf(steps: readonly Step[], camps: readonly Camp[], boxes: CampDraft, rest: Rest): { boxes: CampDraft; rest: Rest; left: number } {
  let into = boxes, left = 0; const out: Mutable = { ...rest }
  for (const s of steps) {
    const c = camps.find((x) => x.line.channel === s.line.channel && x.line.id === s.line.id), b = s.req.body, put = (f: CampField, v: number | boolean | null | undefined) => { if (c && v !== undefined) into = changed(into, c, f, v) }
    if (c && s.kind === 'budget') { put('budget', cents(typeof b.dailyBudget === 'number' ? b.dailyBudget * 100 : b.dailyBudgetCents)); continue }
    if (c && s.kind === 'limits' && 'maxBudgetCents' in b) { put('low', b.minBudgetCents as number | null); put('high', b.maxBudgetCents as number | null); continue }
    if (c && s.kind === 'limits' && 'budgetBaselineCents' in b) { put('start', b.budgetBaselineCents as number | null); continue }
    if (c && s.kind === 'limits' && 'pinBudget' in b) { put('may', !b.pinBudget); continue }
    const kept = stagedOf(s), field = kept && Object.keys(kept).find((k) => !ABOUT.includes(k))
    if (kept && field) out[s.line.id] = join(out[s.line.id], { ...kept, ...(s.line.currency ? { currency: s.line.currency } : {}), ...(s.now ? { was: { [field]: s.now } } : {}) }); else left++
  }
  return { boxes: into, rest: out, left }
}

const tidy = (s: StagedChange): StagedChange => Object.fromEntries(Object.entries(s).filter(([k, v]) => v !== undefined && !(k === 'placements' && !Object.keys(v as object).length)))
const empty = (s: StagedChange): boolean => Object.keys(s).every((k) => ABOUT.includes(k))
/** A draft comes back to the page: its numbers into the boxes, everything else beside them. Nothing of it is lost. */
export function openedOf(d: Pick<Draft, 'changes'>, camps: readonly Camp[], boxes: CampDraft, rest: Rest): { boxes: CampDraft; rest: Rest } {
  let into = boxes; const out: Mutable = { ...rest }
  for (const [id, s] of Object.entries(d.changes)) {
    const c = (s.entityType ?? 'campaign') === 'campaign' ? camps.find((x) => x.line.id === id && !x.held) : undefined
    if (!c) { out[id] = join(out[id], s); continue }
    const { budgetCents, minCents, maxCents, ...more } = s
    if (budgetCents != null) into = changed(into, c, 'budget', budgetCents)
    if (minCents !== undefined) into = changed(into, c, 'low', minCents)
    if (maxCents !== undefined) into = changed(into, c, 'high', maxCents)
    if (!empty(more)) out[id] = join(out[id], more)
  }
  return { boxes: into, rest: out }
}
/** Everything that is kept on the page, as one draft. `left`: the start value and "Nexus may", which no draft holds. */
export function allOf(boxes: CampDraft, rest: Rest, camps: readonly Camp[]): { changes: Record<string, StagedChange>; left: number } {
  const own = changesOf(boxes, camps), changes: Mutable = { ...own.changes }
  for (const [id, s] of Object.entries(rest)) changes[id] = join(changes[id], s)
  return { changes, left: own.left }
}
/** Single changes in it, also a bidding type that is not sent. */
export const howMany = (r: Rest): number => commitOf(r, () => null).length + leftOutOf(r)

const WORDS: ReadonlyArray<[string, (s: StagedChange) => boolean]> = [
  ['budgets', (s) => s.budgetCents != null], ['lowest and highest', (s) => s.minCents !== undefined || s.maxCents !== undefined], ['goal ACoS', (s) => s.targetAcos != null], ['places', (s) => !!s.placements], ['bids', (s) => s.bidCents != null],
  ['on or off', (s) => !!s.status], ['very low bids', (s) => s.suppress === true], ['bids back', (s) => s.suppress === false], ['bidding type', (s) => !!s.biddingStrategy],
]
/** "Goal ACoS 2, bids 12": what is kept beside the boxes. */
export const restWords = (r: Rest): string => WORDS.flatMap(([w, is]) => { const n = Object.values(r).filter(is).length; return n ? [`${w} ${n}`] : [] }).join(', ')

const OF: Readonly<Record<string, readonly (keyof StagedChange)[]>> = { budget: ['budgetCents'], limit: ['minCents', 'maxCents'], suppress: ['suppress'], restore: ['suppress'], targetAcos: ['targetAcos'], placement: ['placements'], biddingStrategy: ['biddingStrategy'], adgroupBid: ['bidCents'], targetBid: ['bidCents'], adgroupStatus: ['status'], targetStatus: ['status'] }
/** What the shop or Nexus took (`kind:id`) leaves the page; what was refused stays. */
export function sentAway(boxes: CampDraft, rest: Rest, camps: readonly Camp[], went: ReadonlySet<string>): { boxes: CampDraft; rest: Rest } {
  let into: Record<string, number | boolean | null> = { ...boxes }; const out: Mutable = { ...rest }
  for (const key of went) {
    const at = key.indexOf(':'), kind = key.slice(0, at), id = key.slice(at + 1), c = camps.find((x) => x.line.id === id)
    if (c && kind === 'budget') { const { [campKey(c.id, 'budget')]: _b, ...more } = into; into = more }
    if (c && kind === 'limit') { const { [campKey(c.id, 'low')]: _l, [campKey(c.id, 'high')]: _h, ...more } = into; into = more }
    if (!out[id] || !OF[kind]) continue
    const now = tidy(Object.fromEntries(Object.entries(out[id]!).filter(([k]) => !OF[kind]!.includes(k as keyof StagedChange))) as StagedChange)
    if (empty(now)) delete out[id]; else out[id] = now
  }
  return { boxes: into, rest: out }
}
/** A press that was stopped before it left: these changes (`kind:id`) stand on the page again, as they were kept. */
export function stoppedAgain(boxes: CampDraft, rest: Rest, camps: readonly Camp[], changes: Readonly<Record<string, StagedChange>>, ids: ReadonlySet<string>): { boxes: CampDraft; rest: Rest } {
  const only: Mutable = {}
  for (const key of ids) {
    const at = key.indexOf(':'), id = key.slice(at + 1), s = changes[id], fields = OF[key.slice(0, at)]
    if (s && fields) only[id] = join(only[id], Object.fromEntries(Object.entries(s).filter(([k]) => ABOUT.includes(k) || fields.includes(k as keyof StagedChange))) as StagedChange)
  }
  return openedOf({ changes: only }, camps, boxes, rest)
}
