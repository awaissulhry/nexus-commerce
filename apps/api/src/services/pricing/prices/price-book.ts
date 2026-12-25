/**
 * The parts of the one price sum (`@nexus/shared/price-keep`) that change slowly: fees, parcels, returns, money rates, VAT.
 * They come from the numbers of Insights (`services/numbers`), so a price and its profit later are worked out the same way.
 * Read once for all prices and kept for ten minutes.
 *
 *   fee       what Amazon says for this very product (`referralFeePercent`, `estimatedFbaFee`), else the share this business
 *             really paid in 90 days, else the list price of the channel
 *   shipping  the usual label to that country; nothing for a parcel that Amazon sends: it is in the fee
 *   returns   of 100 € sold in the last 90 days (without VAT), how much went back to buyers; 3 % while there are few orders
 */
import type { PriceParts } from '@nexus/shared/price-keep'
import { WorkspaceCache } from '../../../lib/workspace-cache.js'
import { readCostBook, type CostBook } from '../../numbers/costs.js'
import { addDays, dayOf, rangeOfDays } from '../../numbers/period.js'
import { readRefunds } from '../../numbers/refunds.js'
import { readSales, readingContext, type Reading } from '../../numbers/sales.js'
import { vatPercentOn } from '../../numbers/vat.js'

export type FeeHow = 'CHANNEL' | 'MEASURED' | 'LIST'
export interface PriceBook {
  ctx: Reading
  today: string
  costs: Pick<CostBook, 'feeShare' | 'usualLabel'>
  returnsShare: number
  /** Orders behind the share of returns; below 20 it says too little, and 3 % is taken. */
  returnsKnown: boolean
  /** Pieces sold in the last 30 days, with today. */
  sold: ReadonlyMap<string, number>
}

const KEEP_MS = 10 * 60_000
const MIN_ORDERS = 20
/** Too few orders to know: a new shop gets something back too, so a price is not worked out as if nothing ever did. */
export const USUAL_RETURNS = 0.03
const books = new WorkspaceCache<'book', { at: number; book: Promise<PriceBook> }>(1)

export function priceBook(now = new Date(), fresh = false): Promise<PriceBook> {
  const held = books.get('book')
  if (held && !fresh && now.getTime() - held.at < KEEP_MS) return held.book
  const book = readPriceBook(now)
  books.set('book', { at: now.getTime(), book })
  // A failed read is not kept.
  book.catch(() => { if (books.get('book')?.book === book) books.delete('book') })
  return book
}

async function readPriceBook(now: Date): Promise<PriceBook> {
  const ctx = await readingContext()
  const today = dayOf(now, ctx.place.timeZone)
  const range = rangeOfDays(addDays(today, -89), today, ctx.place.timeZone)
  const [costs, lines, refunds] = await Promise.all([readCostBook({ from: now, to: now }, ctx), readSales(range, ctx), readRefunds(range, ctx)])
  const from30 = addDays(today, -29)
  const sold = new Map<string, number>()
  let sales = 0
  const orders = new Set<string>()
  for (const l of lines) {
    sales += l.netEur ?? 0
    if (l.orderId) orders.add(l.orderId)
    if (l.productId && l.day >= from30) sold.set(l.productId, (sold.get(l.productId) ?? 0) + l.pieces)
  }
  const back = refunds.lines.reduce((s, r) => s + (r.netEur ?? 0), 0)
  const returnsKnown = orders.size >= MIN_ORDERS && sales > 0
  return { ctx, today, costs, returnsShare: returnsKnown ? Math.min(0.5, Math.round((back / sales) * 1000) / 1000) : USUAL_RETURNS, returnsKnown, sold }
}

export interface PartsInput {
  channel: string
  marketplace: string
  currency: string
  fba: boolean
  /** In euro cents, without VAT. */
  costCents: number | null
  /** Amazon's own answer for this product: 15 = 15 %. */
  referralPercent: number | null
  /** In the money of the market. */
  fbaFeeCents: number | null
}
export interface PartsHow { fee: FeeHow; vat: 'KNOWN' | 'ESTIMATE' }

/** The parts of one price, or null when the money of the market has no rate (then nothing can be worked out). */
export function partsOf(book: PriceBook, p: PartsInput): { parts: PriceParts; how: PartsHow } | null {
  const perEuro = book.ctx.perEuro(p.currency, book.today)
  if (!perEuro) return null
  const euro = (value: number | null) => (value === null ? null : Math.round(value * perEuro))
  // A shop that sells everywhere: the rate at home, as the business itself counts it.
  const country = /^[A-Z]{2}$/.test(p.marketplace) ? (p.marketplace === 'GB' ? 'UK' : p.marketplace) : book.ctx.home
  const vat = vatPercentOn(book.ctx.rates, country, null, book.today)
  const own = p.referralPercent !== null && p.referralPercent > 0 && (!p.fba || (p.fbaFeeCents ?? 0) > 0)
  const usual = own ? null : book.costs.feeShare(p.channel, p.marketplace, p.fba)
  return {
    parts: {
      vatPercent: vat.percent ?? vat.usualPercent ?? 0,
      feeShare: own ? p.referralPercent! / 100 : Math.round(usual!.share * 10_000) / 10_000,
      feeCents: own ? (p.fba ? p.fbaFeeCents! : 0) : euro(usual!.perOrderCents)!,
      shippingCents: p.fba ? 0 : euro(book.costs.usualLabel(country)),
      returnsShare: book.returnsShare,
      costCents: euro(p.costCents),
    },
    how: { fee: own ? 'CHANNEL' : usual!.measured ? 'MEASURED' : 'LIST', vat: vat.percent === null ? 'ESTIMATE' : 'KNOWN' },
  }
}
