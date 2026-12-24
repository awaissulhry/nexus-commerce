/**
 * "What to look at": plain sentences, the most money first, each with the place that repairs it. Pure, from the same book
 * and the same sizes as the tables, so a sentence never says another number than its table.
 *
 * It speaks only when there is enough to say: a market needs orders before "40 % less" means something, a size needs
 * pieces before "comes back often" does. Few orders make wild changes, and a wrong alarm costs trust.
 */
import type { SaleLine } from './definition.js'
import { NO_ROW, tally, withoutCost, type Book } from './numbers.js'
import { addDays } from './period.js'
import type { SizeCell, SizeMap, SizeRow } from './sizes.js'
import { countryName } from './vat.js'

export type LookPlace =
  | { place: 'SALES'; channel?: string; market?: string }
  | { place: 'PROFIT'; show: 'LOSS' | 'NO_COST' }
  | { place: 'SIZES'; groupId: string; productId: string }
  | { place: 'PURCHASE_ORDER'; id: string }
  | { place: 'REPLENISHMENT'; productId: string; sku: string }
export interface LookAt {
  kind: 'MARKET_DOWN' | 'LOSS' | 'NO_COST' | 'SOON_GONE' | 'COMES_BACK' | 'CHANNEL_UP'
  tone: 'bad' | 'warn' | 'good'
  title: string
  detail: string
  /** The words on its button. */
  button: 'Open' | 'Show' | 'Add cost' | 'Open order' | 'Reorder' | 'See sizes'
  to: LookPlace
  /** The money behind it, in euro cents: the list is sorted by it. */
  eur: number
}

const CHANNELS: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy', WOOCOMMERCE: 'WooCommerce', MANUAL: 'Own orders' }
export const channelName = (channel: string) => CHANNELS[channel] ?? channel
const money = (cents: number) => `${cents < 0 ? '−' : ''}€${(Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** Shop titles are long: the first part of the name is enough for a sentence. */
export function shortName(name: string, colour?: string | null): string {
  const first = name.split(/\s[-–|]\s|,/)[0].trim()
  const cut = first.length <= 42 ? first : `${first.slice(0, 42).replace(/\s+\S*$/, '')}…`
  return colour ? `${cut} ${colour}` : cut
}
const cellName = (row: SizeRow, cell: SizeCell) => [shortName(row.name, row.colour), cell.size].filter(Boolean).join(' ')

/** The market sells clearly less in the last 7 whole days than in the 4 weeks before. */
function marketsDown(lines: readonly SaleLine[], today: string, sizes: Pick<SizeMap, 'rows'>): LookAt[] {
  const [from7, from35] = [addDays(today, -7), addDays(today, -35)]
  const markets = new Map<string, { week: Set<string>; before: Set<string>; eurWeek: number; eurBefore: number; pieces: Map<string, number> }>()
  for (const l of lines) {
    if (l.day < from35 || l.day >= today || !l.orderId) continue
    const key = `${l.channel}|${l.market}`
    let m = markets.get(key)
    if (!m) markets.set(key, (m = { week: new Set(), before: new Set(), eurWeek: 0, eurBefore: 0, pieces: new Map() }))
    if (l.day >= from7) { m.week.add(l.orderId); m.eurWeek += l.netEur ?? 0 } else { m.before.add(l.orderId); m.eurBefore += l.netEur ?? 0; if (l.productId) m.pieces.set(l.productId, (m.pieces.get(l.productId) ?? 0) + l.pieces) }
  }
  return [...markets].flatMap(([key, m]): LookAt[] => {
    const usual = m.before.size / 4
    const usualEur = m.eurBefore / 4
    // Orders come by chance: less than the usual week minus 1.5 times its normal swing.
    if (m.before.size < 12 || m.week.size > usual - 1.5 * Math.sqrt(usual) || m.eurWeek > usualEur * 0.7) return []
    const [channel, market] = key.split('|')
    const less = Math.round((1 - m.eurWeek / usualEur) * 100)
    const gone = sizes.rows.flatMap((row) => row.cells.filter((c) => c.stock === 0 && (m.pieces.get(c.productId) ?? 0) >= 2).map((cell) => ({ row, cell, sold: m.pieces.get(cell.productId)! }))).sort((a, b) => b.sold - a.sold)[0]
    const coming = gone?.cell.coming
    return [{
      kind: 'MARKET_DOWN', tone: 'bad', eur: usualEur - m.eurWeek, button: 'Open', to: { place: 'SALES', channel, market },
      title: `${channelName(channel)} ${countryName(market === 'OTHER' ? null : market)}: ${less} % less in 7 days`,
      detail: gone ? `${cellName(gone.row, gone.cell)} is sold out.${coming ? ` ${coming.pieces} come${coming.day ? ` on ${day(coming.day)}` : ''}.` : ' None are on the way.'}` : `${money(m.eurWeek)} against ${money(usualEur)} in a usual week.`,
    }]
  })
}

export function lookAt(input: { book: Book; before: Book | null; sizes: SizeMap & { today: string; lines: readonly SaleLine[] }; costs: boolean }): LookAt[] {
  const { book, sizes } = input
  const out: LookAt[] = marketsDown(sizes.lines, sizes.today, sizes)

  if (input.costs) {
    const groupOf = (productId: string | null) => (productId ? book.products.get(productId)?.groupId ?? null : null)
    const groups = tally(book, (f) => groupOf(f.productId) ?? (f.kind === 'AD' ? NO_ROW : null))
    const loss = [...groups].filter(([key, t]) => key !== NO_ROW && t.profit !== null && t.profit < 0 && t.pieces > 0).sort((a, b) => a[1].profit! - b[1].profit!)
    const nameOf = (groupId: string) => { const p = [...book.products.values()].find((x) => x.groupId === groupId); return p ? shortName(p.name, p.colour) : groupId }
    if (loss.length) {
      const sum = loss.reduce((s, [, t]) => s + t.profit!, 0)
      out.push({ kind: 'LOSS', tone: 'bad', eur: -sum, button: 'Show', to: { place: 'PROFIT', show: 'LOSS' }, title: `${plural(loss.length, 'product')} ${loss.length === 1 ? 'sells' : 'sell'} at a loss`, detail: `${money(sum)} in these days. Worst: ${nameOf(loss[0][0])}.` })
    }
    const noCost = withoutCost(book)
    if (noCost.size) {
      const lines = book.lines.filter((l) => !l.apart && noCost.has(l.productId ?? `sku:${l.sku}`))
      const eur = lines.reduce((s, l) => s + l.netEur!, 0)
      const names = [...new Set(lines.map((l) => (groupOf(l.productId) ? nameOf(groupOf(l.productId)!) : l.sku)))]
      out.push({ kind: 'NO_COST', tone: 'warn', eur, button: 'Add cost', to: { place: 'PROFIT', show: 'NO_COST' }, title: `${plural(noCost.size, 'size')} ${noCost.size === 1 ? 'has' : 'have'} no cost`, detail: `${names[0]}${names.length > 1 ? ` and ${plural(names.length - 1, 'other')}` : ''}. ${money(eur)} is not counted.` })
    }
  }

  const cells = sizes.rows.flatMap((row) => row.cells.map((cell) => ({ row, cell })))
  // How much is not sold in the next 30 days while the size is gone and its goods are not here.
  const gaps = cells.filter(({ cell }) => cell.soonGone).map(({ row, cell }) => {
    const arrival = cell.coming?.day && cell.coming.day > sizes.today ? Math.min(30, (Date.parse(cell.coming.day) - Date.parse(sizes.today)) / 86_400_000) : 30
    return { row, cell, eur: Math.round((cell.salesEur / 30) * Math.max(0, arrival - cell.stockDays!)) }
  }).filter((g) => g.eur > 0).sort((a, b) => b.eur - a.eur)
  for (const { row, cell, eur } of gaps.slice(0, 2)) {
    const { coming } = cell
    const order = coming?.order
    out.push({
      kind: 'SOON_GONE', tone: cell.stock === 0 ? 'bad' : 'warn', eur, button: order ? 'Open order' : 'Reorder', to: order ? { place: 'PURCHASE_ORDER', id: order.id } : { place: 'REPLENISHMENT', productId: cell.productId, sku: cell.sku },
      title: cell.stock === 0 ? `${cellName(row, cell)} is sold out` : `${cellName(row, cell)} ${cell.stockDays === 1 ? 'lasts 1 day' : `last ${cell.stockDays} days`}`,
      detail: !coming ? `${plural(cell.sold, 'piece')} sold in 30 days. None are on the way.`
        : coming.lateDays ? `${coming.pieces} are on the way, but ${order ? order.number : 'the delivery'} is ${plural(coming.lateDays, 'day')} late.`
          : `${coming.pieces} are on the way${coming.day ? `, for ${day(coming.day)}` : ', without a day'}.`,
    })
  }

  const back = cells.filter(({ cell }) => cell.backOften).sort((a, b) => b.cell.back - a.cell.back)[0]
  if (back) {
    const others = back.row.cells.filter((c) => c !== back.cell && c.backPercent !== null).map((c) => c.backPercent!)
    const range = others.length ? [Math.min(...others), Math.max(...others)].map(Math.round) : null
    const why = back.cell.backWhy ? `Buyers say "too ${back.cell.backWhy}".` : `${back.cell.back} of ${back.cell.soldLong} came back.`
    // What these pieces were sold for: about what went back.
    const eur = Math.round((back.cell.salesEur / Math.max(1, back.cell.sold)) * back.cell.back)
    out.push({ kind: 'COMES_BACK', tone: 'warn', eur, button: 'See sizes', to: { place: 'SIZES', groupId: back.row.groupId, productId: back.cell.productId }, title: `${back.cell.backPercent} % of ${cellName(back.row, back.cell)} come back`, detail: `${why}${range ? ` Other sizes: ${range[0] === range[1] ? range[0] : `${range[0]} to ${range[1]}`} %.` : ''}` })
  }

  const sorted = out.sort((a, b) => b.eur - a.eur)
  const good = input.before ? channelsUp(book, input.before, input.costs) : []
  return [...sorted, ...good]
}

function channelsUp(book: Book, before: Book, costs: boolean): LookAt[] {
  const [now, then] = [tally(book, (f) => f.channel), tally(before, (f) => f.channel)]
  const margins = [...now].filter(([, t]) => t.margin !== null).sort((a, b) => b[1].margin! - a[1].margin!)
  const up = [...now].map(([channel, t]) => ({ channel, t, was: then.get(channel) })).filter(({ t, was }) => was && was.orders >= 10 && t.orders >= was.orders + 1.5 * Math.sqrt(was.orders) && t.sales > was.sales * 1.1)
    .sort((a, b) => b.t.sales - b.was!.sales - (a.t.sales - a.was!.sales))[0]
  if (!up) return []
  const more = Math.round((up.t.sales / up.was!.sales - 1) * 1000) / 10
  const best = costs && up.t.margin !== null && margins[0][0] === up.channel && margins.length > 1
  return [{ kind: 'CHANNEL_UP', tone: 'good', eur: up.t.sales - up.was!.sales, button: 'Open', to: { place: 'SALES', channel: up.channel }, title: `${channelName(up.channel)} sells ${more} % more than before`, detail: best ? `You keep ${up.t.margin} % there, more than anywhere else.` : `${money(up.t.sales)} against ${money(up.was!.sales)}.` }]
}
