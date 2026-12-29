/** Insights — the sums and places that the pages work out themselves, as pure functions. The numbers come from the API; nothing here makes a second truth. */
import type { DayNote, DayPoint, LookLine, ProfitAnswer, ProfitNumbers, RuleExample, TakingsAnswer, TakingsWhy, TaxAnswer } from './answers'
import { writeChoice, type Choice } from './choice'
import { dayWords, weekday } from './words'

// ── the chart ───────────────────────────────────────────────────────────────────────────────────────────────────

export interface ChartPoint { key: string; day: string; now: number; before: number; orders: number; profit: number | null }
/** More bars than this are too thin to read: then one bar is a week. */
export const MOST_BARS = 62
export const PHONE_BARS = 14

const monday = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - weekday(day) * 86_400_000).toISOString().slice(0, 10)

export function chartPoints(days: readonly DayPoint[], options: { phone?: boolean; withYear?: boolean } = {}): { by: 'DAY' | 'WEEK'; points: ChartPoint[]; first: string; last: string } {
  // Nothing before: half a chart of nothing would only push the days together.
  const own = days.some((d) => d.part !== 'NOW' && (d.sales || d.orders || d.refunds)) ? days : days.filter((d) => d.part === 'NOW')
  const wanted = options.phone && own.length <= MOST_BARS ? own.slice(-PHONE_BARS) : own
  const byWeek = wanted.length > MOST_BARS
  const label = (day: string, part: DayPoint['part']) => (options.withYear && part === 'BEFORE' ? `${dayWords(day)} ${day.slice(2, 4)}` : dayWords(day))
  const points = new Map<string, ChartPoint>()
  for (const d of wanted) {
    const key = byWeek ? monday(d.day) : d.day
    const p = points.get(key) ?? { key, day: label(key, d.part), now: 0, before: 0, orders: 0, profit: null }
    if (d.part === 'NOW') p.now += d.sales / 100
    else p.before += d.sales / 100
    p.orders += d.orders
    if (d.profit !== null && d.profit !== undefined) p.profit = (p.profit ?? 0) + d.profit / 100
    points.set(key, p)
  }
  const all = [...points.values()]
  return { by: byWeek ? 'WEEK' : 'DAY', points: options.phone ? all.slice(-PHONE_BARS) : all, first: wanted[0]?.day ?? '', last: wanted[wanted.length - 1]?.day ?? '' }
}

export interface PlacedNote extends DayNote { index: number; lane: 0 | 1 | null; side: 'start' | 'end'; words: string }
const SIGN = 6.1
/** Longer words are cut on the chart; the tip has them all. */
const MOST_SIGNS = 30
const cut = (text: string) => (text.length <= MOST_SIGNS ? text : `${text.slice(0, MOST_SIGNS - 1).trimEnd()}…`)

/**
 * Where each note stands above the chart: two lanes, so that two notes near each other never lie on each other. A note
 * without room keeps its line and its words in the tip (`lane: null`). `width` = the drawing area in px.
 */
export function placeNotes(notes: readonly DayNote[], points: readonly ChartPoint[], by: 'DAY' | 'WEEK', width: number): PlacedNote[] {
  const taken: { from: number; to: number }[][] = [[], []]
  const step = width / Math.max(1, points.length)
  const free = (lane: number, from: number, to: number) => from >= -40 && to <= width + 50 && taken[lane].every((t) => to + 8 < t.from || from > t.to + 8)
  // The notes of people first, then the newest: when the room ends, an old note of Nexus loses its words, not theirs.
  const order = [...notes].sort((a, b) => Number(b.kind === 'PERSON') - Number(a.kind === 'PERSON') || b.day.localeCompare(a.day))
  return order.flatMap((n): PlacedNote[] => {
    const index = points.findIndex((p) => p.key === (by === 'WEEK' ? monday(n.day) : n.day))
    if (index < 0) return []
    const words = cut(n.text)
    const at = (index + 0.5) * step, long = (dayWords(n.day).length + words.length + 1) * SIGN + 12
    for (const lane of [0, 1] as const) for (const side of ['start', 'end'] as const) {
      const [from, to] = side === 'start' ? [at, at + long] : [at - long, at]
      if (!free(lane, from, to)) continue
      taken[lane].push({ from, to })
      return [{ ...n, index, lane, side, words }]
    }
    return [{ ...n, index, lane: null, side: 'start', words }]
  }).sort((a, b) => a.index - b.index)
}

// ── "What to look at" ───────────────────────────────────────────────────────────────────────────────────────────

/** Where the button of a line goes. Sales takes the channel and market of the line, and the days that are on the screen now. */
export function lookTarget(to: LookLine['to'], now: Choice): string {
  switch (to.place) {
    case 'SALES': { const query = new URLSearchParams(writeChoice({ ...now, channel: to.channel ?? '', market: to.market ?? '' })).toString(); return `/insights/sales${query ? `?${query}` : ''}` }
    case 'PROFIT': return `/insights/profit?show=${to.show === 'NO_COST' ? 'nocost' : 'loss'}`
    case 'SIZES': return `/insights/sales?show=back&size=${encodeURIComponent(to.productId ?? '')}#sizes`
    case 'PURCHASE_ORDER': return `/fulfillment/replenishment/purchase-orders?view=all&po=${encodeURIComponent(to.id ?? '')}`
    case 'REPLENISHMENT': return to.sku ? `/fulfillment/replenishment?sku=${encodeURIComponent(to.sku)}` : '/fulfillment/replenishment'
  }
}

// ── "What if" ───────────────────────────────────────────────────────────────────────────────────────────────────

export interface WhatIfInput { price: number; pieces: number; ads: number; cost: number }
export const NO_CHANGE: WhatIfInput = { price: 0, pieces: 0, ads: 0, cost: 0 }
export interface WhatIfBase extends Pick<ProfitNumbers, 'pieces' | 'sales' | 'refunds' | 'fees' | 'shipping' | 'returnLabels' | 'ads' | 'goods' | 'profit' | 'margin'> { notCounted: number; notCountedSales: number; notCountedPieces: number }

/**
 * The same profit with other prices, pieces, ads and costs, in percent. Fees and refunds follow the money; all labels and goods
 * follow the pieces. What is not counted today (sizes without a cost) stays out, its pieces too: their profit is not in the
 * sum, so "for one piece" is shared over the others. Null: the profit is not known.
 */
export function whatIf(base: WhatIfBase, v: WhatIfInput): { profit: number; margin: number | null; perPiece: number | null } | null {
  if (base.profit === null || base.goods === null) return null
  const pieces = 1 + v.pieces / 100, money = (1 + v.price / 100) * pieces
  const profit = Math.round((base.sales - base.refunds - base.fees - base.notCounted) * money - (base.shipping + base.returnLabels) * pieces - base.ads * (1 + v.ads / 100) - base.goods * (1 + v.cost / 100) * pieces)
  const counted = (base.sales - base.notCountedSales) * money, own = (base.pieces - base.notCountedPieces) * pieces
  return { profit, margin: counted > 0 ? Math.round((profit / counted) * 1000) / 10 : null, perPiece: own > 0 ? Math.round(profit / own) : null }
}

// ── small things ────────────────────────────────────────────────────────────────────────────────────────────────

/** good, bad or neither, for a change; `good` says which way is good. */
export type ChangeTone = 'positive' | 'negative' | 'neutral'
export const changeTone = (value: number | null, good: 'up' | 'down' | null): ChangeTone => (value === null || good === null || Math.abs(value) < 0.05 ? 'neutral' : value > 0 === (good === 'up') ? 'positive' : 'negative')

/** The shade of a size, 0 (nothing sold) to 4 (the best size of its product). */
export const soldShade = (sold: number, best: number) => (sold <= 0 ? 0 : Math.max(1, Math.ceil((sold / Math.max(1, best)) * 4)))

/** Does a row match what was typed? Every word must stand in it. */
export const matches = (typed: string, ...texts: (string | null | undefined)[]): boolean => {
  const all = texts.filter(Boolean).join(' ').toLowerCase()
  return typed.toLowerCase().split(/\s+/).filter(Boolean).every((word) => all.includes(word))
}

/** One order both ways, for the look before "Turn on" or "Turn off": each line, then all. null: not on the paper. */
export function ruleRows({ lines, goods, paid }: RuleExample, on: boolean): { id: string; name: string; today: number | null; then: number | null }[] {
  const row = (id: string, name: string, bare: number | null, full: number) => ({ id, name, today: on ? full : bare, then: on ? bare : full })
  const NAME = { SHIPPING: 'Shipping', OTHER: 'Shipping and other amounts' }
  return [...lines.map((l, i) => row(String(i), l.kind === 'ITEM' ? `${l.pieces} × ${l.name}` : NAME[l.kind], l.goods, l.paid)), row('all', 'All', goods, paid)]
}

/** Why an order is not in the takings, as a line of a list and in the middle of a sentence. */
export const OUTSIDE: Record<TakingsWhy, { line: string; words: string }> = {
  NO_COUNTRY: { line: 'No country known', words: 'without a country' }, OTHER_MONEY: { line: 'Paid in another money', words: 'in another money' }, AREA: { line: 'Goes to Livigno or Campione', words: 'to Livigno or Campione' },
  ABROAD: { line: 'Goes to another country', words: 'to another country' }, COMPANY: { line: 'A company: it gets an invoice', words: 'of companies' }, PAID_BACK: { line: 'Paid back whole', words: 'paid back whole' }, BIN: { line: 'In the recycle bin', words: 'in the recycle bin' },
}
type FileSide = TakingsAnswer['days'][number]['file']
/** "3 orders: 2 to another country, 1 in the recycle bin"; with one reason "1 order to another country"; null when nothing stands outside. */
export function outsideWords(sides: readonly Pick<FileSide, 'outside'>[]): string | null {
  const by = new Map<TakingsWhy, number>()
  for (const side of sides) for (const o of side.outside) by.set(o.why, (by.get(o.why) ?? 0) + o.orders.length)
  const all = [...by.values()].reduce((a, b) => a + b, 0)
  if (by.size === 1) return `${all} ${all === 1 ? 'order' : 'orders'} ${OUTSIDE[[...by.keys()][0]].words}`
  return all ? `${all} ${all === 1 ? 'order' : 'orders'}: ${[...by].map(([why, n]) => `${n} ${OUTSIDE[why].words}`).join(', ')}` : null
}

/** Under the name on an invoice: who buys, and that the same sale can stand in the takings too. */
export const invoiceBuyerWords = (i: Pick<TaxAnswer['invoices'][number], 'buyer' | 'takings'>): string =>
  [{ COMPANY: 'Company', PRIVATE: 'Private', NOT_MARKED: 'Not marked' }[i.buyer], i.takings === 'FILE' && 'in the takings too', i.takings === 'EBAY' && 'eBay: perhaps in the takings too'].filter(Boolean).join(', ')

/** The eBay sums of each day for a spreadsheet: one line for a day and a VAT rate, with a dot in the numbers. */
export function ebayTakingsText(days: ReadonlyArray<{ day: string; ebay: { orders: number; byRate: ReadonlyArray<{ rate: number; net: number; vat: number }> } }>): string {
  const money = (cents: number) => (cents / 100).toFixed(2)
  return [['Day', 'eBay orders', 'VAT %', 'Without VAT', 'VAT', 'With VAT'], ...days.flatMap((d) => d.ebay.byRate.map((r) => [d.day, String(d.ebay.orders), String(r.rate), money(r.net), money(r.vat), money(r.net + r.vat)]))].map((row) => row.join('\t')).join('\n')
}

/** What Profit and Tax say while Nexus reads the older days of Amazon's money again: what is not done yet, and what that does to the numbers. */
export function amazonAgainWords({ doneFrom, nightsLeft, lastStop }: NonNullable<ProfitAnswer['amazonAgain']>, page: 'profit' | 'tax' = 'profit'): string {
  return [
    `It does so by itself, 30 days each night. Days before ${dayWords(doneFrom)} are not done yet: some refunds and fees can be missing there, so ${page === 'tax' ? 'the VAT to pay can be too high. Download the files for the accountant when this is done' : 'the profit can be too high'}.`,
    `You have nothing to do. ${nightsLeft === 1 ? 'One more night.' : `${nightsLeft} more nights.`}`,
    lastStop === 'TOO_OFTEN' ? 'Last night Amazon said “too many calls”. Nexus goes on tonight.' : lastStop === 'NO_ANSWER' ? 'Last night Amazon did not answer. Nexus tries again tonight.' : '',
  ].filter(Boolean).join(' ')
}
