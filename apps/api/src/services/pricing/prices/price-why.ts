/** "Why this price?" for one price: which one wins and which stand behind it, the prices of before, the last sends, the other sellers. */
import prisma from '../../../db.js'
import { userNames } from '../../pim/publication-history/users.js'
import { addDays, startOf } from '../../numbers/period.js'
import { todayIn, zoneOfMarket } from '../sale-days.js'
import { lowestIn, priceHistory } from './lowest-price.js'
import { money } from './price-change.js'
import { cents } from './price-now.js'
import { readPriceTable, type PriceTable } from './prices-read.js'
import { dayWords } from '../days-words.js'

export interface WhyStep { key: 'SALE' | 'OWN' | 'AUTO' | 'MASTER'; name: string; words: string; priceCents: number | null; state: 'WINS' | 'WAITS' | 'NOT_SET' | 'BEHIND' }
export interface PriceWhy {
  listingId: string
  sentence: string
  steps: WhyStep[]
  /** The normal price over time, oldest first, and the sales laid over it. */
  history: Array<{ from: string; priceCents: number; by: string | null; words: string }>
  sales: Array<{ from: string; to: string; priceCents: number; name: string | null }>
  /** The old price a sale that starts today must show (EU rule). */
  lowest30Cents: number | null
  /** The last sends, newest first. */
  sends: Array<{ at: string; priceCents: number | null; state: string; words: string | null }>
  sellers: Array<{ at: string; ours: boolean; priceCents: number | null; lowestCents: number | null }>
}

export async function whyThisPrice(listingId: string, viewer: string | null, now = new Date()): Promise<PriceWhy | null> {
  const table: PriceTable = await readPriceTable(now, { only: [listingId] })
  const size = table.rows[0]?.sizes[0]
  const [key, cell] = Object.entries(size?.cells ?? {})[0] ?? []
  if (!size || !cell || !key) return null
  const column = table.columns.find((c) => c.key === key)!
  const place = { listingId, productId: size.productId, channel: column.channel, marketplace: column.market, normalCents: cell.normalCents }
  const [histories, master, sends, boxes] = await Promise.all([
    priceHistory([place], 400),
    prisma.auditLog.findFirst({ where: { entityType: 'Product', entityId: size.productId, metadata: { path: ['field'], equals: 'basePrice' } }, orderBy: { createdAt: 'desc' }, select: { userId: true, createdAt: true } }),
    prisma.outboundSyncQueue.findMany({ where: { channelListingId: listingId, syncType: 'PRICE_UPDATE', syncStatus: { not: 'CANCELLED' } }, orderBy: { createdAt: 'desc' }, take: 5, select: { createdAt: true, syncedAt: true, syncStatus: true, errorMessage: true, payload: true } }),
    column.channel === 'AMAZON' ? prisma.buyBoxHistory.findMany({ where: { productId: size.productId, channel: 'AMAZON', marketplace: column.market }, orderBy: { observedAt: 'desc' }, take: 10, select: { observedAt: true, isOurOffer: true, buyBoxPrice: true, lowestCompetitorPrice: true } }) : [],
  ])
  const h = histories.get(listingId)!
  const names = await userNames([...h.points.map((p) => p.by), master?.userId])
  const zone = zoneOfMarket(column.market)
  const say = (value: number) => money(value, column.currency)
  const day = (d: Date) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: zone }).format(d)
  const person = (id: string | null | undefined) => (!id ? null : id === viewer ? 'you' : names.get(id) ?? null)
  const setBy = (at: Date | undefined, id: string | null | undefined) => (at ? `Set${person(id) ? ` by ${person(id)}` : ''} on ${day(at)}` : 'Set before Nexus wrote it down')
  const where = `${column.channelName}${column.market === 'GLOBAL' ? '' : ` ${column.name}`}`

  const last = h.points.at(-1)
  const isOwn = cell.whyNormal === 'OWN' || cell.whyNormal === 'AUTO'
  const nextCents = cell.next?.priceCents ?? null
  const steps: WhyStep[] = [
    { key: 'SALE', name: 'Sale', priceCents: cell.sale?.priceCents ?? nextCents, state: cell.sale ? 'WINS' : cell.next ? 'WAITS' : 'NOT_SET',
      words: cell.sale ? `${cell.sale.name ? `"${cell.sale.name}" ` : ''}${cell.sale.until ? `until ${dayWords(cell.sale.until)}` : 'without a last day'}`.trim() : cell.next ? `Starts on ${dayWords(cell.next.from)}` : 'No sale on this market today' },
    { key: 'OWN', name: 'Own price of this market', priceCents: isOwn ? cell.normalCents : null, state: isOwn ? (cell.sale ? 'BEHIND' : 'WINS') : 'NOT_SET',
      words: !isOwn ? 'Not set' : cell.follows ? `This market sells in ${column.currency}: the master price is not converted` : cell.whyNormal === 'AUTO' ? `You said yes to a suggestion${last ? ` on ${day(last.at)}` : ''}` : setBy(last?.at, last?.by) },
    { key: 'AUTO', name: 'Auto-pricing', priceCents: cell.suggestion?.priceCents ?? null, state: cell.suggestion ? 'WAITS' : 'NOT_SET', words: cell.suggestion ? 'A suggestion. It waits for your yes' : 'No suggestion now' },
    { key: 'MASTER', name: 'Master price', priceCents: isOwn ? cell.masterCents ?? size.masterCents : cell.normalCents, state: isOwn ? (size.masterCents === null ? 'NOT_SET' : 'BEHIND') : cell.sale ? 'BEHIND' : 'WINS',
      words: size.masterCents === null ? 'Not set' : `${cell.percent ? `${cell.percent > 0 ? '+' : ''}${cell.percent} % on ${money(size.masterCents, table.master)}. ` : ''}${setBy(master?.createdAt, master?.userId)}` },
  ]
  const today = todayIn(column.market, now)
  const lowest = lowestIn(startOf(addDays(today, -30), zone), now, h.before ?? cell.normalCents, h.points, h.sales)
  return {
    listingId, steps,
    sentence: sentenceOf(),
    history: [...(h.before !== null && h.points.length ? [{ from: new Date(0).toISOString(), priceCents: h.before, by: null, words: '' }] : []), ...h.points.map((p) => ({ from: p.at.toISOString(), priceCents: p.cents, by: person(p.by), words: p.words }))],
    sales: h.sales.filter((s) => s.from <= now).map((s) => ({ from: s.from.toISOString(), to: new Date(Math.min(s.to.getTime(), 8.64e14)).toISOString(), priceCents: s.cents, name: s.name })),
    // A sale that runs now counts, also one that Nexus has no history of.
    lowest30Cents: cell.sale ? Math.min(cell.sale.priceCents, lowest ?? cell.sale.priceCents) : lowest,
    sends: sends.map((q) => ({ at: (q.syncedAt ?? q.createdAt).toISOString(), priceCents: cents((q.payload as { price?: unknown } | null)?.price), state: q.syncStatus, words: q.errorMessage })),
    sellers: boxes.map((b) => ({ at: b.observedAt.toISOString(), ours: b.isOurOffer, priceCents: cents(b.buyBoxPrice), lowestCents: cents(b.lowestCompetitorPrice) })),
  }

  function sentenceOf(): string {
    if (cell.priceCents === null) return `${where} has no price for this size.`
    const first = cell.why === 'SALE' ? `${where} sells it in a sale at ${say(cell.priceCents)}${cell.sale?.until ? ` until ${dayWords(cell.sale.until)}` : ''}. The normal price is ${cell.normalCents === null ? 'not known' : say(cell.normalCents)}.`
      : cell.why === 'OWN' && cell.follows ? `${where} keeps its own price, ${say(cell.priceCents)}: it sells in ${column.currency}.`
        : cell.why === 'OWN' || cell.why === 'AUTO' ? `${where} has its own price: ${say(cell.priceCents)}. A new master price does not change it.`
          : cell.why === 'AMAZON' ? `${where} follows "Match Amazon": ${say(cell.priceCents)}.`
            : `${where} follows the master price${cell.percent ? ` and ${cell.percent} %` : ''}: ${say(cell.priceCents)}.`
    if (cell.buyBox !== 'LOST') return first
    return `${first} Another seller has the Buy Box.${cell.winCents ? ` ${say(cell.winCents)} should win it back.` : ' The price is not the reason: nobody is cheaper.'}`
  }
}
