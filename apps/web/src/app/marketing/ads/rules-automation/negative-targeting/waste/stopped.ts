/**
 * The view Stopped: what is blocked or kept paused, since when, by whom, and about how much it saved. Pure.
 *
 * "Saved" is the server's own sum: what the row cost a day before the stop, times the days since, minus what it still cost
 * there. The first 14 days are too early. A day that nobody knows is said so, and stands at the end of the list both ways.
 */
import { keywordWords } from '../../_shared/aimWords'
import { dayWords } from '../../bid/_shared/format'
import { marketName } from '../../../_where/whereModel'
import { plainWords } from '../../../_shared/serverWords'
import { cash, howWord, sums } from '../../_searches/words'
import { isOwn, keptBy, onlyRead, ownerWord, productWord, termOf, type RowAct, type StateSaid } from './rows'
import type { StoppedRow, WasteAction, WasteItem } from './wasteTypes'

export const STOP_SHOWS = ['all', 'blocked', 'paused', 'on', 'still', 'notthere'] as const
export type StopShow = (typeof STOP_SHOWS)[number]
export const STOP_WORD: Readonly<Record<StopShow, string>> = { all: 'All', blocked: 'Blocked', paused: 'Kept paused', on: 'On again', still: 'Runs elsewhere', notthere: 'Not at Amazon' }
export interface StoppedItem { id: string; s: StoppedRow; /** Why Nexus may not change this market. */ block: string | null }
export const stoppedOf = (s: StoppedRow, block: string | null): StoppedItem => ({ id: s.id, s, block })
/** A block, not a keyword of yours. */
export const isBlock = (s: Pick<StoppedRow, 'id'>): boolean => s.id.startsWith('neg:')
export function fitsStop({ s }: StoppedItem, show: StopShow): boolean {
  switch (show) {
    case 'blocked': return s.state === 'NEGATED'
    case 'paused': return s.state === 'KEPT_PAUSED'
    case 'on': return s.state === 'TURNED_ON_ELSEWHERE'
    case 'still': return s.stillServesIn > 0
    case 'notthere': return s.state === 'NOT_AT_AMAZON'
    default: return true
  }
}
export const stopCounts = (list: readonly StoppedItem[]): Record<StopShow, number> => Object.fromEntries(STOP_SHOWS.map((x) => [x, list.filter((r) => fitsStop(r, x)).length])) as Record<StopShow, number>

// ── words ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export function stopState({ s }: Pick<StoppedItem, 's'>): StateSaid {
  const until = s.keptPaused?.until
  switch (s.state) {
    case 'NEGATED': return s.stillServesIn ? { word: 'Runs elsewhere', tone: 'warning', why: `Blocked here. In ${s.stillServesIn === 1 ? '1 other ad group' : `${s.stillServesIn} other ad groups`} it still costs money` } : { word: 'Blocked', tone: 'positive', why: null }
    case 'KEPT_PAUSED': return { word: until ? `Paused to ${dayWords(until)}` : 'Kept paused', tone: 'info', why: until ? `After ${dayWords(until)} rules may switch it on again` : 'No rule, plan or Brain can switch it on. Only you can' }
    case 'TURNED_ON_ELSEWHERE': return { word: 'On again', tone: 'danger', why: 'You wanted it paused. Somebody switched it on outside Nexus' }
    case 'NOT_AT_AMAZON': return { word: 'Not at Amazon', tone: 'warning', why: 'Amazon never took this block: it stops nothing' }
    default: return isBlock(s) ? { word: 'Switched off', tone: 'neutral', why: 'This block is switched off: it stops nothing now' } : { word: 'Paused', tone: 'neutral', why: 'It is paused, and a rule may switch it on again' }
  }
}
export const matchSaid = (m: StoppedRow['match']): string => (m === 'ASIN' ? 'product' : (howWord(m) ?? 'exact').toLowerCase())
/** How it is stopped, in two lines. */
export function howSaid(s: StoppedRow): { a: string; b: string } {
  if (isBlock(s)) return { a: `Blocked, ${matchSaid(s.match)}`, b: s.level === 'CAMPAIGN' ? 'whole campaign' : 'in the ad group' }
  return { a: 'Paused', b: s.state === 'KEPT_PAUSED' ? (s.keptPaused?.until ? `until ${dayWords(s.keptPaused.until)}` : 'always') : s.state === 'TURNED_ON_ELSEWHERE' ? 'but it runs' : 'not kept' }
}
export const stopName = (s: Pick<StoppedRow, 'kind' | 'text' | 'match'>): string => (s.match === 'ASIN' && !isOwn(s) ? `Page ${termOf(s)}` : keywordWords(termOf(s)))
/** `rule`: the name of a rule as it is called now. */
export const stopperOf = (s: Pick<StoppedRow, 'owner' | 'keptPaused'>, rule?: (id: string) => string | null): string => { const w = (s.owner.kind === 'RULE' && s.owner.id && rule?.(s.owner.id)) || ownerWord(s.owner); return w === 'Nobody' ? s.keptPaused?.by.name?.trim() || 'Not known' : w }
export const DAY_UNKNOWN = 'day not known'
/** How the day is known, or why it is not. */
export const sinceWhy = (s: Pick<StoppedRow, 'since' | 'sinceWhy'>): string => (s.sinceWhy ? plainWords(s.sinceWhy).replace(/\bnegatives?\b/gi, 'block').replace(/\.\s*$/, '') : s.since ? '' : 'Nexus did not see it happen')
export const daysSince = (iso: string | null, now = Date.now()): number | null => { const t = iso ? Date.parse(iso) : NaN; return Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / 86_400_000)) : null }

export interface Saved { word: string; cents: number | null; tone: 'good' | 'warn' | 'none'; why: string | null }
export function savedOf(s: StoppedRow): Saved {
  const e = s.effect
  if (s.state === 'NOT_AT_AMAZON') return { word: 'Nothing', cents: null, tone: 'none', why: 'Amazon never took it' }
  if (!e) return { word: 'Not known', cents: null, tone: 'none', why: s.since ? 'The days before the stop are older than Nexus keeps' : 'Nobody knows on which day it was stopped' }
  if (e.verdict === 'TOO_EARLY') return { word: 'Too early', cents: null, tone: 'none', why: 'Nexus compares after 14 days: before that, late sales are still missing' }
  if (e.savedCents === undefined) return { word: 'Hidden', cents: null, tone: 'none', why: 'Money is not shown to you' }
  if (e.savedCents === null) return { word: 'Not known', cents: null, tone: 'none', why: null }
  return { word: cash(s, e.savedCents), cents: e.savedCents, tone: e.savedCents < 0 || e.verdict === 'STILL_SPENDS' ? 'warn' : e.savedCents > 0 ? 'good' : 'none', why: null }
}
/** What all of them saved, each currency alone; null when none is known, "" for an empty list. */
export const savedSum = (list: readonly StoppedItem[]): string | null => { const known = list.flatMap(({ s }) => { const c = savedOf(s).cents; return c === null ? [] : [{ currency: s.currency, market: s.market, cents: c }] }); return known.length ? sums(known) : list.length ? null : '' }
/** The sum in its parts: a day before, the days that count, what it still cost. */
export function savedParts(s: StoppedRow): { perDay: number; days: number; after: number; saved: number } | null {
  const e = s.effect
  if (!e || typeof e.savedCents !== 'number' || typeof e.beforePerDayCents !== 'number' || typeof e.afterCents !== 'number') return null
  // The server rounds the day: the days that count come back from its own sum, and never more than there were.
  return { perDay: e.beforePerDayCents, days: e.beforePerDayCents > 0 ? Math.min(e.days, Math.max(0, Math.round((e.savedCents + e.afterCents) / e.beforePerDayCents))) : Math.max(0, e.days - 3), after: e.afterCents, saved: e.savedCents }
}
export const stopText = (r: StoppedItem): string => [termOf(r.s), r.s.campaign.name, r.s.adGroup?.name ?? '', r.s.portfolio?.name ?? '', productWord(r.s), stopperOf(r.s), stopState(r).word, r.s.market].join(' ')

// ── what a person can do ───────────────────────────────────────────────────────────────────────────────────────────

/** A person's lock, or a market that is only read. */
export const stopLock = (r: StoppedItem, held: string | null): string | null => held ?? (r.block ? onlyRead(r.s) : null)
/** Why a block or a pause may not end here, or null. */
export function endHeld(s: StoppedRow): string | null {
  const gate = isBlock(s) ? s.actions.removeNegative : s.actions.turnOn
  if (gate.allowed) return null
  return keptBy(s.owner) ?? (s.state === 'TURNED_ON_ELSEWHERE' ? 'It runs already' : plainWords(gate.why).replace(/\bnegatives?\b/gi, 'block').replace(/\.\s*$/, ''))
}
export type EndKind = 'on' | 'unblock' | 'clean'
/** What ends this stop: a keyword goes on, a block opens, a block that Amazon never had leaves Nexus. */
export const endKind = (s: StoppedRow): EndKind => (!isBlock(s) ? 'on' : s.state === 'NOT_AT_AMAZON' ? 'clean' : 'unblock')
/** A block that Amazon never took: sending it once more is not built yet. */
export const NO_SEND_AGAIN = 'Planned: Nexus cannot send a block a second time yet. Remove it here, then block the search again'
export const END_WORD: Readonly<Record<EndKind, string>> = { on: 'Switch on…', unblock: 'Unblock…', clean: 'Remove in Nexus…' }
export const endItem = (s: StoppedRow): WasteItem => ({ rowId: s.id, action: isBlock(s) ? 'REMOVE_NEGATIVE' : 'TURN_ON' })
export type StopActKind = EndKind | 'again' | 'accounts'
export function stopActs(r: StoppedItem, held: string | null): Array<Omit<RowAct, 'kind'> & { kind: StopActKind }> {
  const { s } = r, no = stopLock(r, held)
  if (r.block) return [{ kind: 'accounts', label: `Open ${marketName(s.market)}…`, long: `Open ${marketName(s.market)} for changes, for`, held: null }]
  if (s.state === 'TURNED_ON_ELSEWHERE') return [{ kind: 'again', label: 'Pause again', held: no }]
  const k = endKind(s)
  return [{ kind: k, label: END_WORD[k], held: no ?? endHeld(s) }]
}
/** A paused keyword of yours can be kept paused for some time, or for always. */
export const mayKeep = (s: StoppedRow): boolean => !isBlock(s) && (s.state === 'KEPT_PAUSED' || s.state === 'PAUSED')
export const mayLoose = (s: StoppedRow): boolean => !isBlock(s) && s.state !== 'PAUSED' && s.actions.release.allowed
export const change = (s: Pick<StoppedRow, 'id'>, action: WasteAction, keepUntil?: string | null): WasteItem => ({ rowId: s.id, action, ...(keepUntil !== undefined ? { keepUntil } : {}) })

/** Two days in the order of the list; a day that nobody knows stands at the end, both ways (`down`: the newest first). */
export function byDay(a: string | null | undefined, b: string | null | undefined, down: boolean): number {
  const x = a ? Date.parse(a) : NaN, y = b ? Date.parse(b) : NaN, xOk = Number.isFinite(x), yOk = Number.isFinite(y)
  if (!xOk || !yOk) return xOk === yOk ? 0 : (xOk ? -1 : 1) * (down ? -1 : 1)
  return x - y
}
/** The newest stop first; the ones whose day is not known last. */
export const newestFirst = (a: StoppedItem, b: StoppedItem): number => -byDay(a.s.since, b.s.since, true) || a.s.text.localeCompare(b.s.text) || a.id.localeCompare(b.id)
