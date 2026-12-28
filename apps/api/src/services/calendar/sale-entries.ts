/** Sales and price changes of the Calendar: the rows of Pricing › Sales and offers, put on their days. The sums are the list's own. */
import { addDays } from '../numbers/period.js'
import { salesList, type SaleRow } from '../pricing/sales/sales-read.js'
import { longDay, many, within, type Ask, type Entry } from './types.js'

const cash = (value: number, currency: string | null) => new Intl.NumberFormat('en-GB', { style: 'currency', currency: currency ?? 'EUR' }).format(value).replace('.00', '')
/** "−15 %" · "−€10" · "€89.90" · "−8 % for 2+" */
export function howWords({ how }: Pick<SaleRow, 'how'>): string {
  if (how.type === 'PERCENT') return minus(`${how.value} %`)
  if (how.type === 'AMOUNT') return minus(cash(how.value ?? 0, how.currency))
  if (how.type === 'TIERS') return (how.tiers ?? []).map((t) => `${minus(`${t.percentOff} %`)} for ${t.minQty}+`).join(', ')
  return how.value === null ? '' : cash(how.value, how.currency)
}
/** Shopify has no sale dates: the day after the sale Nexus puts the old prices in again. */
const ofShopify = (r: SaleRow) => r.kind === 'SALE' && r.where.some((k) => k.startsWith('SHOPIFY:'))

export async function saleEntries(ask: Ask): Promise<Entry[]> {
  const { rows } = await salesList(ask.viewer.seesMoney, ask.now)
  return rows.flatMap((r): Entry[] => {
    if (!r.firstDay) return []
    const place = r.whereNames.length === 1 ? `, ${r.whereNames[0]}` : '', open = { label: r.kind === 'PRICE_CHANGE' ? 'Open the price change' : 'Open the sale', href: `/pricing/sales?sale=${encodeURIComponent(r.id)}` }
    const products = r.productCount === 1 && r.products[0] ? r.products[0].name : many(r.productCount, 'product')
    const facts: Entry['facts'] = [['Where', r.whereNames.join(', ') || 'Nowhere']]
    if (r.kind === 'PRICE_CHANGE') {
      // Sizes with different new prices: from the lowest to the highest.
      const span = (low?: number | null, most?: number) => `${money(low, r.how.currency)}${most === undefined ? '' : `–${money(most, r.how.currency)}`}`, to = span(r.how.toCents, r.how.toMost)
      if (r.when === 'ENDED' && r.state.code !== 'NOT_SENT') return within({ from: r.firstDay, until: null }, ask) ? [line({ id: `price:${r.id}`, kind: 'price', from: r.firstDay, text: `${short(products)} ${to}`, title: `${products}: ${to}`, detail: r.state.words, owner: open, lock: 'It has happened', facts })] : []
      return within({ from: r.firstDay, until: null }, ask) ? [line({ id: `price:${r.id}`, kind: 'price', from: r.firstDay, text: `${short(products)} ${to}`, title: `${products}: ${span(r.how.fromCents, r.how.fromMost)} → ${to}`, detail: `The new price starts at midnight and stays. ${many(r.sizes, 'size')}.`, owner: open, tone: r.state.code === 'NOT_SENT' ? 'now' : null, facts: r.lowest ? [...facts, ['Lowest margin', percent(r.lowest.margin)]] : facts })] : []
    }
    // An offer without a last day runs every day: it stands in "Every day", not as a bar without an end.
    if (r.kind === 'BUY_MORE' && !r.lastDay) return []
    const until = r.lastDay && r.lastDay > r.firstDay ? r.lastDay : r.lastDay ? null : r.when === 'ENDED' ? null : addDays(ask.until, 1)
    const notBack = r.state.code === 'NOT_BACK'
    if (r.sold) facts.push(['Sold', `${r.sold.pieces}, before ${r.sold.before}`])
    if (r.lowest) facts.push(['Lowest margin', `${percent(r.lowest.margin)}${r.productCount > 1 ? `, ${r.lowest.name}` : ''}`])
    if (r.stock) facts.push(['Stock', r.stock.needed > r.stock.here ? `Short: ${r.stock.here} here, about ${r.stock.needed} needed` : `Enough: ${r.stock.here}`])
    const lock = r.when === 'ENDED' ? 'It is over' : r.kind === 'SALE' ? null : r.kind === 'TYPED' ? 'Typed on the product. Change it there' : r.kind === 'EVENT' ? 'It belongs to an event and starts by itself' : 'eBay cannot move an offer. End it and make a new one'
    const sale = line({ id: `sale:${r.id}`, kind: 'sale', from: r.firstDay, until, text: `${r.kind === 'TYPED' ? short(r.name) : r.name} ${howWords(r)}${place}`, title: r.kind === 'TYPED' ? short(r.name) : r.name, detail: `${products}, ${many(r.sizes, 'size')} in ${many(r.where.length, 'market')}. ${r.state.words}.`.replace('..', '.'), owner: open, lock, tone: notBack || r.state.code === 'NOT_SENT' ? 'now' : null, facts })
    const back = ofShopify(r) && r.lastDay && r.when !== 'ENDED' ? addDays(r.lastDay, 1) : null
    return [
      ...(within(sale, ask) ? [sale] : []),
      ...(back && within({ from: back, until: null }, ask) ? [line({ id: `back:${r.id}`, kind: 'price', from: back, text: 'Shopify prices back', title: `Shopify: the prices of before “${r.name}”`, detail: `Shopify has no sale dates, so Nexus puts the old prices in again after ${longDay(r.lastDay!)}.`, owner: open, lock: 'It follows the end of the sale', facts: [['Where', 'Shopify']] })] : []),
    ]
  })
}
/** Offers that run without a last day. */
export async function endlessOffers(ask: Ask): Promise<string[]> {
  const { rows } = await salesList(false, ask.now)
  return rows.filter((r) => r.kind === 'BUY_MORE' && r.when === 'RUNNING' && !r.lastDay).map((r) => `“${r.name}” runs, no last day`)
}

const money = (cents: number | null | undefined, currency: string | null) => (cents === null || cents === undefined ? 'a new price' : new Intl.NumberFormat('en-GB', { style: 'currency', currency: currency ?? 'EUR' }).format(cents / 100))
/** One minus in front, never two. */
const minus = (words: string) => `−${words.replace(/^[-−]+/, '')}`
const percent = (n: number) => `${Math.round(n)} %`.replace('-', '−')
const short = (name: string) => name.split(/,| [–|-] /)[0].trim()
const line = (e: Partial<Entry> & Pick<Entry, 'id' | 'kind' | 'from' | 'text' | 'title'>): Entry => ({ until: null, detail: '', owner: null, lock: null, tone: null, facts: [], source: null, ...e })
