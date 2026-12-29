/**
 * ISR v2 RE-5 — Plan › Cash flow (boards R12 desktop, R12P phone, R11b "Cash on hand not set" / "409"), pure.
 *
 * Read: GET /api/fulfillment/replenishment/cash-flow/projection?horizonWeeks=4|8|13|26 (cash-flow.service.ts):
 *   cashOnHandCents (null = not typed yet) · dailyRevenueCents · buckets[] = one Monday each, items with
 *   PO_DUE (open POs: what is still to pay; overdue ones sit in this week) · REC_DUE (planned orders = suggestions that
 *   need an order) · WO_DUE (work orders) · SALES_FORECAST (money in: 30 d sales × price, spread per week).
 * Write: PUT …/cash-flow/cash-on-hand { cashOnHandCents } (the whole business).
 *
 * The page draws money OUT per week as stacked bars, all above the line (open POs · planned orders · work orders), and
 * the balance in words, in the week table and on the "Lowest point" meter against the floor (20 % of cash on hand, the
 * server's own rule). The balance is the running sum of cash on hand + (in − out) week by week, recomputed here from the
 * items so every number on screen comes from one sum (`runningBalances`). Without cash on hand there is no balance:
 * the bars and the money out still show (R11b "Type your cash on hand").
 */
import { isHidden } from '../../../_shared/hidden/hiddenMoney'
import { csvLines, dayWords, euros, plural, weekWords } from './planWords'

export const HORIZONS = [4, 8, 13, 26] as const
export type Horizon = (typeof HORIZONS)[number]
export const DEFAULT_HORIZON: Horizon = 13
export const FLOOR_SHARE = 0.2

export type CashItemKind = 'PO_DUE' | 'REC_DUE' | 'WO_DUE' | 'SALES_FORECAST'

export interface CashItem {
  kind: CashItemKind
  label: string
  /** Negative = money out, positive = money in (EUR cents). */
  cents: number
  refId?: string | null
  payableDate: string
  overdue?: boolean
}

export interface CashBucket {
  weekStart: string
  outflowCents: number
  inflowCents: number
  netCents: number
  overdueCents: number
  startingBalanceCents: number
  endingBalanceCents: number
  health: 'OK' | 'AMBER' | 'RED'
  items: CashItem[]
}

export interface CashProjection {
  cashOnHandCents: number | null
  dailyRevenueCents: number
  openPoCount: number
  speculativeRecCount: number
  overdueCents: number
  buckets: CashBucket[]
  /** The what-if that stands beside it; null: the one asked for is not there any more. */
  scenario?: CashIf | null
  /** It is there, but it cannot be counted: the server's reason. */
  scenarioWhy?: string | null
}
/** "If …": the same weeks with one what-if in them (apps/api cash-flow-read.service.ts). It is counted each time and kept nowhere. */
export interface CashIf {
  id: string
  name: string
  kind: string
  ordersChanged: number
  openOrdersLater: number
  salesChanged: boolean
  costNotKnown: number
  buckets: CashBucket[]
}

export const parseHorizon = (raw: string | null | undefined): Horizon => {
  const n = Number(raw)
  return (HORIZONS as readonly number[]).includes(n) ? (n as Horizon) : DEFAULT_HORIZON
}

/** The answer is a projection (a failed read is not "no money out"). */
export function isProjection(x: unknown): x is CashProjection {
  return !!x && typeof x === 'object' && Array.isArray((x as CashProjection).buckets)
}

/** The server kept the sums back: this whole tab is what we pay and what is left. */
export const cashHidden = (p: CashProjection | null): boolean => !!p?.buckets.length && isHidden((p.buckets[0] as { netCents?: number }).netCents)

/** Running balance after each week: cash on hand + Σ(in − out). Null cash → null for every week (no balance line). */
export function runningBalances(cashOnHandCents: number | null, nets: readonly number[]): Array<number | null> {
  if (cashOnHandCents == null) return nets.map(() => null)
  let running = cashOnHandCents
  return nets.map(n => (running += n))
}

/** The floor the balance should stay above: 20 % of cash on hand (cash-flow.service default). */
export const floorOf = (cashOnHandCents: number | null): number | null =>
  cashOnHandCents == null ? null : Math.round(cashOnHandCents * FLOOR_SHARE)

export type BalanceState = 'ok' | 'low' | 'below-zero'
export const STATE_WORDS: Record<BalanceState, string> = { ok: 'OK', low: 'Low', 'below-zero': 'Below 0' }
export const STATE_TONE: Record<BalanceState, 'success' | 'warning' | 'danger'> = { ok: 'success', low: 'warning', 'below-zero': 'danger' }

/** A balance's state: below 0 (cash runs out), below the floor (low), else OK. Null balance → null. */
export function balanceState(balance: number | null, floor: number | null): BalanceState | null {
  if (balance == null) return null
  if (balance < 0) return 'below-zero'
  if (floor != null && balance < floor) return 'low'
  return 'ok'
}

export interface WeekRow {
  id: string
  weekStart: string
  openPoCents: number
  plannedCents: number
  workOrderCents: number
  outCents: number
  inCents: number
  netCents: number
  overdueCents: number
  balanceCents: number | null
  state: BalanceState | null
  items: CashItem[]
}

const outOf = (items: readonly CashItem[], kind: CashItemKind) => items.filter(i => i.kind === kind && i.cents < 0).reduce((a, i) => a - i.cents, 0)

/** One row per week, with the money out split by kind and the balance from the one running sum. */
export function weekRows(p: CashProjection): WeekRow[] {
  const split = p.buckets.map(b => {
    const openPoCents = outOf(b.items, 'PO_DUE')
    const plannedCents = outOf(b.items, 'REC_DUE')
    const workOrderCents = outOf(b.items, 'WO_DUE')
    const inCents = b.items.filter(i => i.cents > 0).reduce((a, i) => a + i.cents, 0)
    const outCents = openPoCents + plannedCents + workOrderCents
    return { b, openPoCents, plannedCents, workOrderCents, inCents, outCents, netCents: inCents - outCents }
  })
  const balances = runningBalances(p.cashOnHandCents, split.map(s => s.netCents))
  const floor = floorOf(p.cashOnHandCents)
  return split.map((s, i) => ({
    id: s.b.weekStart,
    weekStart: s.b.weekStart,
    openPoCents: s.openPoCents,
    plannedCents: s.plannedCents,
    workOrderCents: s.workOrderCents,
    outCents: s.outCents,
    inCents: s.inCents,
    netCents: s.netCents,
    overdueCents: s.b.overdueCents ?? 0,
    balanceCents: balances[i],
    state: balanceState(balances[i], floor),
    items: s.b.items,
  }))
}

export interface LowestPoint {
  balanceCents: number
  /** Every week whose balance is the lowest (ties: "weeks of 8 and 15 Feb"). */
  weeks: string[]
  floorCents: number
  state: BalanceState
}

/** The lowest balance over the horizon and the weeks it is reached. Null without cash on hand or weeks. */
export function lowestPoint(rows: readonly WeekRow[], cashOnHandCents: number | null): LowestPoint | null {
  const known = rows.filter(r => r.balanceCents != null)
  if (cashOnHandCents == null || !known.length) return null
  const min = Math.min(...known.map(r => r.balanceCents!))
  const floor = floorOf(cashOnHandCents)!
  return {
    balanceCents: min,
    weeks: known.filter(r => r.balanceCents === min).map(r => r.weekStart),
    floorCents: floor,
    state: balanceState(min, floor)!,
  }
}

/** "week of 8 Feb", "weeks of 8 and 15 Feb", "weeks of 28 Dec and 4 Jan", "weeks of 1, 8 and 15 Feb". */
export function weeksWords(weeks: readonly string[]): string {
  if (!weeks.length) return '—'
  if (weeks.length === 1) return `week of ${dayWords(weeks[0])}`
  const months = new Set(weeks.map(w => w.slice(0, 7)))
  const words = months.size === 1
    ? [...weeks.slice(0, -1).map(w => String(Number(w.slice(8, 10)))), dayWords(weeks[weeks.length - 1])]
    : weeks.map(w => dayWords(w))
  return `weeks of ${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`
}

/** The sentence under the meter (R12): "Lowest balance €2,482 (weeks of 8 and 15 Feb) · below the 20 % floor of €12,000". */
export function lowestWords(lp: LowestPoint): string {
  const where = `(${weeksWords(lp.weeks)})`
  const verdict = lp.state === 'below-zero'
    ? 'cash runs out: below €0'
    : lp.state === 'low' ? `below the 20 % floor of ${euros(lp.floorCents)}` : `above the 20 % floor of ${euros(lp.floorCents)}`
  return `Lowest balance ${euros(lp.balanceCents)} ${where} · ${verdict}`
}

// ── The tiles (R12: five; R12P: two) ────────────────────────────────────────────────────────────────────────────────

export interface CashTile { id: 'cash' | 'out' | 'in' | 'lowest' | 'end'; label: string; value: string; hint?: string; state?: BalanceState | null }

export function cashTiles(p: CashProjection, rows: readonly WeekRow[], horizon: number): CashTile[] {
  const sum = (f: (r: WeekRow) => number) => rows.reduce((a, r) => a + f(r), 0)
  const open = sum(r => r.openPoCents)
  const planned = sum(r => r.plannedCents)
  const wo = sum(r => r.workOrderCents)
  const lp = lowestPoint(rows, p.cashOnHandCents)
  const last = rows[rows.length - 1]
  const outHint = [`open POs ${euros(open)}`, `planned ${euros(planned)}`, ...(wo ? [`WO ${euros(wo)}`] : [])].join(' · ')
  return [
    { id: 'cash', label: 'Cash on hand', value: p.cashOnHandCents == null ? 'Not set' : euros(p.cashOnHandCents) },
    { id: 'out', label: `Money out · ${horizon} weeks`, value: euros(open + planned + wo), hint: outHint },
    { id: 'in', label: 'Money in · estimate', value: euros(sum(r => r.inCents)), hint: '30 d sales × price, spread' },
    {
      id: 'lowest', label: 'Lowest balance', value: lp ? euros(lp.balanceCents) : '—',
      hint: lp ? weeksWords(lp.weeks) : 'Type your cash on hand', state: lp?.state ?? null,
    },
    {
      id: 'end', label: last ? `End balance · ${dayWords(last.weekStart)}` : 'End balance',
      value: last?.balanceCents != null ? euros(last.balanceCents) : '—', hint: 'if every planned order is placed',
    },
  ]
}

// ── Bars (DayBars, stacked: open POs · planned orders · work orders) ────────────────────────────────────────────────

export const BAR_KEYS = [
  { id: 'open', label: 'Open POs', tone: 'cat-1' },
  { id: 'planned', label: 'Planned orders', tone: 'cat-2', hatch: true },
  { id: 'wo', label: 'Work orders', tone: 'cat-3' },
] as const

/** What a PO line's label names: "PO-2611 · Brescia Leather srl" (no "Overdue ·", no "(30d)"). */
export function itemWhat(item: CashItem): string {
  return item.label.replace(/^Overdue · /, '').replace(/\s*\(\d+d\)\s*$/, '').replace(/ \(work order\)$/, '')
}

/** The short name of a payment in a week line: "PO-2611", "XAVIA-HLM-BLK-M". */
const shortWhat = (item: CashItem) => itemWhat(item).split(' · ')[0]

/** "Week of 14 Dec: €12,820 out (PO-2611 rest, PO-2602, 1 planned order) · €2,850 in · balance €50,030". */
export function weekLine(r: WeekRow): string {
  const pos = r.items.filter(i => i.kind === 'PO_DUE').map(i => `${shortWhat(i)}${i.overdue ? ' (overdue)' : ''}`)
  const planned = r.items.filter(i => i.kind === 'REC_DUE').length
  const wos = r.items.filter(i => i.kind === 'WO_DUE').length
  const what = [...pos, ...(planned ? [plural(planned, 'planned order', 'planned orders')] : []), ...(wos ? [plural(wos, 'work order', 'work orders')] : [])]
  const out = `${euros(r.outCents)} out${what.length ? ` (${what.join(', ')})` : ''}`
  const bal = r.balanceCents == null ? '' : ` · balance ${euros(r.balanceCents)}`
  return `Week of ${dayWords(r.weekStart)}: ${out} · ${euros(r.inCents)} in${bal}`
}

export interface BarDay { id: string; value: number; label: string; parts: Record<'open' | 'planned' | 'wo', number> }

/** One stacked bar per week, in whole euros (the bar's height is money out). */
export function barDays(rows: readonly WeekRow[]): BarDay[] {
  return rows.map(r => ({
    id: r.weekStart,
    value: Math.round(r.outCents / 100),
    label: weekLine(r),
    parts: { open: Math.round(r.openPoCents / 100), planned: Math.round(r.plannedCents / 100), wo: Math.round(r.workOrderCents / 100) },
  }))
}

// ── Payments of a week (R12 right card) ─────────────────────────────────────────────────────────────────────────────

export const KIND_WORDS: Record<CashItemKind, string> = { PO_DUE: 'Open PO', REC_DUE: 'Planned', WO_DUE: 'Work order', SALES_FORECAST: 'Money in' }

export interface Payment { id: string; kind: CashItemKind; what: string; sub: string | null; payOn: string; cents: number; poNumber: string | null; refId: string | null }

/** Money out of the week, biggest first after overdue ones. Money in is not a payment. */
export function payments(r: WeekRow): Payment[] {
  return r.items
    .filter(i => i.cents < 0)
    .map((i, n) => {
      const what = itemWhat(i)
      const po = /^(PO-[\w-]+)/.exec(what)
      return {
        id: `${i.kind}-${i.refId ?? n}-${n}`,
        kind: i.kind,
        what,
        sub: i.kind === 'REC_DUE' ? 'Suggestion · not ordered yet' : i.kind === 'WO_DUE' ? 'Made in-house' : null,
        payOn: i.overdue ? 'Overdue' : dayWords(i.payableDate),
        cents: -i.cents,
        poNumber: po ? po[1] : null,
        refId: i.refId ?? null,
      }
    })
    .sort((a, b) => Number(b.payOn === 'Overdue') - Number(a.payOn === 'Overdue') || b.cents - a.cents)
}

/** The phone card's second line (R12P): the first two payments in words. */
export function phonePaymentsLine(r: WeekRow): string | null {
  const list = payments(r)
  if (!list.length) return null
  const words = list.slice(0, 2).map(p => `${p.what.split(' · ')[0]}${p.payOn === 'Overdue' ? ' (overdue)' : ''} ${euros(p.cents)}`)
  return list.length > 2 ? `${words.join(' · ')} · +${list.length - 2} more` : words.join(' · ')
}

// ── The week table's search and kind filter ─────────────────────────────────────────────────────────────────────────

export type WeekKind = 'open' | 'planned' | 'wo'
export const WEEK_KIND_WORDS: Record<WeekKind, string> = { open: 'Open POs', planned: 'Planned orders', wo: 'Work orders' }
const KIND_OF: Record<WeekKind, CashItemKind> = { open: 'PO_DUE', planned: 'REC_DUE', wo: 'WO_DUE' }

/** Weeks with a payment that matches the search (PO or SKU) and one of the kinds; no search and no kind → every week. */
export function filterWeeks(rows: readonly WeekRow[], q: string, kinds: readonly WeekKind[]): WeekRow[] {
  const needle = q.trim().toLowerCase()
  if (!needle && !kinds.length) return [...rows]
  const want = new Set(kinds.map(k => KIND_OF[k]))
  return rows.filter(r => r.items.some(i => i.cents < 0 && (!want.size || want.has(i.kind)) && (!needle || i.label.toLowerCase().includes(needle))))
}

// ── Cash on hand: typed euros ───────────────────────────────────────────────────────────────────────────────────────

/**
 * What the person typed in the € field → cents. "60,000", "60000", "60.000", "€ 60 000" → 6_000_000. Empty → null
 * (clears it). Whole euros only; a negative or non-number answers an error sentence.
 */
export function parseCash(text: string): { cents: number | null; error: string | null } {
  const t = text.replace(/[€\s]/g, '')
  if (!t) return { cents: null, error: null }
  if (/^-/.test(t)) return { cents: null, error: 'Cash on hand cannot be below 0.' }
  if (!/^\d{1,3}([.,]\d{3})*$|^\d+$/.test(t)) return { cents: null, error: 'Type whole euros, like 60,000.' }
  const euroWhole = Number(t.replace(/[.,]/g, ''))
  if (!Number.isSafeInteger(euroWhole * 100)) return { cents: null, error: 'That number is too big.' }
  return { cents: euroWhole * 100, error: null }
}

/** The field's text for a stored amount: 6_000_000 → "60,000"; null → "". */
export const cashText = (cents: number | null | undefined) => (cents == null ? '' : Math.round(cents / 100).toLocaleString('en-GB'))

/**
 * Save guard (no version on the server yet): the amount read now differs from the one the person started from →
 * someone saved first. The banner says what they saved; the person's number stays in the field.
 */
export function cashConflict(startedFrom: number | null, readNow: number | null, typed: number | null): string | null {
  if (startedFrom === readNow) return null
  const theirs = readNow == null ? 'cleared it' : `saved ${euros(readNow)}`
  const yours = typed == null ? 'Your empty field' : `Yours (${euros(typed)})`
  return `Someone changed this first: cash on hand was ${theirs}. ${yours} stays in the field until you save again.`
}

/** The week table as CSV (what is shown); with a what-if beside it, its numbers stand after today's. */
export function weeksCsv(rows: readonly WeekRow[], whatIf?: { name: string; byWeek: ReadonlyMap<string, WeekRow> } | null): string {
  const heads = ['Open POs (EUR)', 'Planned orders (EUR)', 'Work orders (EUR)', 'Money in (EUR)', 'Balance at week end (EUR)', 'State']
  const cells = (r: WeekRow | undefined) => (r ? [
    Math.round(r.openPoCents / 100), Math.round(r.plannedCents / 100), Math.round(r.workOrderCents / 100), Math.round(r.inCents / 100),
    r.balanceCents == null ? '' : Math.round(r.balanceCents / 100), r.state ? STATE_WORDS[r.state] : '',
  ] : heads.map(() => ''))
  return csvLines([
    ['Week of', ...heads, ...(whatIf ? heads.map(h => `If ${whatIf.name}: ${h}`) : [])],
    ...rows.map(r => [r.weekStart, ...cells(r), ...(whatIf ? cells(whatIf.byWeek.get(r.id)) : [])]),
  ])
}

// ── "If …": a what-if beside today's plan ───────────────────────────────────────────────────────────────────────────

/** The weeks of the what-if, by the same sums; null: none is on. */
export const ifRows = (p: CashProjection): WeekRow[] | null => (p.scenario ? weekRows({ ...p, buckets: p.scenario.buckets }) : null)

/** "€3,200 → €4,100"; the same on both sides, or no what-if: once. */
export const pair = (today: number | null, whatIf: number | null | undefined, words: (n: number) => string = euros): string => {
  const say = (n: number | null) => (n === null ? '—' : words(n))
  return whatIf === undefined || whatIf === today ? say(today) : `${say(today)} → ${say(whatIf)}`
}
/** No amount is a dash. */
export const orDash = (n: number): string => (n ? euros(n) : '—')
/** The same with a what-if beside it: a dash only when nothing stands on both sides ("€0 → €14,600"). */
export const pairOrDash = (today: number, whatIf: number | undefined): string => (!today && !whatIf ? '—' : pair(today, whatIf))

/** What the what-if does to these weeks, in two sentences at most; `short` (a phone): only the two amounts that matter. */
export function ifWords(i: CashIf, rows: readonly WeekRow[], other: readonly WeekRow[], cash: number | null, short = false): string {
  const what = [
    ...(i.ordersChanged ? [`${plural(i.ordersChanged, 'planned order changes', 'planned orders change')}`] : []), ...(i.openOrdersLater ? [`${plural(i.openOrdersLater, 'open order comes and is paid later', 'open orders come and are paid later')}`] : []),
    ...(i.salesChanged ? ['the sales bring in another amount'] : []),
  ]
  const missing = i.costNotKnown ? ` The cost of ${plural(i.costNotKnown, 'SKU', 'SKUs')} is not known: ${i.costNotKnown === 1 ? 'its payment is' : 'their payments are'} missing.` : ''
  if (!what.length) return `It changes nothing that you pay or get in these weeks.${missing}`
  const sum = (list: readonly WeekRow[]) => list.reduce((n, r) => n + r.outCents, 0), a = lowestPoint(rows, cash), b = lowestPoint(other, cash)
  const lowest = a && b ? `. Lowest balance: ${pair(a.balanceCents, b.balanceCents)} (${weeksWords(b.weeks)})` : ''
  const words = what.join(', ')
  if (short) return `Money out: ${pair(sum(rows), sum(other))}${lowest}.${missing}`
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}. Money out: ${pair(sum(rows), sum(other))}${lowest}.${missing}`
}

export type IfView = 'out' | 'balance'
/** The two bars (money out) or the two lines (balance at the end) of each week, in whole euros. */
export const ifPoints = (rows: readonly WeekRow[], other: readonly WeekRow[], view: IfView): Array<{ week: string; today: number; whatIf: number }> =>
  rows.map((r, i) => {
    const of = (x: WeekRow | undefined) => Math.round(((view === 'out' ? x?.outCents : x?.balanceCents) ?? 0) / 100)
    return { week: dayWords(r.weekStart), today: of(r), whatIf: of(other[i]) }
  })

export interface PaymentPair { id: string; payment: Payment; todayCents: number | null; ifCents: number | null }
/** The payments of a week, today's plan and the what-if side by side; one that is on one side only has a dash on the other. */
export function paymentPairs(today: WeekRow, whatIf: WeekRow | undefined): PaymentPair[] {
  const key = (p: Payment) => `${p.refId ?? p.what}:${p.kind === 'WO_DUE' ? 'REC_DUE' : p.kind}`
  const other = new Map((whatIf ? payments(whatIf) : []).map(p => [key(p), p]))
  const mine = payments(today).map((p): PaymentPair => { const twin = other.get(key(p)); other.delete(key(p)); return { id: key(p), payment: p, todayCents: p.cents, ifCents: twin?.cents ?? null } })
  return [...mine, ...[...other].map(([id, p]): PaymentPair => ({ id, payment: p, todayCents: null, ifCents: p.cents }))]
}

export { weekWords }
