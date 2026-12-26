/**
 * The view Searches: in which list a search stands, what its state says, and what a person can do with it. Pure.
 *
 * The rows are the server's candidates (`_shared/types.ts`). A search stands in one list: to do (it waits for a yes, is ready,
 * or has no place), harvested, out of date, not ready, only read (a market Nexus may not change), or skipped. "Worse" and
 * "Part done" are parts of harvested.
 */
import { currencyOf, dayWords, money, relWords } from '../../bid/_shared/format'
import { marketName } from '../../../_where/whereModel'
import { whenSaid } from '../../bid/_shared/plain'
import { helped, pct } from './helped'
import type { How } from '../../../_shared/waitingList'
import type { CandidateState, CandidatesAnswer, HarvestCandidateRow, Ref, ShownHarvest, SkipDays } from '../_shared/types'

export const SHOWS = ['todo', 'waiting', 'ready', 'place', 'harvested', 'worse', 'stale', 'notready', 'part', 'read', 'skipped'] as const
export type Show = (typeof SHOWS)[number]
export const SHOW_WORD: Readonly<Record<Show, string>> = { todo: 'To do', waiting: 'Waiting for you', ready: 'Ready', place: 'No place yet', harvested: 'Harvested', worse: 'Worse', stale: 'Out of date', notready: 'Not ready, and why', part: 'Part done', read: 'Only read', skipped: 'Skipped' }
export const showOf = (raw: string | null | undefined): Show => ((SHOWS as readonly string[]).includes(raw ?? '') ? (raw as Show) : 'todo')

export type Group = 'waiting' | 'ready' | 'place' | 'harvested' | 'stale' | 'notready' | 'read' | 'skipped'
export interface Row { id: string; c: HarvestCandidateRow; group: Group; /** Why Nexus may not change this market. */ block: string | null; /** The answer of the server that it is from (`_shared/waitingList.ts`). */ read?: object }

/** A harvest that somebody (the Brain, Claude) asks to take back; the search itself is harvested. */
export const goesBack = (c: Pick<HarvestCandidateRow, 'waiting' | 'lastHarvest'>): boolean => c.waiting?.op === 'undo' || (!!c.waiting && c.lastHarvest?.status === 'UNDO_PROPOSED')
export function groupOf(c: HarvestCandidateRow, block: string | null): Group {
  if (c.state === 'HARVESTED' || goesBack(c)) return 'harvested'
  if (c.state === 'SKIPPED') return 'skipped'
  if (block && ['READY', 'NEEDS_CAMPAIGN', 'NEEDS_DESTINATION', 'WAITING', 'HELD'].includes(c.state)) return 'read'
  if (c.state === 'WAITING') return c.waiting?.stale ? 'stale' : 'waiting'
  if (c.state === 'READY' || c.state === 'NEEDS_CAMPAIGN') return 'ready'
  return c.state === 'NEEDS_DESTINATION' ? 'place' : 'notready'
}
export const rowOf = (c: HarvestCandidateRow, block: string | null): Row => ({ id: c.id, c, group: groupOf(c, block), block, read: c })
/** The same row with what the server says it is now. It stands over the reading it came after; each reading makes its plan anew, so a later one is newer. */
export const NOW: How<Row> = { same: () => false, take: (l, n) => ({ ...rowOf(n.c, l.block), read: l.read }) }
export const rowNow = (r: Row, changed: readonly HarvestCandidateRow[] | undefined): Row | null => { const c = changed?.find((x) => x.id === r.id); return c ? NOW.take(r, rowOf(c, r.block)) : null }
/**
 * What the row says that a press does: its first bid, its place, and what it blocks. "Finish it" says only the place: its keyword stands
 * there with its own bid, and the blocks that are missing come from the harvest that made it. A bid that is hidden is not said.
 */
export const shownRow = (c: HarvestCandidateRow): ShownHarvest => ({
  adGroupId: c.destination?.kind === 'existing' ? c.destination.adGroup.id : null,
  ...(c.state === 'HARVESTED' ? {} : { ...(c.startBidCents === undefined ? {} : { bidCents: c.startBidCents }), blocks: [...c.sources.filter((s) => s.action === 'negate'), ...c.funnel].map((s) => s.adGroup.id) }),
})
export const isPart = (c: HarvestCandidateRow): boolean => c.state === 'HARVESTED' && c.lastHarvest?.status === 'HALF_DONE'
export const isWorse = (c: HarvestCandidateRow): boolean => c.lastHarvest?.verdict === 'worse'
export function fits(r: Row, show: Show): boolean {
  if (show === 'todo') return r.group === 'waiting' || r.group === 'ready' || r.group === 'place'
  if (show === 'worse') return r.group === 'harvested' && isWorse(r.c)
  if (show === 'part') return isPart(r.c)
  return r.group === show
}
/** States the first read leaves out (they can be many): they are read when their list is opened. */
export const MORE_STATES: Partial<Record<Show, CandidateState[]>> = { notready: ['AT_HOME', 'OWNED_BY_SIBLING', 'BELOW_BAR'], skipped: ['SKIPPED'] }
/** How many each list holds: from the rows that are read, and for those that are not yet, the server's own count. */
export function countsOf(rows: readonly Row[], totals: CandidatesAnswer['totals'] | null, more: ReadonlySet<Show>): Record<Show, number> {
  const out = Object.fromEntries(SHOWS.map((s) => [s, rows.filter((r) => fits(r, s)).length])) as Record<Show, number>
  if (totals && !more.has('notready')) out.notready += totals.atHome + totals.ownedBySibling + totals.belowBar
  if (totals && !more.has('skipped')) out.skipped = totals.skipped
  return out
}

// ── words ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`
export const searches = (n: number): string => plural(n, 'search', 'searches')
export const curOf = (c: Pick<HarvestCandidateRow, 'currency' | 'market'>): string => c.currency || currencyOf(c.market)
/** Money of a row; "Hidden" when the server does not send it to this person, "–" when there is none. */
export const cash = (c: Pick<HarvestCandidateRow, 'currency' | 'market'>, cents: number | null | undefined, whole = false): string => (cents === undefined ? 'Hidden' : cents === null ? '–' : whole && Math.abs(cents) >= 10_000 ? money(Math.round(cents / 100) * 100, curOf(c)).replace(/[.,]00(?=\D*$)/, '') : money(cents, curOf(c)))
export { pct }
const HOW: Readonly<Record<string, string>> = { AUTO: 'Auto', BROAD: 'Broad', PHRASE: 'Phrase', EXACT: 'Exact', PRODUCT: 'Products' }
export const howWord = (role: string | null | undefined): string | null => (role ? HOW[role] ?? null : null)
export const matchWord = (c: Pick<HarvestCandidateRow, 'kind' | 'destination'>): string => (c.kind === 'asin' ? 'Product target' : c.destination?.match === 'PHRASE' ? 'Phrase' : 'Exact')
export const isPage = (c: Pick<HarvestCandidateRow, 'kind'>): boolean => c.kind === 'asin'
/** The words of a search as they are; the number of a product page in capitals, as Amazon writes it. */
export const termOf = (c: Pick<HarvestCandidateRow, 'kind' | 'term'>): string => (isPage(c) && /^[a-z0-9]{10}$/i.test(c.term) ? c.term.toUpperCase() : c.term)
export const nameOf = (c: Pick<HarvestCandidateRow, 'kind' | 'term'>): string => (isPage(c) ? `Page ${termOf(c)}` : c.term)

export interface Goes { group: string; campaign: string; groupHref: string | null; campaignHref: string | null; portfolio: Ref | null; isNew: boolean; budgetCents?: number }
/** Where its keyword goes, or stands now. */
export function goesTo(c: Pick<HarvestCandidateRow, 'destination'>): Goes | null {
  const d = c.destination
  if (!d) return null
  if (d.kind === 'new') return { group: d.plan.adGroupName, campaign: d.plan.name, groupHref: null, campaignHref: null, portfolio: d.plan.portfolio, isNew: true, budgetCents: d.plan.dailyBudgetCents }
  return { group: d.adGroup.name, campaign: d.campaign.name, groupHref: d.adGroup.href ?? null, campaignHref: d.campaign.href ?? null, portfolio: d.portfolio, isNew: false }
}

/** A market that is closed for changes; the server's own long reason stands in its tip. */
export const onlyRead = (c: Pick<HarvestCandidateRow, 'market'>): string => `Nexus may only read Amazon ${marketName(c.market)}`
export interface StateSaid { word: string; tone: 'neutral' | 'info' | 'positive' | 'warning' | 'danger'; why: string | null }
/** The server's reasons are whole sentences for a person who knows the parts; here they stand short, with the sentence behind. */
const HOLD: Readonly<Record<string, { word: string; why?: string }>> = {
  source: { word: 'Switched off here', why: 'You switched harvest off in the ad group where it was found' },
  bid: { word: 'Needs a bid', why: 'Nexus knows no price for it yet: write the first bid yourself' },
  cap: { word: 'A limit says no' }, protected: { word: 'Protected' }, sibling: { word: 'Other product' }, home: { word: 'Has a keyword' }, lever: { word: 'The Brain decides' }, record: { word: 'On its way' }, destination: { word: 'Place is blocked' },
}
export function stateOf(r: Row, now = Date.now()): StateSaid {
  const { c, group } = r, v = c.lastHarvest?.verdict
  if (group === 'harvested') {
    if (goesBack(c)) return { word: 'Take it back?', tone: 'warning', why: `${asker(c)} asks you to take it back` }
    if (isPart(c)) return { word: 'Part done', tone: 'warning', why: 'Its keyword runs, but not every block is written' }
    if (c.lastHarvest?.keyword && c.lastHarvest.keyword.state !== 'ENABLED') return { word: c.lastHarvest.keyword.state === 'PAUSED' ? 'Paused' : 'Does not run', tone: 'neutral', why: 'Its keyword does not run any more' }
    if (v === 'better') { const h = helped(c); return { word: h.word, tone: h.tone === 'info' ? 'neutral' : h.tone, why: h.word === 'Better' ? null : h.title } }
    return v === 'worse' ? { word: 'Worse', tone: 'danger', why: null } : { word: 'Too early', tone: 'neutral', why: 'It takes some days of clicks before Nexus can say if it helped' }
  }
  if (group === 'read') return { word: 'Only read', tone: 'neutral', why: onlyRead(c) }
  if (group === 'waiting') return { word: 'Waiting', tone: 'warning', why: askedSaid(c, now) }
  if (group === 'stale') return { word: 'Out of date', tone: 'warning', why: (c.waiting?.stale?.why ?? 'It can only be taken away now').replace(/\.\s*$/, '') }
  if (group === 'ready') return { word: 'Ready', tone: 'positive', why: null }
  if (group === 'place') return { word: 'No place', tone: 'neutral', why: c.heldBy?.reason ?? 'It has no campaign that can take it' }
  if (group === 'skipped') return { word: c.skipped?.until ? `Skipped to ${dayWords(c.skipped.until)}` : 'Skipped for good', tone: 'neutral', why: null }
  if (c.state === 'IN_FLIGHT') return { word: 'On its way', tone: 'info', why: 'Amazon gets it now' }
  if (c.state === 'AT_HOME') return { word: 'Has a keyword', tone: 'neutral', why: 'This product bids on it already with a keyword of its own' }
  if (c.state === 'OWNED_BY_SIBLING') return { word: 'Other product', tone: 'neutral', why: 'Another product of yours has it: two products never bid for the same search' }
  if (c.state === 'BELOW_BAR') return { word: 'Too few sales', tone: 'neutral', why: 'It did not sell often enough, or it is too expensive' }
  const h = c.heldBy ? HOLD[c.heldBy.kind] : null
  return { word: h?.word ?? c.heldBy?.label ?? 'Held', tone: 'neutral', why: h?.why ?? c.heldBy?.reason ?? null }
}
/** Why a search has no place, in few words; the server's whole sentence stands in its window. */
export function placeWhy(c: Pick<HarvestCandidateRow, 'heldBy'>): string | null {
  const l = c.heldBy?.label ?? '', many = (c.heldBy?.reason.match(/ — /g) ?? []).length > 1, kind = /^phrase/i.test(l) ? 'phrase' : 'exact'
  return / group paused$/i.test(l) ? `Its ${kind} ${many ? 'campaigns are' : 'campaign is'} paused` : l === 'Pick a place' ? `No ${kind} campaign takes it` : l || null
}
/** Who asks: a rule by its name, the Brain, Claude, or you. */
export const asker = (c: Pick<HarvestCandidateRow, 'waiting'>): string => { const by = c.waiting?.by; return by?.kind === 'BRAIN' ? 'The Brain' : by?.kind === 'CLAUDE' ? 'Claude' : by?.kind === 'RULE' ? by.name?.trim() || 'A rule' : 'You' }
export const askedSaid = (c: Pick<HarvestCandidateRow, 'waiting'>, now = Date.now()): string => (c.waiting ? `Asked ${relWords(c.waiting.at, now)}${c.waiting.expiresAt ? `, ends ${relWords(c.waiting.expiresAt, now)}` : ''}` : '')
/** Who made a keyword of it. */
export const makerOf = (c: Pick<HarvestCandidateRow, 'lastHarvest'>, ruleName: (id: string) => string | null): string => { const by = c.lastHarvest?.by; return by?.kind === 'BRAIN' ? 'the Brain' : by?.kind === 'CLAUDE' ? 'Claude' : by?.kind === 'RULE' ? ruleName(by.id ?? '') ?? 'a rule' : 'you' }
/** When Nexus can say if a harvest helped: "in 8 days", at the next check, or null when nobody knows. */
export function judgedIn(iso: string | null | undefined, now = Date.now()): string | null { if (!iso) return null; const d = Math.ceil((Date.parse(iso) - now) / 86_400_000); return d > 0 ? `in ${plural(d, 'day')}` : 'with the next check' }
export const harvestedAt = (c: Pick<HarvestCandidateRow, 'lastHarvest'>): string => whenSaid(c.lastHarvest?.at ?? null)

// ── what it takes ──────────────────────────────────────────────────────────────────────────────────────────────────

export interface Check { what: string; has: string; must: string; good: boolean; /** A person can repair it here. */ yours?: boolean }
export interface Bar { days: number; orders: number; clicks: number | null; acosPct: number | null; by: 'settings' | 'test' }
/** The numbers a search has to reach in its market: your Ads settings, or Nexus' own test for its size. */
export function barOf(c: Pick<HarvestCandidateRow, 'bar' | 'market' | 'metrics'>, criteria: CandidatesAnswer['criteria'] | null): Bar {
  const m = criteria?.markets.find((x) => x.market === c.market), n = (re: RegExp) => { const v = re.exec(c.bar.label)?.[1]; return v ? Number(v) : null }
  return { days: c.metrics.windowDays, orders: n(/(\d+)\+ order/) ?? m?.minOrders ?? 1, clicks: n(/(\d+)\+ click/) ?? null, acosPct: c.bar.by === 'strategy' ? m?.maxAcosPct ?? null : null, by: c.bar.by === 'strategy' ? 'settings' : 'test' }
}
export function checksOf(r: Row, bar: Bar): Check[] {
  const { c, group } = r, m = c.metrics, own = c.state === 'AT_HOME' || c.state === 'OWNED_BY_SIBLING', past = group === 'harvested', to = goesTo(c), kind = isPage(c) ? 'a products campaign' : 'an exact campaign', orders = m.orders >= bar.orders, acosKnown = typeof m.acosPct === 'number'
  const acos = bar.acosPct != null && acosKnown ? m.acosPct! <= bar.acosPct : c.bar.passes || !orders
  return [
    { what: `Orders in ${bar.days} days`, has: String(m.orders), must: `at least ${bar.orders}`, good: orders },
    ...(bar.clicks ? [{ what: `Clicks in ${bar.days} days`, has: m.clicks.toLocaleString('en-GB'), must: `at least ${bar.clicks}`, good: m.clicks >= bar.clicks }] : []),
    { what: 'ACoS', has: pct(m.acosPct), must: bar.acosPct != null ? `at most ${pct(bar.acosPct)}` : 'under your target', good: acos },
    { what: 'A keyword of its own', has: past ? 'One, since then' : own ? 'It has one' : 'None', must: 'none yet', good: !own },
    ...(group === 'read' ? [{ what: 'Nexus may change it', has: 'No', must: 'yes', good: false, yours: true }] : []),
    ...(c.heldBy?.kind === 'source' ? [{ what: 'Harvest is on where it was found', has: 'No', must: 'yes', good: false, yours: true }] : []),
    ...(c.heldBy?.kind === 'bid' ? [{ what: 'A first bid', has: 'None', must: 'a price to start with', good: false, yours: true }] : []),
    ...(c.heldBy?.kind === 'cap' ? [{ what: 'Your limits', has: 'One says no', must: 'all say yes', good: false, yours: true }] : []),
    ...(own || c.state === 'BELOW_BAR' || group === 'skipped' ? [] : [{ what: 'A place for it', has: past ? 'It has one' : to?.isNew ? 'New campaign' : group === 'place' || c.heldBy?.kind === 'destination' ? c.heldBy?.label ?? 'None' : 'Ready', must: kind, good: !!to?.isNew || (group !== 'place' && c.heldBy?.kind !== 'destination'), yours: true }]),
  ]
}

// ── what a person can do ───────────────────────────────────────────────────────────────────────────────────────────

/** What repairs a search that is not ready. */
export function repairOf(c: Pick<HarvestCandidateRow, 'state' | 'heldBy'>): { kind: 'source' | 'bid' | 'place'; label: string } | null {
  if (c.state !== 'HELD') return null
  return c.heldBy?.kind === 'source' ? { kind: 'source', label: 'Switch it on…' } : c.heldBy?.kind === 'bid' ? { kind: 'bid', label: 'Write a bid…' } : c.heldBy?.kind === 'cap' ? { kind: 'bid', label: 'Change the bid…' } : c.heldBy?.kind === 'destination' ? { kind: 'place', label: 'Pick a place…' } : null
}
/** Where a market is opened for changes. */
export const ACCOUNTS = '/settings/advertising'
const SKIPPABLE: readonly CandidateState[] = ['READY', 'NEEDS_DESTINATION', 'NEEDS_CAMPAIGN', 'HELD', 'BELOW_BAR', 'OWNED_BY_SIBLING']
export const mayskip = (c: Pick<HarvestCandidateRow, 'state'>): boolean => SKIPPABLE.includes(c.state)
/** May this search go to a place a person picks? null: yes. */
export function sendHeld(r: Row): string | null {
  if (r.block) return onlyRead(r.c)
  if (r.group === 'ready' || r.group === 'place' || repairOf(r.c)?.kind === 'place' || repairOf(r.c)?.kind === 'bid') return null
  return r.group === 'waiting' ? 'It waits for your yes or no' : r.group === 'harvested' ? 'It has its own keyword already' : r.group === 'skipped' ? 'You skipped it: bring it back first' : stateOf(r).why ?? 'Not possible now'
}
/** Why a harvest cannot go back now, or null. */
export function backHeld(c: Pick<HarvestCandidateRow, 'state' | 'lastHarvest' | 'waiting'>): string | null {
  if (goesBack(c)) return null
  const u = c.lastHarvest?.undo
  if (!c.lastHarvest || !u) return 'It was not harvested'
  if (u.available) return null
  return backWhy(u.why)
}
/** The server's "why not" of a way back, short. */
export function backWhy(why: string | null | undefined): string {
  const w = (why ?? '').trim()
  return !w || /left to put back|put back already|not running/i.test(w) ? 'It is taken back already' : /waits for a person/i.test(w) ? 'A question about it waits for you' : w
}

export const SKIPS: ReadonlyArray<{ days: SkipDays; label: string }> = [{ days: 7, label: '7 days' }, { days: 30, label: '30 days' }, { days: null, label: 'For good' }]
/** Coming back after "Bring back" is taken back: for good stays for good, the rest is 7 or 30 days again. */
export const skipAgain = (until: string | null | undefined, now = Date.now()): SkipDays => (!until ? null : Date.parse(until) - now <= 7 * 86_400_000 ? 7 : 30)

/** Every search of the questions these rows belong to: one answer decides them all. */
export const together = (rows: readonly Row[], all: readonly Row[]): Row[] => { const ids = new Set(rows.flatMap((r) => r.c.waiting?.approvalId ?? [])); return all.filter((r) => r.c.waiting && ids.has(r.c.waiting.approvalId)) }
export const questions = (rows: readonly Row[]): string[] => [...new Set(rows.flatMap((r) => r.c.waiting?.approvalId ?? []))]

/** A lower first bid for a keyword that does worse: its bid times the ACoS of before over the one of now, at least a tenth less. */
export function lowerBid(bidCents: number, before: number | null | undefined, now: number | null | undefined): number {
  const part = typeof before === 'number' && typeof now === 'number' && now > 0 ? Math.min(0.9, before / now) : 0.9
  return Math.max(5, Math.round(bidCents * part))
}

// ── what a row offers ──────────────────────────────────────────────────────────────────────────────────────────────

export type ActKind = 'accounts' | 'no' | 'yes' | 'look' | 'harvest' | 'to' | 'pick' | 'bid' | 'bring' | 'source' | 'back' | 'keep' | 'finish'
export interface RowAct { kind: ActKind; label: string; /** Said to a screen reader before the name of the search. */ long?: string; held: string | null }
/** Why nothing may be sent for this search: this person may not, or its market is only read. */
export const lockOf = (r: Row, held: string | null): string | null => held ?? (r.block ? onlyRead(r.c) : null)
/** The one or two buttons of a row, each with the reason why it cannot be pressed. `held`: why this person may change nothing. `mine`: every search of its question. */
export function actsOf(r: Row, held: string | null, mine: readonly Row[] = [r]): RowAct[] {
  const { c } = r, no = lockOf(r, held), act = (kind: ActKind, label: string, long?: string, why: string | null = no): RowAct => ({ kind, label, ...(long ? { long } : {}), held: why })
  switch (r.group) {
    case 'read': return [act('accounts', `Open ${marketName(c.market)}…`, `Open ${marketName(c.market)} for changes, for`, null)]
    case 'stale': return [act('no', 'No, take it away')]
    case 'waiting': return [mine.some((x) => goesTo(x.c)?.isNew) ? act('look', 'Yes…', 'Yes, harvest') : act('yes', 'Yes', 'Yes, harvest'), act('no', 'No')]
    // A new campaign shows its budget first.
    case 'ready': return [c.state === 'NEEDS_CAMPAIGN' ? act('to', 'Harvest…') : act('harvest', 'Harvest')]
    case 'place': return [act('pick', 'Harvest to…')]
    case 'skipped': return [act('bring', 'Bring back')]
    case 'notready': { const fix = repairOf(c); return fix ? [act(fix.kind === 'source' ? 'source' : fix.kind === 'bid' ? 'bid' : 'pick', fix.label)] : [] }
    default: return goesBack(c) ? [act('back', 'Take back…'), act('keep', 'Keep it', undefined, held)] : [...(isPart(c) ? [act('finish', 'Finish it', 'Write the missing blocks')] : []), act('back', 'Take back…', undefined, no ?? backHeld(c))]
  }
}
