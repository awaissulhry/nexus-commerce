/**
 * The view Wasting: in which list a row stands, what its state says, and what a person can do with it. Pure.
 *
 * A row is a search of a buyer, a keyword of yours or a product page, in one ad group (`wasteTypes.ts`). It stands in one list:
 * it waits for a yes, it wastes and nobody asked yet, somebody switched it on again, a block does harm, Nexus may not stop it,
 * a protected word keeps it safe, Nexus may only read the market, or it is skipped. The rest is no waste ("All").
 */
import { keywordWords } from '../../_shared/aimWords'
import { dayWords, relWords } from '../../bid/_shared/format'
import { marketName } from '../../../_where/whereModel'
import { plainWords } from '../../../_shared/serverWords'
import { cash, curOf, howWord, plural, searches, sums } from '../../_searches/words'
import type { Owner, Ref, StoppedRow, VerbAction, WasteItem, WasteRow, Where } from './wasteTypes'

export const SHOWS = ['wasting', 'waiting', 'ready', 'on', 'clash', 'held', 'protected', 'read', 'skipped', 'all'] as const
export type Show = (typeof SHOWS)[number]
export const SHOW_WORD: Readonly<Record<Show, string>> = { wasting: 'Wasting', waiting: 'Waiting for you', ready: 'Nobody asked yet', on: 'On again, outside Nexus', clash: 'Clashes', held: 'Cannot be stopped, and why', protected: 'Kept safe', read: 'Only read', skipped: 'Skipped', all: 'All' }

export type Group = 'waiting' | 'wasting' | 'on' | 'clash' | 'held' | 'protected' | 'read' | 'skipped' | 'runs'
export interface Row { id: string; w: WasteRow; group: Group; /** Why Nexus may not change this market. */ block: string | null }

/** Its test is met, it runs, and nobody put it aside. */
export const wastes = (w: Pick<WasteRow, 'test' | 'state' | 'skipped' | 'askOnly'>): boolean => w.test.met && (w.state === 'RUNNING' || w.state === 'PROTECTED') && !w.skipped && !w.askOnly
export const holds = (w: Pick<WasteRow, 'verb'>): boolean => w.verb.action !== 'REMOVE_NEGATIVE' && !!w.verb.held
export function groupOf(w: WasteRow, block: string | null): Group {
  if (block && (w.waiting || w.state === 'TURNED_ON_ELSEWHERE' || w.clash || (wastes(w) && w.state !== 'PROTECTED'))) return 'read'
  if (w.waiting) return 'waiting'
  if (w.skipped) return 'skipped'
  if (w.state === 'TURNED_ON_ELSEWHERE') return 'on'
  if (w.clash) return 'clash'
  if (!wastes(w)) return 'runs'
  return w.state === 'PROTECTED' ? 'protected' : holds(w) ? 'held' : 'wasting'
}
export const rowOf = (w: WasteRow, block: string | null): Row => ({ id: w.id, w, group: groupOf(w, block), block })
export function fits(r: Row, show: Show): boolean {
  // A question whose row wastes too is money that is wasted: it stands in both.
  if (show === 'wasting') return r.group === 'wasting' || (r.group === 'waiting' && wastes(r.w) && r.w.state === 'RUNNING')
  if (show === 'ready') return r.group === 'wasting'
  // A row that is only there for its question has no numbers of its own to judge.
  return show === 'all' ? !r.w.askOnly || !!r.w.waiting : r.group === show
}
/** How many each list holds. "All" is the server's own count until its rows are read. */
export function countsOf(rows: readonly Row[], all: number | null): Record<Show, number | null> {
  return Object.fromEntries(SHOWS.map((s) => [s, s === 'all' ? all : rows.filter((r) => fits(r, s)).length])) as Record<Show, number | null>
}
/** The money of these rows, each currency alone. A search that was shown through a wasting keyword is part of that keyword's money. */
export function wastedOf(rows: readonly Row[]): string | null {
  const own = new Set(rows.filter((r) => r.w.kind !== 'TERM').map((r) => r.w.id.slice(3)))
  return sums(rows.filter((r) => !(r.w.kind === 'TERM' && r.w.via && own.has(r.w.via.id))).map(({ w }) => ({ currency: w.currency, market: w.market, cents: w.d?.spendCents })))
}

// ── words ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export { cash, curOf, howWord, plural, searches }
const ASIN = /^b0[a-z0-9]{8}$/i
/** A product page a buyer looked at while your ad stood there: its number stands in place of words. (`match` says how your ad came there.) */
export const isPage = (w: Pick<WasteRow | StoppedRow, 'kind' | 'text' | 'match'>): boolean => w.kind === 'TERM' && ASIN.test(w.text.trim())
export type Kind = 'search' | 'keyword' | 'target' | 'page'
export const kindOf = (w: Pick<WasteRow | StoppedRow, 'kind' | 'text' | 'match'>): Kind => (w.kind === 'KEYWORD' ? 'keyword' : w.kind === 'TARGET' ? 'target' : isPage(w) ? 'page' : 'search')
export const KIND_WORD: Readonly<Record<Kind, string>> = { search: 'Search', keyword: 'Your keyword', target: 'Your target', page: 'Product page' }
export const kindWord = (w: Pick<WasteRow | StoppedRow, 'kind' | 'text' | 'match'>): string => KIND_WORD[kindOf(w)]
/** The number of a product page in capitals, as Amazon writes it. */
export const termOf = (w: Pick<WasteRow | StoppedRow, 'text'>): string => (ASIN.test(w.text.trim()) ? w.text.trim().toUpperCase() : w.text)
export const nameOf = (w: Pick<WasteRow | StoppedRow, 'kind' | 'text' | 'match'>): string => (isPage(w) ? `Page ${termOf(w)}` : keywordWords(termOf(w)))
/** Your own keyword or target is paused; what a buyer typed is blocked. */
export const isOwn = (w: Pick<WasteRow | StoppedRow, 'kind'>): boolean => w.kind !== 'TERM'
export const verbWord = (w: Pick<WasteRow, 'kind'>): 'Pause' | 'Block' => (isOwn(w) ? 'Pause' : 'Block')
export const productWord = (w: { product: Ref | null; productCount?: number }): string => ((w.productCount ?? 1) > 1 ? `${w.productCount} products` : w.product?.name ?? 'No product')
/** Who looks after a row, or who stopped it. */
export function ownerWord(o: Pick<Owner, 'kind' | 'name'>): string {
  const n = o.name?.trim() ?? '', known = n && !/^(unknown|no ?one|nobody|none|rule|person|—|-)$/i.test(n)
  return o.kind === 'BRAIN' ? 'The Brain' : o.kind === 'CLAUDE' ? 'Claude' : o.kind === 'HARVEST' ? 'Harvest' : known ? n : o.kind === 'PERSON' ? 'You' : o.kind === 'RULE' ? 'A rule' : 'Nobody'
}
export const asker = (w: Pick<WasteRow, 'waiting'>): string => { const by = w.waiting?.by, n = by?.name?.trim() ?? ''; return !by ? 'Nobody' : isBrainAsk(w) ? 'The Brain' : /^claude/i.test(n) ? 'Claude' : n || 'You' }
export const isBrainAsk = (w: Pick<WasteRow, 'waiting'>): boolean => !!w.waiting && (w.waiting.by.id === 'brain' || /brain/i.test(w.waiting.by.name)) && !isCard(w)
/** The question of a rule (a card), not a request that runs some seconds after the yes. */
export const isCard = (w: Pick<WasteRow, 'waiting'>): boolean => !!w.waiting?.approvalId.startsWith('suggestion:')
export const askedSaid = (w: Pick<WasteRow, 'waiting'>, now = Date.now()): string => (w.waiting ? `Asked ${relWords(w.waiting.at, now)}${w.waiting.expiresAt ? `, ends ${relWords(w.waiting.expiresAt, now)}` : ''}` : '')
export const onlyRead = (w: Pick<WasteRow, 'market'>): string => `Nexus may only read Amazon ${marketName(w.market)}`

// ── why Nexus may not stop it ──────────────────────────────────────────────────────────────────────────────────────

export type FixKind = 'keyword' | 'harvest' | 'skip7' | 'campaign' | 'searches' | 'accounts' | 'free'
export interface Hold { word: string; why: string; fix: { kind: FixKind; label: string } | null }
const quoted = (s: string): string | null => /"([^"]+)"/.exec(s)?.[1] ?? null
const HOLDS: ReadonlyArray<readonly [RegExp, string]> = [[/is our own keyword in this ad group|^Our keyword "/, 'Our keyword'], [/^Harvest made/, 'Harvested lately'], [/^The ad group is \d+ days? old/, 'New place'], [/^The campaign advertises several/, 'Shared campaign'], [/search terms? under this keyword sold/, 'Its terms sell'], [/is a protected term/, 'Protected']]
/** The same reason when it comes alone, in the answer to a change. */
export const holdFrom = (reason: string): Hold | null => { const label = HOLDS.find(([re]) => re.test(reason))?.[1]; return label ? holdOf({ label, reason }) : null }
/** The server's reason for a held button, short, and the one button that helps. */
export function holdOf(held: { label: string; reason: string } | null | undefined): Hold | null {
  if (!held) return null
  const { label, reason } = held
  if (label === 'Our keyword') { const other = /Our keyword "([^"]+)" holds/.exec(reason)?.[1]; return { word: 'Your own keyword', why: other ? `Your keyword “${other}” has these words in it: a block here would stop it too` : 'You bid on it yourself in this ad group: a block here would stop your own keyword', fix: { kind: 'keyword', label: other ? 'Open the campaign' : 'Pause the keyword…' } } }
  if (label === 'Harvested lately') { const days = /(\d+) days? ago/.exec(reason)?.[1], quiet = /until (\d+) days/.exec(reason)?.[1] ?? '30'; return { word: 'Harvested lately', why: `Harvest made it a keyword ${days === '0' ? 'today' : days ? `${plural(Number(days), 'day')} ago` : 'some days ago'}. It needs ${quiet} days before anybody can judge it`, fix: { kind: 'harvest', label: 'See the harvest' } } }
  if (label === 'New place') { const days = /is (\d+) days? old/.exec(reason)?.[1], min = /younger than (\d+)/.exec(reason)?.[1] ?? '14'; return { word: 'New place', why: `The ad group is ${days ? `${plural(Number(days), 'day')} old` : 'new'}. Nexus stops nothing in the first ${min} days`, fix: { kind: 'skip7', label: 'Skip 7 days' } } }
  if (label === 'Shared campaign') return { word: 'Several products', why: 'The campaign advertises several products, so nobody can say for which of them this is waste', fix: { kind: 'campaign', label: 'Open the campaign' } }
  if (label === 'Its terms sell') { const n = Number(/^(\d+)/.exec(reason)?.[1] ?? 0); return { word: 'Its searches sell', why: `${n ? `${searches(n)} under it` : 'Searches under it'} sold. Block the bad searches, and keep the keyword`, fix: { kind: 'searches', label: 'See its searches' } } }
  if (label === 'Sold here') { const by = quoted(reason), more = Number(/and (\d+) more/.exec(reason)?.[1] ?? 0); return { word: 'It sold here', why: `${by ? `“${by}”` : 'A search with it'}${more ? ` and ${plural(more, 'more search', 'more searches')}` : ''} sold here: the block would stop ${more ? 'them' : 'it'} too`, fix: { kind: 'campaign', label: 'Open the campaign' } } }
  if (label === 'Protected') { const by = quoted(reason); return { word: 'Protected', why: `${by ? `“${by}”` : 'One of your words'} is protected: nothing may stop it`, fix: { kind: 'free', label: 'Block…' } } }
  return { word: label, why: plainWords(reason || label).replace(/\.\s*$/, ''), fix: { kind: 'campaign', label: 'Open the campaign' } }
}
/** The protected word that keeps it safe: the first one, and how many more. */
export function safeBy(w: Pick<WasteRow, 'protection' | 'verb'>): string {
  const t = w.protection?.terms ?? [], first = t[0]
  if (!first) return holdOf(w.verb.held)?.why ?? 'One of your protected words is in it'
  return `“${first.term}” is protected${t.length > 1 ? `, and ${plural(t.length - 1, 'more word')}` : first.reason ? `: ${first.reason.replace(/\.\s*$/, '')}` : ''}`
}

/** A person put a protected row aside with "Keep it safe": the history of the skip says so. */
export const KEPT_SAFE = 'Kept protected: the protected term stays.'

// ── the state ──────────────────────────────────────────────────────────────────────────────────────────────────────

export type Tone = 'neutral' | 'info' | 'positive' | 'warning' | 'danger'
export interface StateSaid { word: string; tone: Tone; why: string | null }
export function stateOf(r: Row, now = Date.now()): StateSaid {
  const { w, group } = r
  switch (group) {
    case 'read': return { word: 'Only read', tone: 'neutral', why: onlyRead(w) }
    case 'waiting': return { word: 'Waiting', tone: 'warning', why: askedSaid(w, now) }
    case 'wasting': return { word: 'Wasting', tone: 'danger', why: null }
    case 'on': return { word: 'On again', tone: 'danger', why: 'You wanted it paused. Somebody switched it on outside Nexus, and it costs money again' }
    case 'clash': return { word: 'Clash', tone: 'danger', why: clashSaid(w) }
    case 'protected': return { word: 'Protected', tone: 'info', why: safeBy(w) }
    case 'held': { const h = holdOf(w.verb.held)!; return { word: h.word, tone: 'warning', why: h.why } }
    case 'skipped': return { word: `${wasProtected(w) ? 'Kept safe' : 'Skipped'} to ${dayWords(w.skipped!.until)}`, tone: 'neutral', why: null }
    default: return restOf(w)
  }
}
const wasProtected = (w: Pick<WasteRow, 'state'>): boolean => w.state === 'PROTECTED'
/** A row that is no waste now, and why. */
function restOf(w: WasteRow): StateSaid {
  if (w.state === 'KEPT_PAUSED') return { word: 'Kept paused', tone: 'neutral', why: 'No rule, plan or Brain can switch it on again. Only you can' }
  if (w.state === 'PAUSED') return { word: 'Paused', tone: 'neutral', why: isOwn(w) ? 'It does not run now' : 'Its keyword is paused, so nobody pays for this search now' }
  if (w.state === 'NEGATED') { const b = w.blockedBy; return { word: 'Blocked', tone: 'neutral', why: b ? `The block “${b.text}” stops it ${b.level === 'CAMPAIGN' ? 'in the whole campaign' : 'in this ad group'}` : 'A block stops it here' } }
  if (w.state === 'PROTECTED') return { word: 'Protected', tone: 'info', why: safeBy(w) }
  const sold = w.d?.orders ?? 0
  return sold > 0 ? { word: 'Sells', tone: 'positive', why: `It sold ${plural(sold, 'time')} in ${w.test.windowDays} days` } : { word: 'Not enough yet', tone: 'neutral', why: 'It did not cost enough yet to say that it is waste' }
}
export function clashSaid(w: Pick<WasteRow, 'clash' | 'd' | 'text'>): string | null {
  const c = w.clash
  if (!c) return null
  const b = c.negative ? `The block “${c.negative.text}”` : 'A block'
  if (c.kind === 'TURNED_ON') return 'It is kept paused, and it runs: somebody switched it on outside Nexus'
  if (c.kind === 'NEG_OVER_OWN_KEYWORD') return `${b} stops your own keyword`
  const sold = w.d?.orders ?? 0
  return `${b} stops a search that sold${sold > 1 ? ` ${sold} times` : sold === 1 ? ' once' : ''}`
}
/** How far one yes goes: more changes, or more ad groups than this row. */
export function reachesSaid(w: Pick<WasteRow, 'waiting' | 'verb' | 'kind'>): string | null {
  const a = w.waiting, n = a?.changes ?? a?.plan?.steps ?? 0
  if (n > 1) return `One yes: ${n} changes`
  if (a?.level === 'CAMPAIGN' || (!a && w.kind === 'TERM' && w.verb.where === 'campaign')) return 'In the whole campaign'
  return (a?.rows ?? 1) > 1 ? `One yes: ${a!.rows} ad groups` : null
}
/** A block that waits for its protection to go, or was refused after it. */
export function followSaid(w: Pick<WasteRow, 'followUp'>): { words: string; bad?: true } | null {
  const f = w.followUp
  return !f ? null : f.status === 'WAITING' ? { words: 'Nexus stops it when the protection is gone' } : { words: `Not stopped: ${plainWords(f.why ?? 'refused').replace(/\.\s*$/, '')}`, bad: true }
}
/** The second line under the state, short: how far a yes goes, or that the last stop did not work. `whole`: all of it, for the pointer. */
export function underState(r: Row): { words: string; whole?: string; bad?: true } | null {
  const f = followSaid(r.w)
  if (f) return { ...f, whole: f.words, words: f.bad ? 'Not stopped: see why' : 'Its protection goes' }
  const n = reachesSaid(r.w)
  return n && (r.group === 'waiting' || r.group === 'wasting') ? { words: n } : null
}
/** The words of the column that says why (clashes, kept safe, cannot be stopped, only read, skipped, on again). */
export function noteOf(r: Row): string {
  const { w, group } = r
  if (group === 'skipped') return `${wasProtected(w) ? 'Kept safe' : 'Skipped'} until ${dayWords(w.skipped!.until)}${w.skipped!.by ? `, by ${w.skipped!.by}` : ''}`
  return stateOf(r).why ?? '–'
}

// ── the sum: what the money should have brought ────────────────────────────────────────────────────────────────────

export interface Expect { orders: number; /** Sales this money was enough for; null when nobody set a target. */ sales: number | null; /** What one sale may cost. */ perSaleCents: number | null }
export function expectOf(w: Pick<WasteRow, 'd' | 'test'>): Expect {
  const orders = w.d?.orders ?? 0, x = w.d?.xCpa, bar = w.test
  if (typeof x === 'number' && Number.isFinite(x)) return { orders, sales: x, perSaleCents: typeof w.d?.spendCents === 'number' && x > 0 ? Math.round(w.d.spendCents / x) : null }
  return { orders, sales: null, perSaleCents: typeof bar.spendBarCents === 'number' && bar.xCpaBar ? Math.round(bar.spendBarCents / bar.xCpaBar) : null }
}
/** The round number of sales for a row of places: at least one. */
export const roundSales = (n: number): number => Math.max(1, Math.round(n))
export const expectSaid = (e: Expect): string => (e.sales === null ? `${e.orders} sold` : e.orders ? `${e.orders} sold, ${roundSales(e.sales)} expected` : `0 of ${roundSales(e.sales)}`)
/** "About €20 less a month": what these cost, as a month. */
export const aMonth = (cents: number, days: number): number => Math.round((cents / Math.max(1, days)) * 30)

export interface Check { what: string; has: string; must: string; under?: string; met: boolean }
/** Why it is waste, check by check: every one has to be true. */
export function checksOf(w: WasteRow): Check[] {
  const t = w.test, d = w.d, orders = d?.orders ?? 0, clicks = d?.clicks ?? 0, spent = d?.spendCents, sells = w.verb.held?.label === 'Its terms sell' ? Number(/^(\d+)/.exec(w.verb.held.reason)?.[1] ?? 1) : 0
  return [
    { what: 'Sales', has: String(orders), must: 'none', met: orders === 0 },
    { what: 'Clicks', has: clicks.toLocaleString('en-GB'), must: `at least ${t.clicksNeeded}`, met: clicks >= t.clicksNeeded },
    { what: 'Money', has: cash(w, spent), must: t.spendBarCents === undefined ? 'Hidden' : t.spendBarCents === null ? 'any' : `at least ${cash(w, t.spendBarCents)}`, ...(t.xCpaBar ? { under: `enough for ${t.xCpaBar === 1 ? 'one sale' : `${t.xCpaBar} sales`}` } : {}), met: typeof spent === 'number' && typeof t.spendBarCents === 'number' ? spent >= t.spendBarCents : t.met },
    ...(isOwn(w) && w.match !== 'EXACT' ? [{ what: 'Searches under it that sold', has: String(sells), must: 'none', met: sells === 0 }] : []),
  ]
}

// ── what a person can do ───────────────────────────────────────────────────────────────────────────────────────────

/** Where a market is opened for changes. */
export const ACCOUNTS = '/marketing/ads/settings?tab=connections'
export const SKIPS: ReadonlyArray<{ days: 7 | 30; label: string }> = [{ days: 7, label: '7 days' }, { days: 30, label: '30 days' }]
/** The server keeps a skip at most 30 days. */
export const NO_FOREVER = 'Planned: Nexus can put a row aside for at most 30 days'
/** Why nothing may be sent for this row: this person may not, or its market is only read. */
export const lockOf = (r: Pick<Row, 'block' | 'w'>, held: string | null): string | null => held ?? (r.block ? onlyRead(r.w) : null)
/** Why this row cannot be stopped at all, or null. */
export function stopHeld(r: Row): string | null {
  const { w } = r
  if (r.block) return onlyRead(w)
  if (w.state === 'PROTECTED') return safeBy(w)
  if (w.state === 'NEGATED') return 'A block stops it here already'
  if (w.state === 'KEPT_PAUSED') return 'It is paused, and stays paused'
  if (w.state === 'PAUSED') return isOwn(w) ? 'It is paused already' : 'Its keyword is paused: nobody pays for this search now'
  if (w.verb.action !== 'REMOVE_NEGATIVE' && w.verb.held) return holdOf(w.verb.held)!.why
  return null
}
export const mayskip = (r: Row): boolean => (r.w.state === 'RUNNING' || r.w.state === 'PROTECTED') && !r.w.skipped && !r.w.askOnly && r.group !== 'read' && r.group !== 'waiting'
/** The block that does harm and that a press may take away. */
export function badBlock(w: Pick<WasteRow, 'clash' | 'verb'>): { rowId: string; text: string; owner: Owner | null; held: string | null } | null {
  const n = w.clash?.negative, id = (w.verb.action === 'REMOVE_NEGATIVE' ? w.verb.targetRowId : null) ?? n?.rowId
  if (!w.clash || w.clash.kind === 'TURNED_ON' || !id) return null
  const keeper = n ? keptBy(n.owner) : null
  return { rowId: id, text: n?.text ?? '', owner: n?.owner ?? null, held: keeper ?? (w.verb.action === 'REMOVE_NEGATIVE' && w.verb.held ? plainWords(w.verb.held.reason).replace(/\.\s*$/, '') : null) }
}
/** Harvest and the Brain keep their own blocks. */
export const keptBy = (o: Pick<Owner, 'kind'>): string | null => (o.kind === 'HARVEST' ? 'Harvest keeps this block: it stops the search where Harvest moved it from' : o.kind === 'BRAIN' ? 'The Brain keeps this block' : null)
/** The change that takes a bad block away: from the row of your keyword it names the block, else it is the block itself. */
export const unblockItem = (w: Pick<WasteRow, 'id' | 'kind' | 'clash' | 'verb'>): WasteItem | null => { const b = badBlock(w); return !b ? null : w.kind === 'TERM' ? { rowId: b.rowId, action: 'REMOVE_NEGATIVE' } : { rowId: w.id, action: 'REMOVE_NEGATIVE', targetRowId: b.rowId } }

export type How = 'exact' | 'phrase'
/** `auto`: the place Nexus says for each row. */
export type In = 'auto' | Where
/** What a stop of this row sends. A page is blocked as a page, in its ad group; your own keyword is paused and kept paused. */
export function stopItem(w: Pick<WasteRow, 'id' | 'kind' | 'text' | 'match' | 'verb'>, how: How = 'exact', where: In = 'auto', keepUntil: string | null = null): WasteItem {
  if (isOwn(w)) return { rowId: w.id, action: 'PAUSE', ...(keepUntil ? { keepUntil } : {}) }
  if (isPage(w)) return { rowId: w.id, action: 'NEGATE_ASIN' }
  const action: VerbAction = how === 'phrase' ? 'NEGATE_PHRASE' : 'NEGATE_EXACT'
  return { rowId: w.id, action, where: where === 'auto' ? w.verb.where : where }
}
/** The last day of a pause, as the server takes it. */
export const untilDay = (days: number | null, now = Date.now()): string | null => (days === null ? null : new Date(now + days * 86_400_000).toISOString().slice(0, 10))

/** Every row of the questions these rows belong to: one answer decides them all. */
export const together = (rows: readonly Row[], all: readonly Row[]): Row[] => { const ids = new Set(rows.flatMap((r) => r.w.waiting?.approvalId ?? [])); return all.filter((r) => r.w.waiting && ids.has(r.w.waiting.approvalId)) }
export const questions = (rows: readonly Row[]): string[] => [...new Set(rows.flatMap((r) => r.w.waiting?.approvalId ?? []))]

export type ActKind = 'yes' | 'no' | 'stop' | 'stop2' | 'again' | 'unblock' | 'safe' | 'free' | 'bring' | 'accounts' | 'fix'
export interface RowAct { kind: ActKind; label: string; /** Said to a screen reader before the name. */ long?: string; held: string | null }
/** The one or two buttons of a row, each with the reason why it cannot be pressed. `held`: why this person may change nothing. */
export function actsOf(r: Row, held: string | null, all = false): RowAct[] {
  const { w } = r, no = lockOf(r, held), act = (kind: ActKind, label: string, long?: string, why: string | null = no): RowAct => ({ kind, label, ...(long ? { long } : {}), held: why })
  switch (r.group) {
    case 'read': return [act('accounts', `Open ${marketName(w.market)}…`, `Open ${marketName(w.market)} for changes, for`, null)]
    case 'waiting': return [act('yes', 'Yes', `Yes, ${w.waiting?.action === 'REMOVE_NEGATIVE' ? 'take the block away' : 'stop it'}`), act('no', 'No')]
    case 'skipped': return [act('bring', 'Bring back')]
    case 'on': return [act('again', 'Pause again')]
    case 'clash': { const b = badBlock(w); return b ? [act('unblock', 'Take the block away', undefined, no ?? b.held)] : [] }
    case 'protected': return [...(all ? [] : [act('safe', 'Keep safe 30 days', 'Keep it safe and out of this list for 30 days')]), act('free', 'Block…', 'Take the protection away and block')]
    case 'held': { const h = holdOf(w.verb.held)!; return h.fix ? [act('fix', h.fix.label, undefined, h.fix.kind === 'skip7' || (h.fix.kind === 'keyword' && h.fix.label.endsWith('…')) ? no : null)] : [] }
    case 'wasting': return [act('stop', verbWord(w))]
    // Not waste now: a person may still stop it, and first sees what it does.
    default: return w.state === 'RUNNING' ? [act('stop2', `${verbWord(w)}…`, undefined, no ?? stopHeld(r))] : []
  }
}

// ── order ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Most money first, then by name. */
export const bySpend = (a: Row, b: Row): number => (b.w.d?.spendCents ?? 0) - (a.w.d?.spendCents ?? 0) || (b.w.d?.clicks ?? 0) - (a.w.d?.clicks ?? 0) || a.w.text.localeCompare(b.w.text) || a.id.localeCompare(b.id)
export const searchText = (r: Row): string => [termOf(r.w), r.w.campaign.name, r.w.adGroup.name, r.w.portfolio?.name ?? '', productWord(r.w), r.w.via?.name ?? '', r.w.market, stateOf(r).word, ownerWord(r.w.owner)].join(' ')
/** The numbers of another place may cover other days than the ones said over the table: then they say theirs. */
export const spanSaid = (p: { d: unknown; windowDays?: number }, days: number | null): string | null => (p.d && p.windowDays && p.windowDays !== days ? `in ${p.windowDays} days` : null)
