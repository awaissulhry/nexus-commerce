/**
 * The month as the Budget Manager draws it: a line for each budget with what a person changed on it, what is wrong with a
 * number, the requests a save sends and the ones that take it back, and the curve. Pure; the arithmetic of the month itself
 * is @nexus/shared/ads-month.
 */
import { listOf, sideBySide } from '../../_parts/words'
import {
  adsMonthCap, adsMonthEndAt, adsMonthFits, adsMonthOutlook, adsMonthParts, adsMonthPlus, adsMonthStops, sumByCurrency,
  type AdsMonthAnswer, type AdsMonthDay, type AdsMonthEngineState, type AdsMonthOutlook, type AdsMonthPlan, type AdsMonthRow,
} from '@nexus/shared/ads-month'
import type { ReviewChange } from '@/design-system/patterns'
import { euro, euro0, many } from '../../_parts/money/format'

// ── words ──────────────────────────────────────────────────────────────────────

const NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
/** "December"; with the year when it is not the year of `beside`. */
export const monthName = (month: string, beside = month): string => { const [y, m] = month.split('-'); return `${NAMES[Number(m) - 1]}${y === beside.slice(0, 4) ? '' : ` ${y}`}` }
export const monthLong = (month: string): string => `${NAMES[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`
/** "26 December". */
export const dayWords = (month: string, day: number): string => `${day} ${NAMES[Number(month.slice(5)) - 1]}`
const SHOP: Readonly<Record<string, string>> = { AMAZON: 'Amazon', EBAY: 'eBay' }
export const shopOf = (channel: string): string => SHOP[channel] ?? channel.charAt(0) + channel.slice(1).toLowerCase()
/** "Amazon Germany", and the word of a second budget behind it. */
export const placeWords = (r: Pick<AdsMonthRow, 'channel' | 'name' | 'tag'>): string => `${shopOf(r.channel)} ${r.name}${r.tag ? ` “${r.tag}”` : ''}`

// ── a line with the changes that are not saved ─────────────────────────────────────────

export type MonthField = 'budget' | 'next' | 'pace' | 'stop'
/** `amazon-IT:budget` → the new value: cents or null for a budget, on or off for a helper. */
export type MonthDraft = Readonly<Record<string, number | boolean | null>>
export const draftKey = (id: string, field: MonthField): string => `${id}:${field}`
const partsOfKey = (key: string): [string, MonthField] => { const i = key.lastIndexOf(':'); return [key.slice(0, i), key.slice(i + 1) as MonthField] }
export const storedOf = (r: AdsMonthRow, f: MonthField): number | boolean | null | undefined => (f === 'budget' ? r.plan.budgetCents : f === 'next' ? (r.next ? r.next.budgetCents : null) : f === 'pace' ? r.plan.pace ?? false : r.plan.stop)
/** A change back to the stored value is no change. */
export function withChange(draft: MonthDraft, r: AdsMonthRow, field: MonthField, value: number | boolean | null): MonthDraft {
  const { [draftKey(r.id, field)]: _was, ...rest } = draft
  return Object.is(storedOf(r, field), value) ? rest : { ...rest, [draftKey(r.id, field)]: value }
}

/** Can the helpers do something now? With the main switch on "ask me" nothing new is stopped. */
export const stopsNow = (engine: AdsMonthEngineState): boolean => engine === 'on' || engine === 'stopped'

/**
 * What goes on at the limit. "Sponsored Brands and Display do not stop: 3 campaigns go on, about €4.20 a day." '' when there is none. `stopped`: the market is
 * at its limit now, so it says what a person can do too. It stands behind "All bids come back on the 1st" as well, so the sentence names what goes on by itself.
 * Where "Pause Brands at the limit" is on, only some go on, and it says why.
 */
export function goesOnWords(rows: ReadonlyArray<Pick<AdsMonthRow, 'goesOn' | 'currency' | 'brands'>>, stopped = false): string {
  const on = rows.flatMap((r) => (r.goesOn ? [{ ...r.goesOn, currency: r.currency, brands: r.brands }] : [])), say = (mine: typeof on, pauses: boolean): string => {
    if (!mine.length) return ''
    const n = mine.reduce((a, g) => a + g.campaigns, 0), them = n === 1 ? 'it' : 'them', read = sumByCurrency(mine, (g) => g.dayCents ?? null), costs = read.filter((x) => x.cents > 0), sum = (k: 'kept' | 'closed') => mine.reduce((a, g) => a + (g[k] ?? 0), 0), kept = sum('kept'), closed = sum('closed')
    const about = costs.length ? `, about ${costs.map((x) => euro(x.cents, x.currency)).join(' and ')} a day` : '', free = read.length && !costs.length ? `${n === 1 ? 'It' : 'They'} cost nothing in the last 7 days.` : ''
    if (!pauses) return [`Sponsored Brands and Display do not stop: ${many(n, 'campaign')} ${n === 1 ? 'goes' : 'go'} on${about}.`, free, !stopped ? '' : mine.every((g) => g.brands) ? `To stop ${them} too, switch on “Pause Brands at the limit”.` : `To stop ${them} too, pause ${them} at Amazon.`].filter(Boolean).join(' ')
    const why = [kept && `${kept === n ? '' : `${kept} `}somebody switched on again`, closed && `${closed === n ? '' : `${closed} `}Nexus may not change`, n - kept - closed > 0 && `${n - kept - closed === n ? '' : `${n - kept - closed} `}Nexus cannot stop`].filter((x): x is string => !!x)
    return [`${many(n, 'campaign')} of Sponsored Brands or Display ${n === 1 ? 'goes' : 'go'} on${about}: ${why.length === 1 ? `${them === 'it' ? 'one' : 'those'} that ${why[0]}` : listOf(why.map((w) => w.replace(/^(\d+) /, '$1 that ')))}.`, free, stopped ? `To stop ${them} too, pause ${them} at Amazon.` : ''].filter(Boolean).join(' ')
  }
  return [say(on.filter((g) => !g.brands?.on), false), say(on.filter((g) => g.brands?.on), true)].filter(Boolean).join(' ')
}
/** The campaigns that Nexus holds off now, those that are on their way back, and those that wait for a person. */
const pausedOf = (rows: ReadonlyArray<Pick<AdsMonthRow, 'brands'>>) => { const all = rows.flatMap((r) => r.brands?.paused?.campaigns ?? []); return { off: all.filter((c) => !c.coming && !c.asks).length, coming: all.filter((c) => c.coming).length, asks: all.filter((c) => c.asks).length } }
const keptOf = (rows: ReadonlyArray<Pick<AdsMonthRow, 'brands'>>) => rows.flatMap((r) => r.brands?.keptOff ?? [])
/** "2 campaigns wait for you: switch them on, or leave them off." Nobody knows who switched them off. '' when there is none. */
export const asksWords = (rows: ReadonlyArray<Pick<AdsMonthRow, 'brands'>>): string => { const n = pausedOf(rows).asks; return n ? `${many(n, 'campaign')} ${n === 1 ? 'waits' : 'wait'} for you: switch ${n === 1 ? 'it' : 'them'} on, or leave ${n === 1 ? 'it' : 'them'} off.` : '' }
/** "Nexus paused 3 campaigns of Sponsored Brands and Display, because very low bids do not stop them." '' when there is none. */
export function pausedWords(rows: ReadonlyArray<Pick<AdsMonthRow, 'brands'>>): string {
  const { off, coming } = pausedOf(rows)
  return [off ? `Nexus paused ${many(off, 'campaign')} of Sponsored Brands and Display, because very low bids do not stop ${off === 1 ? 'it' : 'them'}.` : '', coming ? `${many(coming, 'campaign')} ${coming === 1 ? 'is' : 'are'} on the way back.` : '', asksWords(rows)].filter(Boolean).join(' ')
}
/** Behind "… and 3 are paused": why, and what is on its way back. '' when there is nothing of it. */
export function pausedWhy(rows: ReadonlyArray<Pick<AdsMonthRow, 'brands'>>): string {
  const { off, coming } = pausedOf(rows)
  return [off ? `Very low bids do not stop Sponsored Brands, and Display that pays for views: ${off === 1 ? 'that one is' : 'those are'} paused.` : '', coming ? `${many(coming, 'campaign')} ${coming === 1 ? 'is' : 'are'} on the way back.` : ''].filter(Boolean).join(' ')
}
/** Under the title of the window that lists them: why they are off, and when they come back. `waits`: everything is stopped, so nothing comes back by itself. */
export function pausedLine(rows: ReadonlyArray<Pick<AdsMonthRow, 'brands'>>, first: string, waits: boolean): string {
  const { off, coming, asks } = pausedOf(rows), one = off === 1
  if (off) return `Very low bids do not stop Sponsored Brands, and Display that pays for views. So Nexus paused ${one ? 'it' : 'them'}. ${waits ? `Everything is stopped now: ${one ? 'it comes' : 'they come'} back only after you press Start, on ${first} or when you raise the limit. “Bring back” works all the same.`
    : `${one ? 'It comes back by itself' : 'They come back by themselves'} on ${first}, or when you raise the limit.`}`
  if (coming) return `Nexus asks Amazon to switch ${coming === 1 ? 'it' : 'them'} on again.${asks ? ` ${asksWords(rows)}` : ''}`
  return asks ? `${asks === 1 ? 'It stays' : 'They stay'} off until you choose.` : 'Nexus holds no campaign off now.'
}
/** Paused at a limit, and off still because somebody chose that: "“Lamp” stays off: somebody chose that. To switch it on again, go to Amazon." '' when there is none. */
export function keptOffWords(rows: ReadonlyArray<Pick<AdsMonthRow, 'brands'>>): string {
  const names = keptOf(rows).map((c) => `“${c.name}”`), n = names.length
  return n ? `${n > 3 ? `${names.slice(0, 2).join(', ')} and ${n - 2} more` : listOf(names)} ${n === 1 ? 'stays' : 'stay'} off: somebody chose that. To switch ${n === 1 ? 'it' : 'them'} on again, go to Amazon.` : ''
}
/** The window that lists what is paused has something to show. */
export const hasPaused = (r: Pick<AdsMonthRow, 'brands'>): boolean => !!r.brands?.paused || keptOf([r]).length > 0
/** When everything that the limit holds comes back. While everything is stopped nothing goes up by itself. */
export const backWords = (first: string, engine: AdsMonthEngineState, soon = false): string => engine === 'stopped'
  ? `Everything is stopped now, so it comes back only after you press Start, on ${first} or when you raise the budget.` : `All of it comes back on ${first}, or ${soon ? 'in at most 30 minutes after' : 'when'} you raise the budget.`
/** What the switch does at the limit in this market: ", and 3 campaigns of Brands and Display are paused". */
export const willPause = (r: Pick<AdsMonthRow, 'brands'>): string => { const n = r.brands?.on ? r.brands.campaigns : 0; return n ? `, and ${many(n, 'campaign')} of Sponsored Brands and Display ${n === 1 ? 'is' : 'are'} paused` : '' }
/** The market is at its limit: what is held, and since when. */
export interface MonthHalt { since: string; low: number; paused: number }
export function haltOf(r: Pick<AdsMonthRow, 'stopped' | 'brands'>): MonthHalt | null {
  const off = r.brands?.paused?.campaigns.filter((c) => !c.coming && !c.asks) ?? [], since = [r.stopped?.since, ...off.map((c) => c.since)].filter((x): x is string => !!x).sort()[0] ?? ''
  return r.stopped || off.length ? { since, low: r.stopped?.campaigns ?? 0, paused: off.length } : null
}
/** "9 campaigns have very low bids, and 3 are paused", "9 campaigns have very low bids until 1 January. Nothing is paused". Beside one that somebody keeps off, which `keptOffWords` names, that would not be true. */
export function haltWords(rows: ReadonlyArray<Pick<AdsMonthRow, 'stopped' | 'brands'>>, until?: string): string {
  const all = rows.flatMap((r) => haltOf(r) ?? []), low = all.reduce((a, h) => a + h.low, 0), off = all.reduce((a, h) => a + h.paused, 0), till = until ? ` until ${until}` : ''
  if (!low) return `${many(off, 'campaign')} ${off === 1 ? 'is' : 'are'} paused${till}`
  return `${many(low, 'campaign')} ${low === 1 ? 'has' : 'have'} very low bids${off ? `, and ${off} ${off === 1 ? 'is' : 'are'} paused${till}` : `${till}${keptOf(rows).length ? '' : '. Nothing is paused'}`}`
}

/** The amounts were taken out: this person may not see money (WithoutMoney.tsx). */
export const withoutMoney = (rows: readonly AdsMonthRow[]): boolean => rows.length > 0 && rows.every((r) => r.spendCents === undefined)

export interface MonthLine {
  id: string
  row: AdsMonthRow
  /** Not there: hidden from this person. null: no budget. */
  budget?: number | null
  next?: number | null
  /** `NONE`: the channel has no such helper. */
  pace: 'AUTO' | 'OFF' | 'NONE'
  stop: boolean
  /** The limit that counts: the lower of the budget and the limit in the settings. */
  cap: number | null
  look: AdsMonthOutlook
  fits: boolean
  /** Something stops its ads at the limit. */
  stops: boolean
  /** Why its numbers cannot be changed. */
  held: string | null
}
export const TAG_HELD = 'No helper reads a second budget inside a market. It is only counted.'

export function lineOf(r: AdsMonthRow, draft: MonthDraft, at: Pick<AdsMonthAnswer, 'days' | 'done'> & { engine: Pick<AdsMonthAnswer['engine'], 'state'> }): MonthLine {
  const of = <T,>(f: MonthField, stored: T): T => (draftKey(r.id, f) in draft ? (draft[draftKey(r.id, f)] as T) : stored)
  const typed = of('budget', r.plan.budgetCents), budget = typed, stop = of('stop', r.plan.stop), pace = of<boolean | null>('pace', r.plan.pace)
  const good = Number.isNaN(budget) ? r.plan.budgetCents : budget, now: AdsMonthRow = { ...r, plan: { ...r.plan, budgetCents: good === undefined ? undefined : good !== null && good > 0 ? good : null, stop } }
  const cap = adsMonthCap(now), stops = adsMonthStops(now) && stopsNow(at.engine.state), look = adsMonthOutlook({ days: at.days, done: at.done, dailySpendCents: r.dailySpendCents, capCents: cap, stops, goesOnDayCents: r.goesOn?.dayCents })
  return { id: r.id, row: r, budget, next: of('next', r.next ? r.next.budgetCents : null), pace: pace === null ? 'NONE' : pace ? 'AUTO' : 'OFF', stop, cap, look, fits: adsMonthFits(look, cap), stops, held: r.noWrite }
}

/** The word beside the bar of a market on the Overview: held at its limit, by what (on eBay the ads go on), or it stops, or it ends over. null: it fits. */
export function laneTag(l: MonthLine, month: string): { word: string; tone: 'danger' | 'warning' } | null {
  const halt = haltOf(l.row)
  if (halt) return { word: halt.low ? 'Stopped: very low bids' : 'Stopped: paused', tone: 'danger' }
  if (l.row.heldSince) return { word: 'Nexus stopped, the ads go on', tone: 'warning' }
  if (l.fits) return null
  return l.stops ? { word: l.look.emptyDay ? `Stops ${dayWords(month, l.look.emptyDay)}` : 'Stops', tone: 'danger' } : { word: `${euro0(l.look.overCents, l.row.currency)} over`, tone: 'warning' }
}

/** What is wrong with a month budget, in one sentence. An empty box is right: no budget. */
export const monthFault = (cents: number | null | undefined): string | null => (cents == null ? null : Number.isNaN(cents) ? 'Type the budget as a number, for example 1500' : cents > 1_000_000_000 ? 'This is too much for one month' : null)
/** The first wrong number of a draft, with whose it is. */
export function firstFault(rows: readonly AdsMonthRow[], draft: MonthDraft): string | null {
  for (const [key, v] of Object.entries(draft)) { const bad = typeof v === 'boolean' ? null : monthFault(v); if (bad) { const r = rows.find((x) => x.id === partsOfKey(key)[0]); return r ? `${placeWords(r)}: ${bad}` : bad } }
  return null
}

// ── sums, one for each currency ────────────────────────────────────────────────────────

export const sumWords = (sums: ReadonlyArray<{ currency: string; cents: number }>): string => (sums.length ? sideBySide(sums.map((s) => euro0(s.cents, s.currency))) : '–')
/** A second budget of a market is a part of its first: it is not added again. */
export const sums = (lines: readonly MonthLine[], of: (l: MonthLine) => number | null | undefined) => sumByCurrency(lines.filter((l) => !l.row.tag).map((l) => ({ currency: l.row.currency, v: of(l) ?? null })), (x) => x.v)

// ── the curve ────────────────────────────────────────────────────────────────────

export interface CurvePoint { day: number; actual: number | null; expected: number; forecast: number | null }
/** All of these lines together, in whole units of their one currency. A day nobody read stands still: the line does not jump. */
export function curveOf(lines: readonly MonthLine[], days: number, done: number): CurvePoint[] {
  const cap = lines.reduce((a, l) => a + (l.cap ?? 0), 0), shares = lines.map((l) => adsMonthParts(l.row.plan.calendar, days)), rate = lines.reduce((a, l) => a + (l.look.perDayCents ?? 0), 0)
  let run = 0, plan = 0
  return Array.from({ length: days }, (_, i) => {
    const day = i + 1
    plan += lines.reduce((a, l, j) => a + (l.cap ?? 0) * (shares[j]![i]! / 100), 0)
    if (day <= done) run += lines.reduce((a, l) => a + (l.row.dailySpendCents?.[i] ?? 0), 0)
    return { day, actual: day <= done ? Math.round(run / 100) : null, expected: Math.round((cap ? plan : 0) / 100), forecast: done > 0 && day >= done ? Math.round((run + rate * (day - done)) / 100) : null }
  })
}
/** "The last 3 days: it ends at …": null when a line has no read day. */
export const endAt = (lines: readonly MonthLine[], days: number, done: number, n: number): number | null => { const all = lines.map((l) => adsMonthEndAt({ days, done, dailySpendCents: l.row.dailySpendCents }, n)).filter((v): v is number => v != null); return all.length ? all.reduce((a, b) => a + b, 0) : null }

// ── saving ────────────────────────────────────────────────────────────────────────

export interface MonthWrite { method: 'POST' | 'DELETE'; path: string; body?: Record<string, unknown> }
/** What one save sends for one market and one month, the changes it carries, and what takes it back. */
export interface MonthSave { keys: string[]; send: MonthWrite; back: (answer: unknown) => MonthWrite }

const PLANS = 'budget-manager/plans', EBAY = '../ebay-ads/automation/ceilings'
/** The code of a market as eBay's own rows carry it. */
export const ebayCode = (market: string): string => `EBAY_${market === 'UK' ? 'GB' : market}`
export interface PlanChange { budgetCents?: number | null; pace?: boolean; stop?: boolean; calendar?: AdsMonthDay[] }
const bodyOf = (c: PlanChange) => ({
  ...(c.budgetCents !== undefined ? { monthlyBudgetCents: c.budgetCents ?? 0 } : {}), ...(c.pace !== undefined ? { autoPacing: c.pace } : {}), ...(c.stop !== undefined ? { stopOverSpend: c.stop } : {}), ...(c.calendar !== undefined ? { calendar: c.calendar } : {}),
})
/**
 * One market, one month. `plan`: what is saved now. A month without a plan gets one, with the two helpers of the month
 * `like` where the change does not name them. Its way back is to take the new plan away again.
 */
export function savePlan(r: AdsMonthRow, month: string, plan: AdsMonthPlan, change: PlanChange, keys: string[], like?: string): MonthSave {
  if (r.standing) return { keys, send: { method: 'POST', path: EBAY, body: { marketplace: ebayCode(r.market), monthlyCapCents: change.budgetCents ?? 0 } }, back: () => ({ method: 'POST', path: EBAY, body: { marketplace: ebayCode(r.market), monthlyCapCents: plan.budgetCents ?? 0 } }) }
  const old: PlanChange = { ...(change.budgetCents !== undefined ? { budgetCents: plan.budgetCents } : {}), ...(change.pace !== undefined ? { pace: plan.pace ?? false } : {}), ...(change.stop !== undefined ? { stop: plan.stop } : {}), ...(change.calendar !== undefined ? { calendar: plan.calendar } : {}) }
  return {
    keys, send: { method: 'POST', path: PLANS, body: plan.id ? { id: plan.id, ...bodyOf(change) } : { marketplace: r.market, month, tag: r.tag, ...bodyOf(change), ...(like ? { switchesFromMonth: like } : {}) } },
    back: (answer) => { const id = plan.id ?? (answer as { id?: string } | null)?.id; return plan.id || !id ? { method: 'POST', path: PLANS, body: { ...(id ? { id } : { marketplace: r.market, month, tag: r.tag }), ...bodyOf(old) } } : { method: 'DELETE', path: `${PLANS}/${encodeURIComponent(id)}` } },
  }
}
/** "Pause Brands at the limit" of one market. It is no part of a month: it stays as it is until a person switches it. */
export const saveBrands = (r: Pick<AdsMonthRow, 'place'>, on: boolean): MonthSave => { const to = (v: boolean): MonthWrite => ({ method: 'POST', path: 'money-pages/month/brands', body: { place: r.place, on: v } }); return { keys: ['brands'], send: to(on), back: () => to(!on) } }
/** Every request a draft of the list needs: this month and the month after are two plans. */
export function savesOf(rows: readonly AdsMonthRow[], draft: MonthDraft, month: string): MonthSave[] {
  return rows.flatMap((r) => {
    const has = (f: MonthField) => draftKey(r.id, f) in draft, at = <T,>(f: MonthField) => draft[draftKey(r.id, f)] as T, keys = (fs: MonthField[]) => fs.filter(has).map((f) => draftKey(r.id, f))
    const now: PlanChange = { ...(has('budget') ? { budgetCents: at<number | null>('budget') } : {}), ...(has('pace') ? { pace: at<boolean>('pace') } : {}), ...(has('stop') ? { stop: at<boolean>('stop') } : {}) }
    // eBay has one limit for every month: the same number typed for this month and for the next one is one change.
    if (r.standing) return has('budget') || has('next') ? [savePlan(r, month, r.plan, { budgetCents: has('budget') ? at<number | null>('budget') : at<number | null>('next') }, keys(['budget', 'next']))] : []
    return [
      ...(Object.keys(now).length ? [savePlan(r, month, r.plan, now, keys(['budget', 'pace', 'stop']))] : []),
      ...(has('next') && r.next ? [savePlan(r, adsMonthPlus(month, 1), r.next, { budgetCents: at<number | null>('next') }, keys(['next']), month)] : []),
    ]
  })
}

/** "Look and save", line by line. */
export function reviewOf(lines: readonly MonthLine[], draft: MonthDraft, month: string): ReviewChange[] {
  const after = monthName(adsMonthPlus(month, 1), month)
  return Object.entries(draft).flatMap(([key, v]): ReviewChange[] => {
    const [id, f] = partsOfKey(key), l = lines.find((x) => x.id === id)
    if (!l) return []
    const r = l.row, was = storedOf(r, f), say = (x: number | boolean | null | undefined) => (typeof x === 'boolean' ? (f === 'pace' ? (x ? 'Auto' : 'Off') : x ? 'On' : 'Off') : x == null ? (f === 'next' ? 'Not set' : 'No limit') : euro(x, r.currency))
    const note = f === 'stop' && v ? (l.look.emptyDay ? `Its ads get very low bids from about ${dayWords(month, l.look.emptyDay)}${willPause(r) || (r.goesOn ? '. Sponsored Brands and Display do not stop' : '')}` : 'It fits now, so nothing stops')
      : f === 'stop' && !v && r.settingsLimitCents != null ? `Your limit of ${euro0(r.settingsLimitCents, r.currency)} in Ads settings stops it all the same`
      : f === 'pace' && v ? 'It acts only when the month would go over'
      : f === 'next' ? (r.standing ? 'One limit for every month: it counts now too' : r.next?.id ? `Its helpers: the arrow to ${after}` : `Its two helpers start as in ${monthName(month)}`)
      : f === 'budget' && v == null ? 'Nothing guards this market then' : r.standing ? 'At the limit only Nexus stops, the ads go on' : undefined
    return [{ id: key, where: placeWords(r), what: f === 'budget' ? (r.standing ? 'Limit of a month' : `Budget of ${monthName(month)}`) : f === 'next' ? `Budget of ${after}` : f === 'pace' ? 'Keep the pace' : 'Stop at the limit', now: say(was), next: say(v), raise: (f === 'pace' || f === 'stop') && v === true, ...(note ? { note } : {}) }]
  })
}

// ── what the page says on top ─────────────────────────────────────────────────────────

/** Markets with a plan for no month at all are only read; they are not warned about. */
export const withoutPlan = (lines: readonly MonthLine[], of: (l: MonthLine) => number | null | undefined): MonthLine[] => lines.filter((l) => !l.row.standing && !l.row.tag && !l.held && of(l) === null && (l.row.last.budgetCents != null || l.row.plan.budgetCents != null))

/** What still guards markets without a budget in a new month: the budget of last month does not, their limit in Ads settings does. */
export function guardWords(begun: readonly MonthLine[]): string {
  const bare = begun.filter((l) => l.row.settingsLimitCents == null), kept = begun.filter((l) => l.row.settingsLimitCents != null), names = (ls: readonly MonthLine[]) => listOf(ls.map((l) => placeWords(l.row)))
  return [
    bare.length ? `Nothing guards ${kept.length ? names(bare) : bare.length === 1 ? 'this market' : 'these markets'} now: no limit, no helper.` : '',
    kept.length ? `${bare.length ? names(kept) : kept.length === 1 ? 'It' : 'They'} ${kept.length === 1 ? 'has only its limit' : 'have only their limits'} from Ads settings (${listOf(kept.map((l) => euro0(l.row.settingsLimitCents!, l.row.currency)))}), and no helper.` : '',
  ].filter(Boolean).join(' ')
}
/** This market WILL go over. One that is stopped already, by a budget or by a month limit, says that itself, and only once. */
export const willGoOver = (l: MonthLine): boolean => !l.fits && !haltOf(l.row) && !l.row.heldSince
export const notFitting = (lines: readonly MonthLine[]): MonthLine[] => lines.filter(willGoOver)
/** "Amazon Germany: no money left from about 26 December, then very low bids until 1 January". */
export function troubleWords(l: MonthLine, month: string): string {
  const who = placeWords(l.row), over = l.look.overCents ?? 0, first = dayWords(adsMonthPlus(month, 1), 1)
  if (l.stops) return `${who}: no money left from about ${l.look.emptyDay ? dayWords(month, l.look.emptyDay) : 'the last days'}, then very low bids until ${first}${willPause(l.row)}${l.row.goesOn ? `. ${goesOnWords([l.row]).replace(/\.$/, '')}` : ''}`
  return `${who}: about ${euro0(over, l.row.currency)} over, and ${l.held ? 'Nexus may only read it, so it cannot stop it' : l.row.standing ? 'at the limit only Nexus stops, the ads go on' : 'nothing stops it'}`
}
export { listOf as listWords }
export const campaignWords = (r: AdsMonthRow): string => [many(r.campaigns, 'campaign'), r.withLimit ? many(r.withLimit, 'limit') : null].filter(Boolean).join(' · ')

// ── the lowest and the highest of a campaign ─────────────────────────────────────────

export interface Limits { min: number | null; max: number | null }
export interface OldLimit { id: string; minCents: number | null; maxCents: number | null; oldMonthLimit?: { minCents: number | null; maxCents: number | null } | null }
/** Limits that were saved for one month only and are not in use: they are offered where a campaign has none of its own. */
export const oldLimits = (campaigns: readonly OldLimit[]): Map<string, Limits> => new Map(campaigns.flatMap((c) => { const o = c.oldMonthLimit; return o && c.minCents == null && c.maxCents == null && (o.minCents != null || o.maxCents != null) ? [[c.id, { min: o.minCents, max: o.maxCents }] as const] : [] }))
