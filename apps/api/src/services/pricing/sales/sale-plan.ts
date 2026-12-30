/**
 * What a sale would do, line by line, before anything is sent. One rule for the window, for "Send", for "Change" and for
 * "Do again".
 *
 * How each channel does a sale:
 *   AMAZON    its own sale price with days: Amazon starts and ends it by itself
 *   EBAY      a markdown on the whole eBay listing (all its sizes together), in whole percents or whole amounts of money:
 *             eBay starts and ends it by itself
 *   SHOPIFY   knows no sale: Nexus puts the lower price in on the first day and takes it back after the last one
 *   BY_HAND   Etsy and WooCommerce: no way for an app. Nexus reminds you
 */
import { FLOOR_MARGIN, keepOf, lowestPriceFor } from '@nexus/shared/price-keep'
import type { PrismaClient } from '@prisma/client'
import prisma from '../../../db.js'
import { ebayMarkdownBenefit } from '../../ebay-markdown-benefit.js'
import { daysBetween, isDay } from '../../numbers/period.js'
import { todayIn } from '../sale-days.js'
import { money } from '../money-words.js'
import { lowestBefore, notLower, notLowerWords } from '../prices/lowest-price.js'
import { losesMoney, typedLimitWords, wallOf, type PriceCell, type PriceColumn, type PriceRow, type PriceSize, type PriceTable } from '../prices/prices-read.js'
import { dayWords } from '../days-words.js'

export type SaleHow = 'PERCENT' | 'AMOUNT' | 'PRICE'
export type SaleWay = 'AMAZON' | 'EBAY' | 'SHOPIFY' | 'BY_HAND'
export interface SaleAsk {
  name: string
  how: SaleHow
  /** PERCENT: 20 = 20 % off. AMOUNT and PRICE: cents, in `currency`. */
  value: number
  currency?: string | null
  endsIn90?: boolean
  firstDay: string
  lastDay: string
  productIds: string[]
  /** Column keys of Prices: "AMAZON:IT". */
  where: string[]
  /** A price of its own for some lines ("Use the floor price"), in cents. */
  own?: Record<string, number>
  /** Only these listings: a sale that moves to other days keeps its lines. */
  only?: readonly string[]
}
export type SaleNo = 'FLOOR' | 'NOT_LOWER' | 'OTHER_SALE' | 'NOT_BELOW' | 'CURRENCY' | 'NOT_ON' | 'CHANNEL' | 'NO_PRICE'
export interface SalePlanLine {
  listingId: string
  productId: string
  sku: string
  name: string
  colour: string | null
  size: string | null
  column: string
  way: SaleWay
  currency: string
  nowCents: number | null
  saleCents: number | null
  keepCents: number | null
  margin: number | null
  /** The old price a buyer may see (EU rule): the lowest of the 30 days before. */
  oldCents: number | null
  /** What the buyer reads: percent off the old price. */
  shownPercent: number | null
  ok: boolean
  no?: SaleNo
  words?: string
  useCents?: number
  /** Allowed after a yes: under the worked-out floor, or at a loss. */
  ask?: string
  /** `ask` is about a floor that could not be looked at: no rate for the money of this market. */
  noRate?: true
  /** `ask` is about a floor typed in other money, worked out with the rate of today. `plain`: the same without what the price leaves. */
  limitsAsk?: true
  plain?: string
}
export interface SalePlanColumn { key: string; way: SaleWay; name: string; words: string; /** Nothing can go there now, and why. */ held: string | null; lines: number }
export interface SalePlan { lines: SalePlanLine[]; columns: SalePlanColumn[]; /** Sizes that are not in the sale and get eBay's discount all the same: eBay takes the whole listing. */ along: number; /** Sale prices that would go out, and the lowest margin of them. */ count: number; lowest: { margin: number; name: string; column: string } | null; low: number; left: number }

export class SaleAskError extends Error {}

export const wayOf = (channel: string): SaleWay => (channel === 'AMAZON' || channel === 'EBAY' || channel === 'SHOPIFY' ? channel : 'BY_HAND')
const WAY_WORDS: Record<SaleWay, string> = {
  AMAZON: 'Amazon starts and ends it by itself.', EBAY: 'eBay starts and ends it by itself, for the whole listing.', SHOPIFY: 'Shopify has no sale dates: Nexus puts the price in and takes it back.',
  BY_HAND: 'No app can make a sale there. Nexus reminds you, you do it by hand.',
}
/** NEXUS_EBAY_MARKDOWN_LIVE is not 1. */
export const EBAY_OFF = 'Nexus may not send discounts to eBay yet. Make this one in the eBay Seller Hub.'

/** Down to the next .90: 87.92 → 87.90, 87.85 → 86.90. */
export const downTo90 = (value: number) => Math.floor((value + 10) / 100) * 100 - 10
export function salePriceOf(nowCents: number, ask: Pick<SaleAsk, 'how' | 'value' | 'endsIn90'>): number {
  const raw = ask.how === 'PERCENT' ? Math.round(nowCents * (1 - ask.value / 100)) : ask.how === 'AMOUNT' ? nowCents - ask.value : ask.value
  return ask.endsIn90 && ask.how !== 'PRICE' ? downTo90(raw) : raw
}
/** The next price that a buyer sees as lower: one percent or more under `cents`, and on .90 when the sale is. */
export const justUnder = (value: number, endsIn90?: boolean) => { const under = Math.floor(value * 0.99); return endsIn90 ? downTo90(under) : under }
export const overlaps = (a: { first: string; last: string | null }, b: { first: string; last: string | null }) => a.first <= (b.last ?? '9999-12-31') && b.first <= (a.last ?? '9999-12-31')

export function checkAsk(ask: SaleAsk): void {
  if (!ask.name?.trim()) throw new SaleAskError('Give the sale a name. Only you see it.')
  if (!['PERCENT', 'AMOUNT', 'PRICE'].includes(ask.how) || !Number.isFinite(ask.value) || ask.value <= 0) throw new SaleAskError('Say how much: a percent, an amount or a new price above 0.')
  if (ask.how === 'PERCENT' && ask.value >= 100) throw new SaleAskError('A sale takes off less than 100 %.')
  if (ask.how !== 'PERCENT' && (!Number.isInteger(ask.value) || !ask.currency)) throw new SaleAskError('An amount is in whole cents and in one currency.')
  if (!isDay(ask.firstDay) || !isDay(ask.lastDay)) throw new SaleAskError('Give the first and the last day of the sale.')
  if (ask.lastDay < ask.firstDay) throw new SaleAskError('The last day must not be before the first day.')
  if (daysBetween(ask.firstDay, ask.lastDay) > 365) throw new SaleAskError('A sale can last one year at most.')
  if (!ask.productIds?.length) throw new SaleAskError('Choose the products.')
  if (!ask.where?.length) throw new SaleAskError('Choose where.')
}

/** A new sale, or one that waits for its day, begins today at the earliest (the clock of the last market): with an earlier day the 30 days before it would be other ones. */
export function notBeforeToday(ask: Pick<SaleAsk, 'firstDay'>, now: Date): void {
  if (isDay(ask.firstDay) && ask.firstDay < todayIn('UK', now)) throw new SaleAskError('A sale cannot begin before today.')
}

interface Spot { row: PriceRow; size: PriceSize; cell: PriceCell; column: PriceColumn }
/** `saleId`: the sale that is being changed; its own lines are no other sale. */
export async function planSale(ask: SaleAsk, table: PriceTable, opts: { saleId?: string; now?: Date } = {}): Promise<SalePlan> {
  checkAsk(ask)
  const now = opts.now ?? new Date()
  const wanted = new Set(ask.productIds), only = ask.only && new Set(ask.only)
  const columns = table.columns.filter((c) => only || ask.where.includes(c.key))
  const spots: Spot[] = table.rows.flatMap((row) => row.sizes.filter((s) => wanted.has(s.productId) || wanted.has(row.familyId) || wanted.has(row.key))
    .flatMap((size) => columns.flatMap((column) => (size.cells[column.key] && (!only || only.has(size.cells[column.key].listingId)) ? [{ row, size, cell: size.cells[column.key], column }] : []))))
  const [others, lowest] = await Promise.all([
    otherSales(spots.map((s) => s.cell.listingId), opts.saleId),
    lowestBefore(spots.map((s) => placeOf(s.size, s.cell, s.column)), ask.firstDay, 30, opts.saleId),
  ])
  const live = process.env.NEXUS_EBAY_MARKDOWN_LIVE === '1'
  const held = (c: PriceColumn): string | null => {
    if (c.channel === 'EBAY' && !live) return EBAY_OFF
    if (c.channel === 'EBAY' && c.account) return 'Discounts go out with the main eBay account only. Make this one in the eBay Seller Hub.'
    return null
  }
  const lines = spots.map((spot): SalePlanLine => lineOf(spot, ask, table, { others: others.get(spot.cell.listingId) ?? [], lowest: lowest.get(spot.cell.listingId) ?? null, held: held(spot.column), saleId: opts.saleId, today: todayIn(spot.column.market, now) }))
  // eBay's own discount can be a little lower than asked: what is left and the floor are looked at again with it.
  const spotOf = new Map(spots.map((s) => [s.cell.listingId, s]))
  const along = await ebayWholeListings(lines, table, ask, opts.saleId, (line) => {
    const spot = spotOf.get(line.listingId)!, { cell } = spot
    Object.assign(line, { useCents: undefined, ask: undefined, noRate: undefined, limitsAsk: undefined, plain: undefined, ...(tooHigh(line.saleCents!, line.oldCents, cell, line.currency, ask.endsIn90) ?? floorOf(line.saleCents!, spot, table, line.currency)) })
  })
  const good = lines.filter((l) => l.ok)
  const margins = good.filter((l) => l.margin !== null)
  const low = margins.length ? margins.reduce((a, b) => (b.margin! < a.margin! ? b : a)) : null
  return {
    lines, along, count: good.length, low: good.filter((l) => l.ask).length, left: lines.length - good.length,
    lowest: low && { margin: low.margin!, name: low.name, column: low.column },
    columns: columns.map((c) => ({ key: c.key, way: wayOf(c.channel), name: [c.channelName, c.market === 'GLOBAL' ? '' : c.name, c.account ? `(${c.account})` : ''].filter(Boolean).join(' '), words: WAY_WORDS[wayOf(c.channel)], held: held(c), lines: lines.filter((l) => l.column === c.key && l.ok).length })),
  }
}

const placeOf = (size: PriceSize, cell: PriceCell, column: PriceColumn) => ({ listingId: cell.listingId, productId: size.productId, channel: column.channel, marketplace: column.market, normalCents: cell.normalCents })

interface Other { name: string; first: string; last: string | null }
/** The open lines of other sales on these listings. eBay discounts a listing as a whole: a sale on one size is a sale on all sizes of it. */
export async function otherSales(listingIds: readonly string[], not?: string, db: Pick<PrismaClient, 'channelListing' | 'priceSaleLine'> = prisma): Promise<Map<string, Other[]>> {
  const onEbay = await db.channelListing.findMany({ where: { id: { in: [...listingIds] }, channel: 'EBAY', externalListingId: { not: null } }, select: { id: true, externalListingId: true } })
  const mates = new Map<string, string[]>()
  for (const l of onEbay) mates.set(l.externalListingId!, [...(mates.get(l.externalListingId!) ?? []), l.id])
  const rows = await db.priceSaleLine.findMany({
    where: { OR: [{ channelListingId: { in: [...listingIds] } }, ...(mates.size ? [{ way: 'EBAY', channelListing: { externalListingId: { in: [...mates.keys()] } } }] : [])], state: { in: ['PLANNED', 'SENT', 'ON'] }, ...(not ? { saleId: { not } } : {}) },
    select: { channelListingId: true, way: true, channelListing: { select: { externalListingId: true } }, sale: { select: { name: true, firstDay: true, lastDay: true } } },
  })
  const by = new Map<string, Other[]>()
  for (const r of rows) {
    const other = { name: r.sale.name, first: r.sale.firstDay.toISOString().slice(0, 10), last: r.sale.lastDay?.toISOString().slice(0, 10) ?? null }
    for (const id of new Set([r.channelListingId!, ...(r.way === 'EBAY' ? mates.get(r.channelListing?.externalListingId ?? '') ?? [] : [])])) by.set(id, [...(by.get(id) ?? []), other])
  }
  return by
}

/** The sale that has this price on one of these days already, in words. */
export function inOther(others: readonly Other[], days: Pick<SaleAsk, 'firstDay' | 'lastDay'>): string | null {
  const other = others.find((o) => overlaps(o, { first: days.firstDay, last: days.lastDay }))
  return other ? `Already in "${other.name}"${other.last ? ` until ${dayWords(other.last)}` : ''}` : null
}

function lineOf({ row, size, cell, column }: Spot, ask: SaleAsk, table: PriceTable, at: { others: Other[]; lowest: number | null; held: string | null; saleId?: string; today: string }): SalePlanLine {
  const { currency } = column
  const say = (value: number) => money(value, currency)
  const way = wayOf(column.channel)
  const base: SalePlanLine = {
    listingId: cell.listingId, productId: size.productId, sku: size.sku, name: row.name, colour: row.colour, size: size.size, column: column.key, way, currency,
    nowCents: cell.normalCents, saleCents: null, keepCents: null, margin: null, oldCents: at.lowest, shownPercent: null, ok: true,
  }
  const no = (why: SaleNo, words: string, useCents?: number): SalePlanLine => ({ ...base, ok: false, no: why, words, ...(useCents !== undefined ? { useCents } : {}) })
  if (cell.off) return no('NOT_ON', cell.off === 'DRAFT' ? 'Not on sale there yet' : cell.off === 'PAUSED' ? 'Paused there' : 'Ended there')
  if (cell.normalCents === null) return no('NO_PRICE', 'No price there')
  if (at.held) return no('CHANNEL', at.held)
  if (ask.how !== 'PERCENT' && ask.currency!.toUpperCase() !== currency) return no('CURRENCY', `Sells in ${currency}, not in ${ask.currency!.toUpperCase()}`)
  const saleCents = ask.own?.[cell.listingId] ?? salePriceOf(cell.normalCents, ask)
  base.saleCents = saleCents
  if (saleCents <= 0) return { ...no('NOT_BELOW', `That is more off than the price ${say(cell.normalCents)}`), saleCents: null }
  if (saleCents >= cell.normalCents) return no('NOT_BELOW', `${say(saleCents)} is not below the price ${say(cell.normalCents)}`)
  if (at.lowest !== null && at.lowest > 0) base.shownPercent = Math.round((1 - saleCents / at.lowest) * 100)
  const other = inOther(at.others, ask)
  if (other) return no('OTHER_SALE', other)
  // A sale typed on the listing itself, that no sale of this page made.
  const typed = cell.sale && !cell.sale.saleId ? { first: cell.sale.from ?? at.today, last: cell.sale.until } : cell.next && !cell.next.name ? { first: cell.next.from, last: cell.next.until } : null
  if (typed && overlaps(typed, { first: ask.firstDay, last: ask.lastDay })) return no('OTHER_SALE', `It has a sale of its own${typed.last ? ` until ${dayWords(typed.last)}` : ` from ${dayWords(typed.first)}`}`)
  return { ...base, ...(tooHigh(saleCents, at.lowest, cell, currency, ask.endsIn90) ?? floorOf(saleCents, { cell, size }, table, currency)) }
}

/** Not lower than the 30 days before: no discount. With the price just under it when the floor allows that. */
function tooHigh(saleCents: number, lowest: number | null, cell: PriceCell, currency: string, endsIn90?: boolean): Partial<SalePlanLine> | null {
  if (!notLower(saleCents, lowest)) return null
  const words = notLowerWords(lowest, currency), useCents = [justUnder(lowest, endsIn90), justUnder(lowest)].find((c) => c > 0 && (cell.floorCents === null || c >= cell.floorCents))
  return { keepCents: null, margin: null, ok: false, no: 'NOT_LOWER', words: useCents === undefined ? `${words}. Lower goes under the floor of ${money(cell.floorCents!, currency)}` : words, useCents }
}

const lossWords = (keepCents: number, currency: string) => `You lose ${money(-keepCents, currency)} for each piece.`
/** What a sale price leaves, and its floors: what a person said (a floor, a smallest margin) is a wall; a worked-out one asks, so does one typed in other money, and a loss asks always. */
function floorOf(saleCents: number, { cell, size }: Pick<Spot, 'cell' | 'size'>, table: PriceTable, currency: string): Partial<SalePlanLine> {
  const say = (value: number) => money(value, currency)
  const parts = cell.parts === null ? null : table.parts[cell.parts]
  const keep = parts ? keepOf(saleCents, parts) : null
  const left = { keepCents: keep?.keepCents ?? null, margin: keep?.margin ?? null }
  if (cell.floorCents === null || saleCents >= cell.floorCents) {
    if (losesMoney(keep)) { const even = lowestPriceFor(parts!, 0); return { ...left, ...(even !== null && cell.normalCents !== null && even < cell.normalCents ? { useCents: even } : {}), ask: lossWords(keep!.keepCents, currency) } }
    return cell.noRate ? { ...left, noRate: true, ask: `Nexus knows no rate for ${currency} today, so it cannot look at the floor of this product.` } : left
  }
  const useCents = cell.normalCents !== null && cell.floorCents < cell.normalCents ? cell.floorCents : undefined
  const wall = wallOf(cell)
  if (wall !== null && saleCents < wall) return { ...left, ok: false, no: 'FLOOR', words: `Under the floor of ${say(wall)}`, useCents: cell.normalCents !== null && wall < cell.normalCents ? wall : undefined }
  const plain = typedLimitWords(saleCents, size, cell, currency, table.master)
  if (plain) return { ...left, useCents, limitsAsk: true, plain, ask: losesMoney(keep) ? `${lossWords(keep!.keepCents, currency)} ${plain}` : plain }
  return { ...left, useCents, ask: keep!.keepCents < 0 ? lossWords(keep!.keepCents, currency) : `You keep ${say(keep!.keepCents)} (${keep!.margin} %). Under ${FLOOR_MARGIN} %.` }
}

/**
 * eBay discounts a listing as a whole, by a whole percent or by a whole amount. All lines of one eBay listing get the one
 * discount eBay takes, and their real prices; when eBay takes none, the lines say so. A size of that listing which is not
 * in the sale gets the discount too: when that puts it under its own floor, the listing stays out.
 */
async function ebayWholeListings(lines: SalePlanLine[], table: PriceTable, ask: SaleAsk, saleId: string | undefined, again: (line: SalePlanLine) => void): Promise<number> {
  const ebay = lines.filter((l) => l.way === 'EBAY' && (l.ok || l.no === 'FLOOR' || l.no === 'NOT_LOWER'))
  if (!ebay.length) return 0
  const column = new Map(table.columns.map((c) => [c.key, c]))
  const cells = new Map(table.rows.flatMap((r) => r.sizes.flatMap((s) => Object.entries(s.cells).map(([key, c]) => [c.listingId, { cell: c, typed: s, size: s.size ?? s.sku, place: placeOf(s, c, column.get(key.split('#')[0])!) }] as const))))
  const items = await prisma.channelListing.findMany({ where: { id: { in: ebay.map((l) => l.listingId) } }, select: { id: true, externalListingId: true } })
  const itemOf = new Map(items.map((i) => [i.id, i.externalListingId]))
  const groups = new Map<string, SalePlanLine[]>()
  for (const l of ebay) {
    const item = itemOf.get(l.listingId)
    if (!item) { Object.assign(l, { ok: false, no: 'CHANNEL', words: 'eBay has no listing number for it yet' }); continue }
    groups.set(item, [...(groups.get(item) ?? []), l])
  }
  const mates = await prisma.channelListing.findMany({ where: { channel: 'EBAY', externalListingId: { in: [...groups.keys()] } }, select: { id: true, externalListingId: true } })
  const lowest = await lowestBefore(mates.flatMap((m) => cells.get(m.id)?.place ?? []), ask.firstDay, 30, saleId)
  let along = 0
  const out = (group: SalePlanLine[], words: string) => { for (const l of group) if (l.ok) Object.assign(l, { ok: false, no: 'CHANNEL', words }) }
  for (const [item, group] of groups) {
    const asked = group.filter((l) => l.ok)
    if (!asked.length) continue
    const cut = ebayCut(asked, own(asked, ask))
    if (!cut) { out(group, 'eBay takes 5 to 80 % in whole percents, or a whole amount of money'); continue }
    const cutOf = (cents: number) => (cut.type === 'PERCENTAGE' ? Math.round((cents * (100 - cut.value)) / 100) : cents - cut.value)
    const others = mates.filter((m) => m.externalListingId === item && !asked.some((l) => l.listingId === m.id)).flatMap((m) => cells.get(m.id) ?? []).filter(({ cell }) => !cell.off && cell.normalCents !== null)
    const wall = others.find(({ cell }) => cutOf(cell.normalCents!) < (wallOf(cell) ?? 0))
    if (wall) { out(group, `eBay puts the whole listing on sale, and size ${wall.size} would go under its floor`); continue }
    const dear = others.find(({ cell }) => notLower(cutOf(cell.normalCents!), lowest.get(cell.listingId) ?? null))
    if (dear) { out(group, `eBay puts the whole listing on sale, and size ${dear.size} would not be lower than its last 30 days (${money(lowest.get(dear.cell.listingId)!, asked[0].currency)})`); continue }
    // A size that goes along at a loss is asked about with the line that takes it along.
    const poor = others.flatMap((o) => { const keep = o.cell.parts === null ? null : keepOf(cutOf(o.cell.normalCents!), table.parts[o.cell.parts]); return losesMoney(keep) ? [`Size ${o.size} goes on sale too: ${lossWords(keep!.keepCents, asked[0].currency)}`] : [] })[0]
    // So is one that goes under a floor typed in other money.
    const under = others.flatMap((o) => { const words = typedLimitWords(cutOf(o.cell.normalCents!), o.typed, o.cell, asked[0].currency, table.master); return words ? [`Size ${o.size} goes on sale too: ${words}`] : [] })[0]
    along += others.length
    for (const l of asked) {
      l.saleCents = cutOf(l.nowCents!)
      l.shownPercent = l.oldCents ? Math.round((1 - l.saleCents / l.oldCents) * 100) : l.shownPercent
      ebayCuts.set(l, { ...cut, item })
      again(l)
      if (l.ok && !l.ask && under) Object.assign(l, { ask: [poor, under].filter(Boolean).join(' '), plain: under, limitsAsk: true })
      else if (l.ok && poor) l.ask ??= poor
    }
  }
  return along
}
export interface EbayCut { type: 'PERCENTAGE' | 'AMOUNT'; /** A percent, or cents off. */ value: number; item: string }
/** The discount of a line's eBay listing, for the sender. */
export const ebayCuts = new WeakMap<SalePlanLine, EbayCut>()

/** What the prices typed for single sizes ask of the one discount: enough percent for one that must be lower, not more than one at its floor takes. */
function own(group: readonly SalePlanLine[], ask: SaleAsk): { least: number; most: number } {
  // Half a cent of the price: eBay's own price for a whole percent is that whole percent again, not the next one.
  const typed = group.flatMap((l) => { const cents = ask.own?.[l.listingId]; return cents === undefined || !l.nowCents ? [] : [{ cents, off: (1 - cents / l.nowCents) * 100, half: 50.001 / l.nowCents, asked: salePriceOf(l.nowCents, ask) }] })
  return { least: Math.max(0, ...typed.filter((t) => t.cents < t.asked).map((t) => Math.ceil(t.off - t.half))), most: Math.min(100, ...typed.filter((t) => t.cents > t.asked).map((t) => Math.floor(t.off + t.half))) }
}

/** One discount for all sizes of an eBay listing: the same whole amount off when all lines ask for it, else the nearest whole percent. */
export function ebayCut(group: ReadonlyArray<Pick<SalePlanLine, 'nowCents' | 'saleCents' | 'currency'>>, within = { least: 0, most: 100 }): Omit<EbayCut, 'item'> | null {
  const off = new Set(group.map((l) => l.nowCents! - l.saleCents!))
  if (off.size === 1) {
    const [amount] = off
    if (group.every((l) => ebayMarkdownBenefit({ discountType: 'FIXED_PRICE', discountValue: l.saleCents! / 100, price: l.nowCents! / 100, currency: l.currency }).ok)) return { type: 'AMOUNT', value: amount }
  }
  if (within.least > within.most) return null
  const percent = Math.min(within.most, Math.max(within.least, Math.round(group.reduce((s, l) => s + (1 - l.saleCents! / l.nowCents!) * 100, 0) / group.length)))
  return ebayMarkdownBenefit({ discountType: 'PERCENTAGE', discountValue: percent, price: group[0].nowCents! / 100, currency: group[0].currency }).ok ? { type: 'PERCENTAGE', value: percent } : null
}
