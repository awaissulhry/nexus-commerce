/**
 * The sales numbers of GET /api/dashboard/overview (the page "Today"), from the one book (services/numbers): without VAT, no
 * cancelled orders, every currency in euro, on the day and hour of the business. The route only places them in its answer.
 */
import { readBook, tally, total, type Book, type Fact, type Totals } from '../numbers/numbers.js'
import { dayAndHour, dayOf } from '../numbers/period.js'
import { readingContext, type Reading } from '../numbers/sales.js'

const euro = (cents: number) => Math.round(cents) / 100

export interface OverviewSales {
  current: Totals
  before: Totals
  /** Sales, orders and pieces per channel. */
  byChannel: Map<string, { revenue: number; orders: number; units: number }>
  /** The same per "CHANNEL:market". */
  byMarketplace: Map<string, { revenue: number; orders: number }>
  topProducts: Array<{ sku: string; productId: string | null; units: number; revenue: number }>
  byCountry: Array<{ country: string; orders: number; revenue: number }>
  /** Monday to Sunday × 24 hours. */
  heatmap: number[][]
  /** One point of the small lines: a day, or an hour ("2026-10-05T09"). */
  point: (at: Date, hours: boolean) => { key: string; revenue: number; orders: number; units: number; channels: Record<string, number> }
  channels: string[]
  /** Pieces with a known cost, of all pieces, in percent. */
  costKnownPct: number
}

const rangeOf = (from: Date, to: Date, ctx: Reading) => ({ from, to, firstDay: dayOf(from, ctx.place.timeZone), lastDay: dayOf(new Date(to.getTime() - 1), ctx.place.timeZone) })
const ofSales = (book: Book, keyOf: (fact: Fact) => string | null) => tally(book, (f) => (f.kind === 'SALE' ? keyOf(f) : null))

export async function overviewSales(window: { from: Date; to: Date; prevFrom: Date; prevTo: Date }): Promise<OverviewSales> {
  const ctx = await readingContext()
  const zone = ctx.place.timeZone
  const [book, before] = await Promise.all([
    readBook(rangeOf(window.from, window.to, ctx), { channels: [], markets: [] }, { ctx }),
    readBook(rangeOf(window.prevFrom, window.prevTo, ctx), { channels: [], markets: [] }, { ctx, costs: false }),
  ])
  const row = (t: Totals) => ({ revenue: euro(t.sales), orders: t.orders, units: t.pieces })
  const all = total(book)
  const heatmap = Array.from({ length: 7 }, () => new Array<number>(24).fill(0))
  for (const [key, t] of ofSales(book, (f) => (f.hour !== null && f.hour >= 0 ? `${f.day}|${f.hour}` : null))) {
    const [day, hour] = key.split('|')
    heatmap[(new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7][Number(hour)] += euro(t.sales)
  }
  const channels = [...ofSales(book, (f) => f.channel).keys()]
  const points = { day: ofSales(book, (f) => f.day), hour: ofSales(book, (f) => `${f.day}T${String(f.hour).padStart(2, '0')}`) }
  const perChannel = { day: ofSales(book, (f) => `${f.channel}|${f.day}`), hour: ofSales(book, (f) => `${f.channel}|${f.day}T${String(f.hour).padStart(2, '0')}`) }
  return {
    current: all,
    before: total(before),
    byChannel: new Map([...ofSales(book, (f) => f.channel)].map(([key, t]) => [key, row(t)])),
    byMarketplace: new Map([...ofSales(book, (f) => `${f.channel}:${f.market}`)].map(([key, t]) => [key, row(t)])),
    topProducts: [...ofSales(book, (f) => `${f.sku}|${f.productId ?? ''}`)].sort((a, b) => b[1].sales - a[1].sales).slice(0, 10)
      .map(([key, t]) => ({ sku: key.slice(0, key.lastIndexOf('|')), productId: key.slice(key.lastIndexOf('|') + 1) || null, units: t.pieces, revenue: euro(t.sales) })),
    byCountry: [...ofSales(book, (f) => f.country ?? 'Unknown')].map(([country, t]) => ({ country, orders: t.orders, revenue: euro(t.sales) })).sort((a, b) => b.orders - a.orders).slice(0, 8),
    heatmap,
    channels,
    point(at, hours) {
      const { day, hour } = dayAndHour(at, zone)
      const key = hours ? `${day}T${String(hour).padStart(2, '0')}` : day
      const t = (hours ? points.hour : points.day).get(key)
      return { key, revenue: euro(t?.sales ?? 0), orders: t?.orders ?? 0, units: t?.pieces ?? 0, channels: Object.fromEntries(channels.map((c) => [c, euro((hours ? perChannel.hour : perChannel.day).get(`${c}|${key}`)?.sales ?? 0)])) }
    },
    costKnownPct: all.pieces > 0 ? ((all.pieces - all.notCountedPieces) / all.pieces) * 100 : 0,
  }
}

/** What a goal of the old page counts since a moment. */
export async function salesSince(from: Date): Promise<{ revenue: number; orders: number; units: number }> {
  const ctx = await readingContext()
  const t = total(await readBook(rangeOf(from, new Date(), ctx), { channels: [], markets: [] }, { ctx, costs: false }))
  return { revenue: euro(t.sales), orders: t.orders, units: t.pieces }
}
