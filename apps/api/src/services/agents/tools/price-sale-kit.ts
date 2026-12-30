/**
 * Round 37 — the words and the reading of arguments of `price-sales` and `set-price-sale` (price-sale.tools.ts). Every rule of a sale stands in
 * `services/pricing/sales`, as the page Pricing › Sales and offers asks it; here are only names, money and days in words.
 */
import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import prisma from '../../../db.js'
import { dayWords } from '../../pricing/days-words.js'
import { money } from '../../pricing/money-words.js'
import { plainLine } from '../../pricing/plain-money.js'
import { zoneOfMarket } from '../../pricing/sale-days.js'
import { cents } from '../../pricing/prices/price-now.js'
import type { PriceTable } from '../../pricing/prices/prices-read.js'
import { SaleAskError, salePriceOf, wayOf, type SaleAsk, type SalePlan, type SalePlanLine } from '../../pricing/sales/sale-plan.js'
import type { SaleLineNow, SaleRow } from '../../pricing/sales/sales-read.js'
import { shopPricesNow, type ShopNow } from '../../pricing/sales/shop-now.js'
import { shopHeld } from '../../shopify/shop-door.js'
import type { ToolResult } from '../tool-types.js'

/** Lines a preview shows; the rest is counted. */
export const SHOWN = 20
export const NOTHING = 'Nothing was queued.'
export const refuse = (words: string): never => { throw new SaleAskError(words) }
/** What cannot be done is an answer in the words of the page, never a crash. */
export async function saying(work: () => Promise<ToolResult>, nothing = NOTHING): Promise<ToolResult> {
  try { return await work() } catch (error) {
    if (error instanceof SaleAskError) return { ok: false, error: `${error.message.replace(/\s+$/, '')} ${nothing}`.trim() }
    throw error
  }
}
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
export const basisOf = (facts: unknown) => createHash('sha256').update(JSON.stringify(facts)).digest('hex').slice(0, 16)
/** The first ones, and how many more. */
export const listed = (words: readonly string[], max = 5) => `${words.slice(0, max).join(', ')}${words.length > max ? ` and ${words.length - max} more` : ''}`

// ── days and prices in words ────────────────────────────────────────

export const daysWords = (first: string, last: string | null) => (last === null ? `from ${dayWords(first)}, with no last day` : first === last ? `on ${dayWords(first)}` : `${dayWords(first)} to ${dayWords(last)}`)
export const HOW_WORDS = { PERCENT: 'percent', AMOUNT: 'amount', PRICE: 'price' } as const
/** "20 % off", "€10.00 off", "for €75.00". */
export const givesWords = (ask: Pick<SaleAsk, 'how' | 'value' | 'currency' | 'endsIn90'>): string => {
  const what = ask.how === 'PERCENT' ? `${ask.value} % off` : ask.how === 'AMOUNT' ? `${money(ask.value, ask.currency ?? '')} off` : `for ${money(ask.value, ask.currency ?? '')}`
  return ask.endsIn90 && ask.how !== 'PRICE' ? `${what}, down to the next .90` : what
}
export function rowGives({ how }: SaleRow): string {
  const cash = (cents: number | null | undefined) => (cents === null || cents === undefined ? '?' : how.currency ? money(cents, how.currency) : (cents / 100).toFixed(2))
  const both = (low: number | null | undefined, high?: number) => (high === undefined ? cash(low) : `${cash(low)} to ${cash(high)}`)
  if (how.type === 'TIERS') return `buy more, pay less: ${(how.tiers ?? []).map((t) => `${t.minQty} pieces ${t.percentOff} % off`).join(', ')}`
  if (how.type === 'FROM_TO') return `new master price: ${both(how.fromCents, how.fromMost)} → ${both(how.toCents, how.toMost)}`
  if (how.value === null) return 'different prices'
  return givesWords({ how: how.type, value: how.type === 'PERCENT' ? how.value : Math.round(how.value * 100), currency: how.currency })
}
/** "€80.00 beside €100.00 crossed out", or the price alone. A store shows a crossed-out price only when it is the higher one. */
export const besideWords = (cents: number, crossedCents: number | null, currency: string) => `${money(cents, currency)}${crossedCents !== null && crossedCents > cents ? ` beside ${money(crossedCents, currency)} crossed out` : ''}`

export type Places = ReadonlyMap<string, { name: string; currency: string }>
/** "Shopify", "Amazon Italy". */
export const placesOf = (table: PriceTable): Places => new Map(table.columns.map((c) => [c.key, { currency: c.currency, name: [c.channelName, c.market === 'GLOBAL' ? '' : c.name, c.account ? `(${c.account})` : ''].filter(Boolean).join(' ') }]))
export const lineName = (l: Pick<SalePlanLine, 'sku' | 'column'>, places: Places) => `${l.sku} on ${places.get(l.column)?.name ?? l.column}`
/** What a buyer reads during the sale. Shopify: the crossed-out price that Nexus puts there, the lowest of the 30 days before. */
export const saleWords = (l: SalePlanLine): string => {
  const old = wayOf(l.column.split(':')[0]) === 'SHOPIFY' ? Math.min(l.nowCents!, l.oldCents ?? l.nowCents!) : null
  return `${besideWords(l.saleCents!, old, l.currency)}${l.shownPercent ? ` (${l.shownPercent} % off)` : ''}`
}
/** A price that somebody typed for this one line: the percent, the amount or the price of the sale does not make it. */
export const isTyped = (l: SalePlanLine, ask: SaleAsk): boolean => ask.own?.[l.listingId] !== undefined && ask.own[l.listingId] !== salePriceOf(l.nowCents!, ask)
export const isHalfOff = (l: SalePlanLine): boolean => (l.shownPercent ?? 0) > 50 || l.saleCents! * 2 < l.nowCents!
/** So many names in one line of the card: the page cuts a line at 2,000 signs. */
const TOGETHER = 12
/**
 * The prices of the card, now → in the sale. The ones a person must read one by one stand first (typed for one line, under a floor or at a loss, more
 * than half off), and never behind "and N more": when they are many, those with the same two prices share a line that names each of them.
 */
export function changeLines(lines: readonly SalePlanLine[], ask: SaleAsk, places: Places, most = SHOWN): { changes: Record<string, { from: string; to: string }>; more: number } {
  const must = lines.filter((l) => l.ask || isTyped(l, ask) || isHalfOff(l)), rest = lines.filter((l) => !must.includes(l))
  const words = (l: SalePlanLine) => ({ from: money(l.nowCents!, l.currency), to: saleWords(l) })
  if (must.length <= most) return { changes: Object.fromEntries([...must, ...rest].slice(0, most).map((l) => [lineName(l, places), words(l)])), more: Math.max(0, lines.length - most) }
  const alike = new Map<string, SalePlanLine[]>()
  for (const l of must) { const key = JSON.stringify([l.column, words(l)]); alike.set(key, [...(alike.get(key) ?? []), l]) }
  const grouped = [...alike.values()].flatMap((all) => Array.from({ length: Math.ceil(all.length / TOGETHER) }, (_, i) => all.slice(i * TOGETHER, (i + 1) * TOGETHER)))
  return { changes: Object.fromEntries(grouped.map((all) => [`${all.map((l) => l.sku).join(', ')} on ${places.get(all[0].column)?.name ?? all[0].column}`, words(all[0])])), more: rest.length }
}
/** The names of these prices in a warning; every one of them stands in the lines of the card too. */
export const named = (lines: readonly SalePlanLine[], places: Places, priced = false): string =>
  `${lines.slice(0, 10).map((l) => `${lineName(l, places)}${priced ? ` ${money(l.saleCents!, l.currency)}` : ''}`).join(', ')}${lines.length > 10 ? ` and ${lines.length - 10} more, all named below` : ''}`

/** What stays out of the sale, and why. `why` is for everybody; what a price leaves stands under `lowInDetail`. */
export const staysOut = (plan: SalePlan, lowToo: boolean, places: Places) => plan.lines.filter((l) => !l.ok || (!lowToo && l.ask)).map((line) => {
  const l = plainLine(line)
  return { price: lineName(l, places), why: l.ok ? `${l.ask} It goes only with alsoUnderFloor: true.` : l.words ?? 'It cannot be in this sale.', ...(l.useCents !== undefined && l.saleCents !== l.useCents ? { aPriceThatWouldDo: money(l.useCents, l.currency) } : {}) }
})
/** Only for who may see all money: what each price leaves, and the exact words of a low one. */
export function moneyParts(plan: SalePlan, lowToo: boolean, places: Places): { youKeep?: string[]; lowInDetail?: string[] } {
  const goes = plan.lines.filter((l) => l.ok && (lowToo || !l.ask)), low = plan.lines.filter((l) => l.ask || l.no === 'FLOOR')
  return {
    ...(goes.length ? { youKeep: goes.slice(0, SHOWN).map((l) => `${lineName(l, places)}: ${l.keepCents === null ? 'not known, a cost is missing' : `${money(l.keepCents, l.currency)} (${l.margin} %)`}`) } : {}),
    ...(low.length ? { lowInDetail: low.slice(0, SHOWN).map((l) => `${lineName(l, places)}: ${l.ask ?? l.words}${l.useCents === undefined ? '' : ` ${money(l.useCents, l.currency)} would do.`}`) } : {}),
  }
}

// ── the arguments, read with care ───────────────────────────────────

/** A price as somebody types it, in whole cents. */
export function centsOf(value: number): number {
  const cents = Math.round(value * 100)
  if (Math.abs(value * 100 - cents) > 0.001) refuse(`${value} is no price: a price has at most two decimals.`)
  return cents
}
/** Products of this business by SKU or id; a family stands for all its sizes. */
export async function productIdsOf(refs: readonly string[]): Promise<Map<string, string>> {
  const wanted = [...new Set(refs)]
  const rows = await prisma.product.findMany({ where: { deletedAt: null, OR: [{ id: { in: wanted } }, { sku: { in: wanted } }] }, select: { id: true, sku: true } })
  const found = new Map(wanted.flatMap((ref) => { const hit = rows.find((r) => r.id === ref) ?? rows.find((r) => r.sku === ref); return hit ? [[ref, hit.id] as const] : [] }))
  const unknown = wanted.filter((ref) => !found.has(ref))
  if (unknown.length) refuse(`This business has no product ${listed(unknown.map((ref) => `“${ref}”`))}. product-search finds products by their name.`)
  return found
}
/** "SHOPIFY:GLOBAL", or a channel for all its markets, as the keys of the price list. */
export function placeKeys(wanted: readonly string[], table: PriceTable): string[] {
  const keys = wanted.flatMap((one) => {
    const name = one.trim().toUpperCase()
    const hit = table.columns.filter((c) => c.key.toUpperCase() === name)
    const all = hit.length ? hit : table.columns.filter((c) => c.channel === name)
    if (!all.length) refuse(`Nothing of this business sells at “${one}”. It sells at: ${[...placesOf(table)].map(([key, p]) => `${key} (${p.name})`).join(', ') || 'no place yet'}.`)
    return all.map((c) => c.key)
  })
  return [...new Set(keys)]
}
export interface OwnPrice { product: string; where?: string; price: number }
/** Prices typed for single lines, by listing. */
export async function ownPrices(own: readonly OwnPrice[] | undefined, where: readonly string[], table: PriceTable): Promise<Record<string, number>> {
  if (!own?.length) return {}
  const ids = await productIdsOf(own.map((o) => o.product))
  return Object.fromEntries(own.flatMap((o) => {
    const id = ids.get(o.product)!, keys = o.where ? placeKeys([o.where], table) : where
    const cells = table.rows.flatMap((row) => row.sizes.filter((s) => s.productId === id || row.familyId === id).flatMap((s) => keys.flatMap((key) => (where.includes(key) && s.cells[key] ? [s.cells[key].listingId] : []))))
    if (!cells.length) refuse(`${o.product} has no price in the places of this sale.`)
    return cells.map((listingId) => [listingId, centsOf(o.price)] as const)
  }))
}

// ── the store itself, for what a buyer sees ─────────────────────────

/** What the store shows for these lines now; empty when none of them is Shopify's, or when the store does not answer. */
export async function storeNow(listingIds: readonly (string | null)[]): Promise<Map<string, ShopNow>> {
  const ids = listingIds.flatMap((id) => id ?? [])
  if (!ids.length) return new Map()
  return shopPricesNow(await prisma.channelListing.findMany({ where: { id: { in: ids }, channel: 'SHOPIFY' }, select: { id: true, channelConnectionId: true, platformAttributes: true } }))
}
/** What Nexus holds for these listings itself: during a sale on Shopify that is the sale price, or one that somebody typed since. */
export async function heldNow(listingIds: readonly (string | null)[]): Promise<Map<string, number | null>> {
  const rows = await prisma.channelListing.findMany({ where: { id: { in: listingIds.flatMap((id) => id ?? []) } }, select: { id: true, price: true, priceOverride: true, followMasterPrice: true } })
  return new Map(rows.map((l) => [l.id, cents(l.followMasterPrice ? l.price : l.priceOverride ?? l.price)]))
}
/** What a person must know about the store before a sale goes there. */
export async function storeWarnings(lines: readonly SalePlanLine[], places: Places): Promise<string[]> {
  const shops = lines.filter((l) => l.way === 'SHOPIFY')
  if (!shops.length) return []
  const held = shopHeld()
  if (held) return [`${held}. The sale would stand in Nexus, and no buyer of the store would see it.`]
  const looked = shops.slice(0, 100), shown = await storeNow(looked.map((l) => l.listingId))
  const other: string[] = [], theirs: string[] = []
  for (const l of looked) {
    const now = shown.get(l.listingId)
    if (!now) continue
    if (now.priceCents !== null && now.priceCents !== l.nowCents) other.push(`${l.sku} shows ${money(now.priceCents, l.currency)}, Nexus has ${money(l.nowCents!, l.currency)}`)
    if (now.compareAt !== null && now.compareAt * 100 > (now.priceCents ?? 0)) theirs.push(`${l.sku} ${money(Math.round(now.compareAt * 100), l.currency)}`)
  }
  const zone = [...shown.values()].find((s) => s.timezone)?.timezone, ours = zoneOfMarket('GLOBAL')
  return [
    ...(process.env.NEXUS_ENABLE_PRICE_SALES === '0' ? ['The clock of the sales is switched off on this server: nothing would start or end this sale in the store.'] : []),
    ...(other.length ? [`The store has other prices than Nexus: ${listed(other)}. After the sale the price of Nexus goes in.`] : []),
    ...(theirs.length ? [`The store has a crossed-out price of its own: ${listed(theirs)}. During the sale buyers see the one of the sale; after it the old one is back.`] : []),
    ...(zone && zone !== ours ? [`The clock of the store is ${zone}. The days of this sale go by ${ours}, the clock of the business.`] : []),
    ...(shown.size < looked.length ? [`The store did not say what it shows for ${plural(looked.length - shown.size, 'price')} of this sale.`] : []),
  ]
}

// ── a sale as it is kept in a change, for Undo ──────────────────────

type Sale = Prisma.PriceSaleGetPayload<{ include: { lines: true } }>
/** The sale as undo compares it: what a person set, never what the clock does by itself. */
export const factsOf = (sale: Sale) => ({
  name: sale.name, how: sale.how, value: Number(sale.value), currency: sale.currency, endsIn90: sale.endsIn90, firstDay: sale.firstDay.toISOString().slice(0, 10), lastDay: sale.lastDay?.toISOString().slice(0, 10) ?? null, ended: sale.endedAt !== null,
  prices: basisOf(sale.lines.map((l) => `${l.channelListingId ?? l.sku}|${Number(l.salePrice)}`).sort()),
})
export const readSale = (id: string): Promise<Sale | null> => prisma.priceSale.findUnique({ where: { id }, include: { lines: { orderBy: [{ sku: 'asc' }, { id: 'asc' }] } } })

/** A price line of the list, as the read tool gives it. */
const STATE_WORDS: Record<string, string> = { PLANNED: 'waits for its day', SENT: 'the channel has it', ON: 'on', REFUSED: 'did not go', ENDED: 'over, the old price is back', NOT_BACK: 'over, but the old price is not back', WAITS_BACK: 'over, but the listing is paused: the old price goes when the pause ends' }
export function lineOut(l: SaleLineNow, store: ShopNow | undefined) {
  const say = (cents: number | null) => (cents === null ? null : l.currency ? money(cents, l.currency) : (cents / 100).toFixed(2))
  const crossed = store?.compareAt == null ? null : Math.round(store.compareAt * 100)
  return {
    sku: l.sku, product: l.name, ...(l.colour ? { colour: l.colour } : {}), ...(l.size ? { size: l.size } : {}), where: l.where, before: say(l.wasCents), salePrice: say(l.saleCents), lowestOf30DaysBefore: say(l.oldCents),
    state: wayOf(l.column.split(':')[0]) === 'BY_HAND' && l.state === 'PLANNED' ? 'a person makes it by hand at the channel' : STATE_WORDS[l.state] ?? l.state, ...(l.words ? { words: l.words } : {}), ...(l.pieces === null ? {} : { pieces: l.pieces }),
    ...(store && store.priceCents !== null && l.currency ? { buyersSeeInTheStore: besideWords(store.priceCents, crossed, l.currency), ...(l.nowCents !== null && store.priceCents !== l.nowCents ? { notAsInNexus: `Nexus has ${say(l.nowCents)}` } : {}) } : {}),
  }
}
