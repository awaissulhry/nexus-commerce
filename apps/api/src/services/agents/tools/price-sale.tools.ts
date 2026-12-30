/**
 * Round 37 — `price-sales` (read) and `set-price-sale`: the sales of Pricing › Sales and offers, on every channel the page can.
 *
 *   make          looks at every price first (`checkSale`), as the window does, and sends it (`makeSale`)
 *   change        a sale that waits: everything; one that runs: its last day and its name (`changeSale`)
 *   move          the same prices on other days (`moveSale`)
 *   end           at once, on every channel; also what is no sale of this page: a typed sale, an event, “buy more”, a planned price, a discount
 *                 that ended here and still runs on eBay. A BRAKE: it follows the switch of the business
 *   start-again   the Undo of “end”, while its last day is not over
 *   put-back      the old price once more, where a channel did not take it back: the end of a sale that is over
 *
 * What a buyer sees waits for a person each time (person-locks.ts): make, change, move, start-again. Prices under a floor or at a loss go only when
 * the request says so (`alsoUnderFloor`), and they stand first in what the person reads. Who may not see costs reads that a price is too low, never
 * what it leaves: those words have keys of their own (`youKeep`, `lowInDetail`).
 *
 * Shopify knows no sale. Nexus puts the price in on the first day, crosses out the lowest price of the 30 days before, and puts both back after the
 * last day, by its clock (`tickSales`), with nobody at a page: services/pricing/sales/shop-buyer-sees.vitest.test.ts.
 */
import { z } from 'zod'
import { FEATURES as F, FIELDS } from '@nexus/shared/permissions'
import prisma from '../../../db.js'
import { dayWords } from '../../pricing/days-words.js'
import { money } from '../../pricing/money-words.js'
import { plainLine } from '../../pricing/plain-money.js'
import { todayIn, zoneOfMarket } from '../../pricing/sale-days.js'
import { priceTable, readPriceTable, type PriceTable } from '../../pricing/prices/prices-read.js'
import { endLeftovers } from '../../pricing/sales/leftovers.js'
import { dropPlanned, putBackPlanned } from '../../pricing/sales/planned-prices.js'
import { endOther, undoOther } from '../../pricing/sales/sale-other.js'
import { planSale, wayOf, type SaleAsk, type SalePlan } from '../../pricing/sales/sale-plan.js'
import { changeSale, checkChange, checkSale, day, endSale, holdersOf, makeSale, markOf, movedAsk, moveSale, OPEN, putBack, undoEnd, whenOf, type EndAnswer, type SaleAnswer } from '../../pricing/sales/sale-write.js'
import { salesWithLines, stateOf, type SaleLineNow, type SaleRow } from '../../pricing/sales/sales-read.js'
import { personLockOf } from '../person-locks.js'
import type { AgentTool, ToolChange, ToolContext, ToolResult, ToolUndo } from '../tool-types.js'
import {
  basisOf, besideWords, centsOf, changeLines, daysWords, factsOf, givesWords, heldNow, isHalfOff, isTyped, lineOut, listed, moneyParts, named, ownPrices, placeKeys, placesOf, plural, productIdsOf, readSale, refuse, rowGives, saying, SHOWN, staysOut, storeNow, storeWarnings, type Places,
} from './price-sale-kit.js'
import { recordedUndo } from './undo-record.js'
import { staleRefusal } from './stale-preview.js'

const NAME = 'set-price-sale'
const SALE_ID = z.string().trim().min(1).max(300)
const DAY = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'a day as YYYY-MM-DD')
const flag = z.preprocess((value) => (value === 'true' ? true : value === 'false' ? false : value), z.boolean())
const lower = (value: unknown) => (typeof value === 'string' ? value.trim().toLowerCase() : value)

// ── price-sales ─────────────────────────────────────────────────────

const KIND_WORDS: Record<SaleRow['kind'], string> = { SALE: 'sale', TYPED: 'a sale typed on the product', EVENT: 'an event', BUY_MORE: 'buy more, pay less (eBay)', PRICE_CHANGE: 'a new master price on a later day' }
const readInput = z.object({
  saleId: SALE_ID.optional().describe('one sale with all its prices, and what buyers see in the Shopify store right now; its id from the list'),
  when: z.preprocess(lower, z.enum(['running', 'planned', 'ended'])).optional().describe('only sales that run, wait for their day, or are over (the last 180 days). Without it: all, those that run first'),
  search: z.string().trim().min(1).max(100).optional().describe('a word of the name of the sale or of a product, or a SKU'),
  where: z.string().trim().min(1).max(60).optional().describe('only sales at one place: a channel (SHOPIFY) or a market of it (AMAZON:IT)'),
  older: flag.optional().describe('true: also sales that ended more than 180 days ago'),
  limit: z.coerce.number().int().min(1).max(50).optional().describe('how many sales, or prices of one sale (default 20, at most 50)'),
  cursor: z.string().trim().regex(/^\d{1,6}$/).optional().describe('nextCursor of the answer before'),
})

/** What can be asked for now, in the words of set-price-sale. */
function canDo(row: SaleRow, today: string): string[] {
  const does = new Set(row.actions)
  return [
    ...(does.has('END') ? ['end'] : []), ...(does.has('PUT_BACK') ? ['put-back'] : []), ...(does.has('BY_HAND') ? ['a person does it by hand at the channel'] : []),
    ...(does.has('CHANGE') ? (row.kind === 'SALE' ? ['change', 'move'] : row.kind === 'PRICE_CHANGE' ? ['schedule-price-change for another price or day'] : ['a person finishes it in Pricing › Sales and offers']) : []),
    ...(does.has('AGAIN') ? [row.ask && row.ask.lastDay >= today ? 'start-again' : 'make (a new sale with new days)'] : []),
  ]
}
/** "€80.00 (before €100.00)", the lowest and the highest when they differ; nothing when the places sell in different money. */
function priceRange(lines: readonly SaleLineNow[]): string | null {
  const currency = lines[0]?.currency
  if (!currency || lines.some((l) => l.currency !== currency)) return null
  const range = (values: Array<number | null>) => { const known = values.filter((v): v is number => v !== null), low = Math.min(...known), high = Math.max(...known); return !known.length ? '?' : low === high ? money(low, currency) : `${money(low, currency)} to ${money(high, currency)}` }
  const old = lines.some((l) => l.oldCents !== null) ? `; lowest of the 30 days before ${range(lines.map((l) => l.oldCents))}` : ''
  return `${range(lines.map((l) => l.saleCents))} (before ${range(lines.map((l) => l.wasCents))}${old})`
}
const dayLine = (r: SaleRow) => (r.day === null ? null : r.when === 'RUNNING' ? `day ${r.day}${r.days === null ? '' : ` of ${r.days}`}` : r.when === 'PLANNED' ? `begins in ${plural(r.day, 'day')}` : `ended ${plural(r.day, 'day')} ago`)
/** That a price is under its floor is told by its cost: a key of its own, and the state says the rest to everybody. */
const stateWords = (r: SaleRow, lines: readonly SaleLineNow[]) =>
  r.state.code === 'UNDER_FLOOR' ? { state: stateOf({ when: r.when, kind: r.kind, createdAt: new Date(0) }, lines, r.stock, false).words, underTheFloor: r.state.words } : { state: r.state.words }
const rowOut = (r: SaleRow, lines: readonly SaleLineNow[], today: string, mayChange: boolean) => ({
  saleId: r.id, kind: KIND_WORDS[r.kind], name: r.name, when: r.when.toLowerCase(), ...stateWords(r, lines), gives: rowGives(r), prices: priceRange(lines), firstDay: r.firstDay, lastDay: r.lastDay, days: dayLine(r),
  where: r.whereNames, products: [...r.products.map((p) => [p.name, p.colour].filter(Boolean).join(', ')), ...(r.productCount > r.products.length ? [`and ${r.productCount - r.products.length} more`] : [])], sizes: r.sizes,
  ...(r.sold ? { sold: { pieces: r.sold.pieces, sameDaysBefore: r.sold.before } } : {}), ...(r.stock ? { stock: { piecesNow: r.stock.here, neededUntilItsLastDay: r.stock.needed } } : {}),
  ...(r.lowest ? { lowestMargin: `${r.lowest.margin} % (${r.lowest.name}, ${r.lowest.where})` } : {}), ...(r.overlaps.length ? { samePricesAlsoIn: r.overlaps } : {}),
  ...(r.problems.length ? { lookAt: [...r.problems.slice(0, 5).map((p) => `${p.sku} on ${p.where}: ${p.words}`), ...(r.problems.length > 5 ? [`and ${r.problems.length - 5} more`] : [])] } : {}),
  ...(mayChange ? { canDo: canDo(r, today) } : {}),
})
const YOU_MAY_NOT = 'You may read sales. To change them somebody needs the right to change prices.'

const priceSales: AgentTool = {
  name: 'price-sales',
  title: 'Sales and offers',
  category: 'pricing',
  riskTier: 'low',
  readOnly: true,
  requires: [F.pricingView],
  // One sale by id: the Shopify store is asked what it shows now.
  openWorld: true,
  // What a sale leaves: only for who may see all money, as on the page.
  restrictedFields: { lowestMargin: FIELDS.financialsView, underTheFloor: FIELDS.financialsView },
  input: readInput,
  description:
    'Every sale and offer of this business in one list, as Pricing › Sales and offers has it: Amazon, eBay, Shopify, Etsy. For each one: runs, planned or over, what it gives, its days, products and places, the sale price with the price before and the '
    + 'lowest price of the 30 days before (the old price a buyer may read, EU rule), what was sold, how many pieces are left, what did not go and why, and what can be done now. It also holds sales typed on a product, events, “buy more, pay less” of eBay and new '
    + 'prices for a later day. With saleId: every price of one sale, and for Shopify what buyers see in the store right now (price and crossed-out price). '
    + 'Make, change or end one with set-price-sale. Discount codes are another tool (shop-discounts).',
  handler: (args, ctx) => saying(async () => {
    const a = args as z.infer<typeof readInput>, mayChange = ctx.can(F.pricingEdit), today = todayIn('GLOBAL')
    const from = Number(a.cursor ?? 0), take = a.limit ?? 20, sales = (older: boolean) => salesWithLines(true, new Date(), older)
    let { list, lines } = await sales(a.older === true)
    if (a.saleId) {
      // One that ended long ago is read too, without being asked for it.
      if (!a.older && !list.rows.some((r) => r.id === a.saleId)) ({ list, lines } = await sales(true))
      const row = list.rows.find((r) => r.id === a.saleId) ?? refuse('There is no such sale any more. Read the list again.')
      const all = lines.get(row.id) ?? [], part = all.slice(from, from + take), store = await storeNow(part.map((l) => l.listingId))
      return { ok: true, data: { sale: rowOut(row, all, today, mayChange), pricesInIt: all.length, lines: part.map((l) => lineOut(l, l.listingId ? store.get(l.listingId) : undefined)), ...(from + take < all.length ? { nextCursor: String(from + take) } : {}), ...(mayChange ? {} : { note: YOU_MAY_NOT }) } }
    }
    const word = a.search?.toLowerCase(), place = a.where?.toUpperCase()
    const rows = list.rows.filter((r) => (!a.when || r.when.toLowerCase() === a.when) && (!place || r.where.some((key) => key.toUpperCase() === place || key.toUpperCase().startsWith(`${place}:`)))
      && (!word || [r.name, ...(lines.get(r.id) ?? []).flatMap((l) => [l.sku, l.name])].some((text) => text.toLowerCase().includes(word))))
    return {
      ok: true,
      data: {
        counts: { running: list.counts.RUNNING, planned: list.counts.PLANNED, ended: list.counts.ENDED }, found: rows.length, sales: rows.slice(from, from + take).map((r) => rowOut(r, lines.get(r.id) ?? [], today, mayChange)), ...(from + take < rows.length ? { nextCursor: String(from + take) } : {}),
        channels: list.channels.map((c) => `${c.channel}: ${c.held ?? c.words}`), today,
        ...(list.leftovers ? { stillOnEbay: { words: list.leftovers.words, saleIds: list.leftovers.ids.slice(0, 50), products: list.leftovers.names, ...(mayChange ? { canDo: ['end, one id at a time'] } : {}) } } : {}),
        ...(mayChange ? {} : { note: YOU_MAY_NOT }),
      },
    }
  }, 'Nothing was read.'),
}

// ── set-price-sale ──────────────────────────────────────────────────

const ACTIONS = ['make', 'change', 'move', 'end', 'start-again', 'put-back'] as const
const setInput = z.object({
  action: z.preprocess(lower, z.enum(ACTIONS)).describe('make a new sale · change one (a running one: only its last day and its name) · move it to other days with the prices it has · end it now · start-again one that was ended before its last day · put-back the old price where the channel did not take it'),
  saleId: SALE_ID.optional().describe('the sale, from price-sales; not for make'),
  name: z.string().trim().min(1).max(120).optional().describe('make, change: its name. Only people in Nexus see it, buyers never'),
  how: z.preprocess(lower, z.enum(['percent', 'amount', 'price'])).optional().describe('make, change: percent off, an amount off, or one new price for all'),
  value: z.coerce.number().positive().max(1_000_000).optional().describe('make, change: the percent (20 = 20 % off), or the money (12.50)'),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).optional().describe('with amount or price: its money (EUR). Places that sell in other money stay out. Needed only when the places differ'),
  endsIn90: flag.optional().describe('make, change: true = each price goes down to the next .90'),
  firstDay: DAY.optional().describe('make, change, move: the first day, YYYY-MM-DD, today at the earliest'),
  lastDay: DAY.optional().describe('make, change, move: the last day; the sale still counts on it, until midnight'),
  products: z.array(z.string().trim().min(1).max(120)).min(1).max(250).optional().describe('make, change: SKUs or product ids. A family stands for all its sizes. With change: the whole new list'),
  where: z.array(z.string().trim().min(2).max(60)).min(1).max(50).optional().describe('make, change: the places, such as SHOPIFY:GLOBAL, AMAZON:IT, EBAY:DE, or a channel for all its markets (SHOPIFY). With change: the whole new list'),
  ownPrices: z.array(z.object({
    product: z.string().trim().min(1).max(120).describe('SKU or product id; a family means all its sizes'),
    where: z.string().trim().min(2).max(60).optional().describe('one of the places; without it: all of them'),
    price: z.coerce.number().positive().max(1_000_000).describe('its sale price, in the money of the place'),
  })).min(1).max(250).optional().describe('make, change: another sale price for single products'),
  alsoUnderFloor: flag.optional().describe('make, change: true = also prices that do not cover all costs and 15 %, or that lose money. Only when the person said so. A lowest price that somebody typed always holds'),
  changeId: z.string().trim().min(1).max(64).optional().describe('only undo-change fills this in'),
})
type SetArgs = z.infer<typeof setInput>
export const PRICE_SALE_MATERIAL = ['action', 'basis']

interface Ran { data: Record<string, unknown>; error?: string; change?: ToolChange }
interface Planned { preview: Record<string, unknown>; run: (by: string) => Promise<Ran> }

const CLOCK = zoneOfMarket('GLOBAL')
const HOW = { percent: 'PERCENT', amount: 'AMOUNT', price: 'PRICE' } as const
const NO_SALE = 'There is no such sale any more. Read price-sales again.'
/** Arguments that say what a sale is; the other actions take none of them. */
const ABOUT = ['name', 'how', 'value', 'currency', 'endsIn90', 'products', 'where', 'ownPrices', 'alsoUnderFloor'] as const
const given = (a: SetArgs, keys: readonly (keyof SetArgs)[]) => keys.filter((key) => a[key] !== undefined)

/** Lines the channel or the door did not take, as they came back. */
const notTaken = (refused: SaleAnswer['refused']) => refused.slice(0, SHOWN).map((r) => `${r.sku ? `${r.sku} on ` : ''}${r.column}: ${r.words}`)
async function sold(answer: SaleAnswer | null, action: SetArgs['action'], before: Record<string, unknown>): Promise<Ran> {
  if (!answer) refuse(NO_SALE)
  const sale = answer!.saleId ? await readSale(answer!.saleId) : null
  const refused = notTaken(answer!.refused), stayedOut = answer!.left.length + answer!.low.length
  return {
    data: { saleId: answer!.saleId, pricesInTheSale: answer!.count, ...(stayedOut ? { stayedOut } : {}), ...(refused.length ? { didNotGo: refused } : {}), look: 'price-sales with this saleId shows every price, and what buyers see in the Shopify store.' },
    ...(answer!.count ? {} : { error: refused.length ? `No price is in the sale: ${listed(refused, 3)}.` : 'No price is in the sale: every one of them stayed out.' }),
    ...(sale ? { change: { before: { action, saleId: sale.id, ...before }, after: { saleId: sale.id, sale: factsOf(sale) } } } : {}),
  }
}
async function ended(answer: EndAnswer | null, saleId: string, before: Record<string, unknown>, after: Record<string, unknown> = {}): Promise<Ran> {
  if (!answer) refuse(NO_SALE)
  const failed = notTaken(answer!.failed), sale = await readSale(answer!.undoId ?? saleId)
  return {
    data: { ended: answer!.ended, ...(answer!.undoId ? { saleId: answer!.undoId } : {}), ...(failed.length ? { stillRuns: failed } : {}), note: answer!.ended ? 'It is over. The channels get the old prices within minutes.' : 'Part of it still runs: its channel did not end it. Ask again, or a person looks at the channel.' },
    ...(answer!.ended ? {} : { error: `Not all of it ended: ${listed(failed, 3)}.` }),
    change: { before: { action: 'end', saleId, undoId: answer!.undoId ?? null, ...before }, after: { saleId, ...(sale ? { sale: factsOf(sale) } : { other: await otherNow(saleId, before.changeIds as string[] | undefined) }), ...after } },
  }
}

/** What the person reads before a sale goes out or changes: the low prices first, then the store, then the rest. */
async function planWarnings(plan: SalePlan, ask: SaleAsk, lowToo: boolean, places: Places): Promise<string[]> {
  const goes = plan.lines.filter((l) => l.ok && (lowToo || !l.ask)), low = goes.filter((l) => l.ask).map(plainLine), half = goes.filter(isHalfOff), typed = goes.filter((l) => isTyped(l, ask))
  const lowBy = [...new Set(low.map((l) => l.ask!))]
  const byHand = plan.columns.filter((c) => c.way === 'BY_HAND' && c.lines > 0)
  const less = ask.how === 'PERCENT' ? goes.filter((l) => l.shownPercent !== null && l.shownPercent < ask.value - 1 && !ask.own?.[l.listingId]) : []
  return [
    ...(low.length ? [`${plural(low.length, 'price goes', 'prices go')} out under a floor or at a loss: ${lowBy.map((words) => `${named(low.filter((l) => l.ask === words), places)}: ${words}`).join(' ')}`] : []),
    ...(half.length ? [`${plural(half.length, 'price is', 'prices are')} more than half off: ${named(half, places, true)}. Check that this is meant.`] : []),
    ...(typed.length ? [`${plural(typed.length, 'price was', 'prices were')} typed one by one: ${named(typed, places, true)}.`] : []),
    ...await storeWarnings(goes, places),
    ...(less.length ? [`Buyers read less than ${ask.value} % off for ${listed(less.map((l) => `${l.sku} (${l.shownPercent} %)`), 3)}: it was cheaper in the 30 days before, and by the EU rule that is the old price they may read.`] : []),
    ...(plan.along ? [`eBay puts a listing on sale as a whole: ${plural(plan.along, 'more size gets', 'more sizes get')} the discount too.`] : []),
    ...(byHand.length ? [`${listed(byHand.map((c) => c.name))}: no app can make a sale there. Nexus only reminds you, and a person does it by hand.`] : []),
  ]
}
interface About { action: SetArgs['action']; ask: SaleAsk; plan: SalePlan; lowToo: boolean; places: Places; summary: (goes: string) => string; fields?: Record<string, { from: unknown; to: unknown }>; warnings?: string[]; mark?: string | null; saleId?: string }
/** One preview for everything that puts prices into a sale: now → sale price, what stays out and why. */
async function planPreview({ action, ask, plan, lowToo, places, summary, fields = {}, warnings = [], mark = null, saleId }: About): Promise<Record<string, unknown>> {
  const goes = plan.lines.filter((l) => l.ok && (lowToo || !l.ask)), out = staysOut(plan, lowToo, places)
  if (!goes.length) refuse(plan.lines.length ? `No price would be in this sale. ${listed(out.map((o) => `${o.price}: ${o.why}`), 5)}` : 'These products have no price at these places.')
  const { changes, more } = changeLines(goes, ask, places, Math.max(5, SHOWN - Object.keys(fields).length)), words = [...await planWarnings(plan, ask, lowToo, places), ...warnings]
  const at = [...new Set(goes.map((l) => places.get(l.column)?.name ?? l.column))], products = new Set(goes.map((l) => `${l.name}|${l.colour ?? ''}`)).size
  return {
    action, summary: summary(`${plural(goes.length, 'price')} of ${plural(products, 'product')} on ${listed(at, 4)}`), ...(saleId ? { saleId } : {}), ...(words.length ? { warnings: words } : {}),
    changes: { ...fields, ...changes }, ...(more ? { morePrices: more } : {}),
    ...(out.length ? { staysOut: out.slice(0, SHOWN), ...(out.length > SHOWN ? { moreStayOut: out.length - SHOWN } : {}) } : {}),
    days: { first: ask.firstDay, last: ask.lastDay, clock: `Both days count, by the clock of each market (${CLOCK} for a store that sells everywhere).` },
    places: plan.columns.filter((c) => c.lines).map((c) => ({ where: c.name, prices: c.lines, how: c.way === 'SHOPIFY' ? 'Nexus puts the sale price in and crosses out the old one a few minutes after the first day begins, and puts both back a few minutes after the last day. Nobody has to be at a page.' : c.words })),
    totals: { prices: goes.length, products, stayOut: out.length }, ...moneyParts(plan, lowToo, places),
    basis: basisOf([mark, ask, lowToo, plan.along, plan.lines.map((l) => [l.listingId, l.nowCents, l.saleCents, l.oldCents, l.ok ? !!l.ask : l.no])]),
  }
}

/** What is asked for, with what stands there where nothing is said. */
async function askOf(a: SetArgs, now: SaleAsk | null, table: PriceTable): Promise<SaleAsk> {
  const how = a.how ? HOW[a.how] : now?.how ?? refuse('Say how: percent, amount or price, and the value.')
  if (a.value === undefined && (!now || how !== now.how)) refuse('Say how much (value).')
  const where = a.where ? placeKeys(a.where, table) : now?.where ?? refuse('Say where: SHOPIFY:GLOBAL, AMAZON:IT, or a channel for all its markets.')
  const ids = a.products ? [...new Set((await productIdsOf(a.products)).values())] : now?.productIds ?? refuse('Name the products (SKUs or ids).')
  const sells = [...new Set(table.columns.filter((c) => where.includes(c.key)).map((c) => c.currency))]
  const currency = how === 'PERCENT' ? null : a.currency ?? (now && now.how !== 'PERCENT' ? now.currency : null) ?? (sells.length === 1 ? sells[0] : refuse(`These places sell in ${sells.join(' and ')}. Say the currency of the ${how === 'AMOUNT' ? 'amount' : 'price'}; the others stay out.`))
  const firstDay = a.firstDay ?? now?.firstDay ?? refuse('Say the first day (YYYY-MM-DD).'), lastDay = a.lastDay ?? now?.lastDay ?? refuse('Say the last day (YYYY-MM-DD).')
  // Another percent is worked out for every price: one that somebody typed for a single line belongs to the old one.
  const kept = now && !given(a, ['how', 'value', 'currency', 'endsIn90']).length ? now.own ?? {} : {}
  const ask = { how, value: a.value === undefined ? now!.value : how === 'PERCENT' ? a.value : centsOf(a.value), currency, endsIn90: a.endsIn90 ?? now?.endsIn90 ?? false, firstDay, lastDay, productIds: ids, where, own: { ...kept, ...await ownPrices(a.ownPrices, where, table) } }
  return { name: a.name ?? now?.name ?? `${givesWords(ask)}, ${daysWords(firstDay, lastDay)}`, ...ask }
}

/** Products that were named and have no price at any of the places: nothing of them would be in the sale, and nobody would notice. */
async function notThere(a: SetArgs, plan: SalePlan, table: PriceTable): Promise<string[]> {
  if (!a.products) return []
  const inIt = new Set(plan.lines.map((l) => l.productId)), family = new Set(table.rows.flatMap((row) => (row.sizes.some((s) => inIt.has(s.productId)) ? [row.familyId] : [])))
  const missing = [...await productIdsOf(a.products)].filter(([, id]) => !inIt.has(id) && !family.has(id)).map(([ref]) => ref)
  return missing.length ? [`${listed(missing)}: no price at these places, so not in the sale.`] : []
}

async function planMake(a: SetArgs): Promise<Planned> {
  if (a.saleId) refuse('A new sale has no id yet: leave saleId out, or use change.')
  const now = new Date(), table = await priceTable({ fresh: true, now }), ask = await askOf(a, null, table), lowToo = a.alsoUnderFloor === true
  const today = ask.firstDay === todayIn('GLOBAL', now), plan = await checkSale(ask, now)
  return {
    preview: await planPreview({ action: 'make', ask, plan, warnings: await notThere(a, plan, table), lowToo, places: placesOf(table), summary: (goes) => `Makes the sale “${ask.name}”: ${givesWords(ask)}, ${goes}, ${daysWords(ask.firstDay, ask.lastDay)}.${today ? ' It starts at once.' : ''}` }),
    run: async (by) => sold(await makeSale(ask, { by, lowToo, source: 'CLAUDE' }), 'make', {}),
  }
}

const rowOf = async (saleId: string | undefined) => {
  if (!saleId) refuse('Say which sale (saleId from price-sales).')
  const { list, lines } = await salesWithLines(true)
  return { list, row: list.rows.find((r) => r.id === saleId) ?? null, lines: lines.get(saleId!) ?? [] }
}
const fieldsOf = (was: SaleAsk, next: SaleAsk, places: Places) => {
  const names = (keys: readonly string[]) => keys.map((key) => places.get(key)?.name ?? key).join(', '), same = (x: readonly string[], y: readonly string[]) => x.length === y.length && x.every((one) => y.includes(one))
  return {
    ...(was.name === next.name ? {} : { Name: { from: was.name, to: next.name } }), ...(givesWords(was) === givesWords(next) ? {} : { 'What it gives': { from: givesWords(was), to: givesWords(next) } }),
    ...(was.firstDay === next.firstDay ? {} : { 'First day': { from: dayWords(was.firstDay), to: dayWords(next.firstDay) } }), ...(was.lastDay === next.lastDay ? {} : { 'Last day': { from: dayWords(was.lastDay), to: dayWords(next.lastDay) } }),
    ...(same(was.where, next.where) ? {} : { Where: { from: names(was.where), to: names(next.where) } }), ...(same(was.productIds, next.productIds) ? {} : { Products: { from: plural(was.productIds.length, 'size'), to: 'another list, see the prices' } }),
  }
}
async function planChange(a: SetArgs, ctx: ToolContext): Promise<Planned> {
  const { row } = await rowOf(a.saleId)
  if (!row || row.kind !== 'SALE' || !row.ask || row.when === 'ENDED') return refuse(row ? 'Only a sale that waits or runs can change. Make a new one.' : NO_SALE)
  const was: SaleAsk = row.ask, now = new Date(), table = await priceTable({ now }), places = placesOf(table)
  const back = a.changeId ? await undoAsk(a, ctx) : null
  if (!back && !given(a, [...ABOUT, 'firstDay', 'lastDay']).length) refuse('Say what changes.')
  if (row.when === 'RUNNING' && !back && given(a, ['how', 'value', 'currency', 'endsIn90', 'products', 'where', 'ownPrices', 'firstDay']).length) refuse('This sale runs. Its last day and its name can change. For another price: end it and make a new one.')
  const ask = back ?? await askOf(a, was, table), lowToo = a.alsoUnderFloor === true || !!back
  const checked = (await checkChange(row.id, ask, { now, seen: row.seen })) ?? refuse(NO_SALE)
  const fields = fieldsOf(was, ask, places), run = async (by: string) => sold(await changeSale(row.id, ask, { by, lowToo, seen: row.seen }), 'change', { ask: was })
  if (checked.plan) return { run, preview: await planPreview({ action: 'change', ask, plan: checked.plan, lowToo, places, fields, warnings: await notThere(a, checked.plan, table), mark: row.seen, saleId: row.id, summary: (goes) => `Changes the sale “${was.name}”, which has not begun: ${givesWords(ask)}, ${goes}, ${daysWords(ask.firstDay, ask.lastDay)}.` }) }
  return { run, preview: runningPreview('change', row, fields, ask) }
}
/** A sale that runs moves only its last day and its name: no price changes. */
function runningPreview(action: SetArgs['action'], row: SaleRow, fields: Record<string, { from: unknown; to: unknown }>, ask: SaleAsk) {
  if (!Object.keys(fields).length) refuse('Nothing would change: it stands so already.')
  const longer = ask.lastDay > (row.lastDay ?? '9999')
  return { action, saleId: row.id, summary: `The sale “${row.name}” runs now. ${ask.lastDay === row.lastDay ? 'Only its name changes.' : `It runs ${longer ? 'longer' : 'shorter'}: until ${dayWords(ask.lastDay)}. Its prices stay.`}`, changes: fields, basis: basisOf([row.seen, ask]) }
}
/** The sale as it stood before a change, from the record of that change: whatever its length, and never from words written by hand. */
async function undoAsk(a: SetArgs, ctx: ToolContext): Promise<SaleAsk> {
  const kept = await recordedUndo(NAME, a.changeId, ctx.approvalId)
  if ('error' in kept) return refuse(`${kept.error}.`)
  const before = kept.change.before as { saleId?: string; ask?: SaleAsk } | null
  return before?.ask && before.saleId === a.saleId ? before.ask : refuse('This change does not say what stood there before.')
}
async function planMove(a: SetArgs): Promise<Planned> {
  if (!a.firstDay && !a.lastDay) refuse('Say the new first or last day.')
  const { row } = await rowOf(a.saleId), sale = row?.kind === 'SALE' ? await readSale(row.id) : null
  if (!row || !sale || row.when === 'ENDED') return refuse(row ? 'Only a sale that waits or runs can move. Make a new one.' : NO_SALE)
  const days = { firstDay: a.firstDay ?? row.ask!.firstDay, lastDay: a.lastDay ?? row.ask!.lastDay }, ask = movedAsk(sale, days), places = placesOf(await priceTable())
  const checked = (await checkChange(row.id, ask, { seen: row.seen })) ?? refuse(NO_SALE), { 'First day': first, 'Last day': last } = fieldsOf(row.ask!, { ...row.ask!, ...days }, places) as Record<string, { from: unknown; to: unknown }>
  const fields = { ...(first ? { 'First day': first } : {}), ...(last ? { 'Last day': last } : {}) }
  const run = async (by: string) => sold(await moveSale(row.id, days, { by, seen: row.seen }), 'move', { days: { firstDay: row.ask!.firstDay, lastDay: row.ask!.lastDay } })
  if (!checked.plan) return { run, preview: runningPreview('move', row, fields, ask) }
  if (!Object.keys(fields).length) refuse('Nothing would change: it has these days already.')
  return { run, preview: await planPreview({ action: 'move', ask, plan: checked.plan, lowToo: true, places, fields, mark: row.seen, saleId: row.id, summary: (goes) => `Moves the sale “${row.name}” to ${daysWords(days.firstDay, days.lastDay)}, with the prices it has: ${goes}.` }) }
}

/** What a price goes back to when the sale ends. Shopify also gets the crossed-out price from before. */
const backWords = (l: SaleLineNow): string => {
  const cents = l.normalCents ?? l.wasCents
  if (cents === null || !l.currency) return 'the price from before'
  return besideWords(cents, l.back?.compareAt == null ? null : Math.round(l.back.compareAt * 100), l.currency)
}
/** `held`: what Nexus holds itself. A price that was typed during the sale stays when it ends. */
const endLines = (lines: readonly SaleLineNow[], held: ReadonlyMap<string, number | null> = new Map()) => Object.fromEntries(lines.slice(0, SHOWN).map((l) => [`${l.sku} on ${l.where}`, { from: l.saleCents === null || !l.currency ? 'the sale price' : besideWords(l.saleCents, wayOf(l.column.split(':')[0]) === 'SHOPIFY' ? l.oldCents : null, l.currency), to: typedSince(l, held) ?? backWords(l) }]))
const typedSince = (l: SaleLineNow, held: ReadonlyMap<string, number | null>): string | null => {
  const now = l.state === 'ON' && l.listingId ? held.get(l.listingId) : undefined
  return now === undefined || now === null || now === l.saleCents || !l.currency ? null : `${money(now, l.currency)}: it was typed during the sale, and it stays`
}
const OF_OTHER_KIND = /^(markdown|volume):/

async function planEnd(a: SetArgs): Promise<Planned> {
  const { list, row, lines } = await rowOf(a.saleId), id = a.saleId!
  if (OF_OTHER_KIND.test(id)) {
    if (!list.leftovers?.ids.includes(id)) refuse(NO_SALE)
    return {
      preview: { action: 'end', saleId: id, summary: 'Ends a discount on eBay that ended in Nexus already: buyers still get it.', changes: { 'Discount on eBay': { from: 'still runs', to: 'ended' } }, basis: basisOf([id]) },
      run: async (by) => { const r = await endLeftovers([id], by); return r.ended ? { data: { ended: true }, change: { before: { action: 'end', saleId: id, undoId: null }, after: { saleId: id, other: { over: true } } } } : { data: { ended: false }, error: `eBay did not end it: ${listed(r.failed)}.` } },
    }
  }
  if (!row) return refuse(NO_SALE)
  if (row.when === 'ENDED') return refuse(row.actions.includes('PUT_BACK') ? 'This sale is over, but not every old price is back. Use put-back.' : 'This sale is over already.')
  if (!row.actions.includes('END')) return refuse('A person ends this one in Pricing › Sales and offers.')
  const open = lines.filter((l) => row.kind !== 'SALE' || (OPEN as readonly string[]).includes(l.state) || l.state === 'NOT_BACK'), waits = row.when === 'PLANNED'
  const byHand = open.length > 0 && open.every((l) => wayOf(l.column.split(':')[0]) === 'BY_HAND')
  const undo = row.kind === 'BUY_MORE' ? 'It cannot be started again: a person makes a new one.' : row.kind === 'EVENT' ? 'undo-change starts it again until its last day.' : row.kind === 'PRICE_CHANGE' ? 'undo-change plans it again until its day.' : 'undo-change starts it again until its last day.'
  const what = row.kind === 'PRICE_CHANGE' ? `Takes back the new master price of “${row.name}” planned for ${row.firstDay ? dayWords(row.firstDay) : 'a later day'}. The price stays as it is.`
    : waits ? `Takes back ${KIND_WORDS[row.kind]} “${row.name}” before its first day. No buyer has seen it.`
      : `Ends ${KIND_WORDS[row.kind]} “${row.name}” now${open.length ? `: ${plural(open.length, 'price goes', 'prices go')} back` : ''}.${byHand ? ' A person also has to end it by hand at the channel.' : ''}`
  const { before, run } = row.kind === 'PRICE_CHANGE'
    ? { before: { changeIds: row.changeIds! }, run: async () => { const r = await dropPlanned(row.changeIds!); return { ended: true, undoId: id, failed: [], ids: r.ids } as EndAnswer } }
    : { before: {}, run: (by: string) => (row.kind === 'SALE' ? endSale(id, by) : endOther(id, row.listingIds ?? [], by)) }
  return {
    preview: { action: 'end', saleId: id, summary: what, changes: waits || !open.length ? { [row.name]: { from: `${rowGives(row)}, ${row.firstDay ? daysWords(row.firstDay, row.lastDay) : 'without days'}`, to: waits ? 'taken back' : 'over' } } : endLines(open, await heldNow(open.map((l) => l.listingId))), ...(open.length > SHOWN && !waits ? { morePrices: open.length - SHOWN } : {}), undo, totals: { prices: open.length }, basis: basisOf([id, row.seen ?? null, row.when, row.changeIds ?? row.listingIds ?? null]) },
    run: async (by) => ended(await run(by), id, before),
  }
}
async function planAgain(a: SetArgs, ctx: ToolContext): Promise<Planned> {
  if (!a.saleId) refuse('Say which sale (saleId from price-sales).')
  const id = a.saleId!, now = new Date()
  if (id.includes(':')) return otherAgain(a, ctx)
  const sale = await readSale(id)
  if (!sale) return refuse(NO_SALE)
  if (!sale.endedAt) return refuse('This sale has not ended. There is nothing to start again.')
  const first = day(sale.firstDay), last = sale.lastDay ? day(sale.lastDay) : null
  const open = sale.lines.filter((l) => l.state === 'ENDED' && l.channelListingId && whenOf(sale, l.marketplace, now) !== 'ENDED')
  if (!open.length || last === null) return refuse('The last day of this sale is over. Make a new one with new days.')
  const table = await readPriceTable(now), ask = movedAsk({ ...sale, lines: open }, { firstDay: first, lastDay: last }), plan = await planSale(ask, table, { now, saleId: id })
  // As `undoEnd` says it: a price that another sale took since would be in two.
  const taken = plan.lines.find((l) => l.no === 'OTHER_SALE')
  if (taken) refuse(`${taken.sku}: ${taken.words}. Make a new sale for the others.`)
  return {
    preview: await planPreview({ action: 'start-again', ask, plan, lowToo: true, places: placesOf(table), mark: markOf(sale), saleId: id, summary: (goes) => `Starts the sale “${sale.name}” again, with the prices it had: ${goes}, until ${dayWords(last)}.` }),
    run: async (by) => sold(await undoEnd(id, by), 'start-again', {}),
  }
}
/** An event or a planned price that was ended here. */
async function otherAgain(a: SetArgs, ctx: ToolContext): Promise<Planned> {
  const id = a.saleId!, kind = id.slice(0, id.indexOf(':'))
  if (kind !== 'change' && kind !== 'event') refuse('This one cannot be started again. Make a new one.')
  const kept = a.changeId ? await recordedUndo(NAME, a.changeId, ctx.approvalId) : null
  if (kept && 'error' in kept) refuse(`${kept.error}.`)
  const before = kept && 'change' in kept ? (kept.change.before as { saleId?: string; changeIds?: string[] } | null) : null
  const changeIds = kind === 'change' ? (before?.saleId === id && before.changeIds) || [id.slice(7)] : undefined
  const stands = await otherNow(id, changeIds)
  if (!stands.over) refuse(stands.words === 'gone' ? NO_SALE : 'It has not ended. There is nothing to start again.')
  return {
    preview: { action: 'start-again', saleId: id, summary: kind === 'change' ? `Plans the new master price again: ${plural(changeIds!.length, 'size')}, on the day it had.` : 'Starts the discounts of this event again, on the days it has.', changes: { [kind === 'change' ? 'Planned price' : 'Event']: { from: 'taken back', to: kind === 'change' ? 'planned' : 'on' } }, basis: basisOf([id, changeIds ?? null]) },
    run: async (by) => {
      if (changeIds) await putBackPlanned(changeIds); else if (!await undoOther(id, by)) refuse(NO_SALE)
      return { data: { startedAgain: true }, change: { before: { action: 'start-again', saleId: id, ...(changeIds ? { changeIds } : {}) }, after: { saleId: id, other: await otherNow(id, changeIds) } } }
    },
  }
}
/** Is this row, which is no sale of its own, over? */
async function otherNow(id: string, changeIds?: string[]): Promise<{ over: boolean; words?: string }> {
  const [kind, own] = [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)]
  if (kind === 'change') { const rows = await prisma.scheduledProductChange.findMany({ where: { id: { in: changeIds ?? [own] }, kind: 'PRICE' }, select: { status: true } }); return rows.length ? { over: rows.every((r) => r.status === 'CANCELLED') } : { over: true, words: 'gone' } }
  if (kind === 'event') { const event = await prisma.retailEvent.findUnique({ where: { id: own }, select: { isActive: true } }); return event ? { over: !event.isActive } : { over: true, words: 'gone' } }
  if (kind === 'buymore') { const offer = await prisma.ebayVolumePromotion.findUnique({ where: { id: own }, select: { status: true } }); return { over: !offer || offer.status === 'ENDED' } }
  return { over: true }
}
async function planPutBack(a: SetArgs): Promise<Planned> {
  const { row, lines } = await rowOf(a.saleId), left = lines.filter((l) => l.state === 'NOT_BACK')
  if (!row) return refuse(NO_SALE)
  if (!left.length) return refuse('Every old price of this sale is back. There is nothing to put back.')
  // Another sale can have the price by now. Then nothing is sent: that sale noted the old price and puts it back when it ends.
  const holders = await holdersOf(left.flatMap((l) => l.listingId ?? []), row.id), holder = (l: SaleLineNow) => holders.get(l.listingId ?? ''), sent = left.filter((l) => !holder(l))
  const does = !sent.length ? 'Another sale has it now, so nothing is sent, and this one is closed.' : `Sends the old price once more${sent.length < left.length ? ` for ${sent.length} of them; the others belong to another sale now` : ''}.`
  const theirs = Object.fromEntries(left.filter(holder).slice(0, SHOWN).map((l) => [`${l.sku} on ${l.where}`, { from: `the price of the sale “${holder(l)!.name}”`, to: `stays: “${holder(l)!.name}” has this price now` }]))
  return {
    preview: { action: 'put-back', saleId: row.id, summary: `The sale “${row.name}” is over, and ${plural(left.length, 'price is', 'prices are')} not back. ${does}`, warnings: [listed(left.map((l) => `${l.sku} on ${l.where}: ${l.words ?? 'the channel did not take it'}`), 3)], changes: { ...endLines(sent), ...theirs }, ...(left.length > SHOWN ? { morePrices: left.length - SHOWN } : {}), totals: { prices: left.length }, basis: basisOf([row.id, left.map((l) => [l.listingId, holder(l)?.name ?? null]).sort()]) },
    run: async (by) => {
      const { data, error } = await ended(await putBack(row.id, by), row.id, {})
      return { data: { ...data, ...(sent.length || error ? {} : { note: 'Nothing was sent: another sale has the price now, and it puts the old one back when it ends. This one is closed.' }) }, ...(error ? { error } : {}) }
    },
  }
}

const TAKES: Record<Exclude<SetArgs['action'], 'make' | 'change'>, readonly (keyof SetArgs)[]> = { move: ['firstDay', 'lastDay'], end: [], 'start-again': [], 'put-back': [] }
async function planOf(a: SetArgs, ctx: ToolContext): Promise<Planned> {
  if (a.action !== 'make' && a.action !== 'change') {
    const extra = given(a, [...ABOUT, 'firstDay', 'lastDay']).filter((key) => !TAKES[a.action as 'move'].includes(key))
    if (extra.length) refuse(`“${a.action}” takes no ${extra.join(', ')}. Use change for that.`)
  }
  if (a.changeId && a.action !== 'change' && a.action !== 'start-again') refuse('changeId is only for undo-change.')
  switch (a.action) {
    case 'make': return planMake(a)
    case 'change': return planChange(a, ctx)
    case 'move': return planMove(a)
    case 'end': return planEnd(a)
    case 'start-again': return planAgain(a, ctx)
    default: return planPutBack(a)
  }
}

interface Kept { action?: SetArgs['action']; saleId?: string; undoId?: string | null; changeIds?: string[]; days?: { firstDay: string; lastDay: string } }
const UNDO: ToolUndo = {
  async current(change) {
    const { saleId, other } = (change.after ?? {}) as { saleId?: string; other?: unknown }, before = (change.before ?? {}) as Kept
    if (!saleId) return null
    if (other) return { saleId, other: await otherNow(saleId, before.changeIds) }
    // A sale typed on a product became a sale of the list when it ended: that one is looked at.
    const sale = await readSale(before.undoId ?? saleId)
    return { saleId, sale: sale && factsOf(sale) }
  },
  request(change) {
    const { action, saleId, undoId, changeIds, days } = (change.before ?? {}) as Kept
    if (!saleId) return { refusal: 'This change names no sale.' }
    switch (action) {
      case 'make': case 'start-again': return { tool: NAME, args: { action: 'end', saleId } }
      case 'end': return undoId ? { tool: NAME, args: { action: 'start-again', saleId: undoId, ...(changeIds && change.id ? { changeId: change.id } : {}) } } : { refusal: 'It cannot be started again. Make a new sale (action make).' }
      case 'move': return { tool: NAME, args: { action: 'move', saleId, ...days } }
      case 'change': return change.id ? { tool: NAME, args: { action: 'change', saleId, changeId: change.id } } : { refusal: 'The record of this change has no number, so nobody knows what stood there before.' }
      default: return { refusal: 'The old prices are back. Make a new sale if they should be lower again.' }
    }
  },
}

/** Ending a sale only takes a discount away. A planned price is another thing: taking it back can keep an old low price. */
const waitsAfterWords = (a: Record<string, unknown>) => !(a.action === 'put-back' || (a.action === 'end' && typeof a.saleId === 'string' && !a.saleId.trim().startsWith('change:')))

const setPriceSale: AgentTool = {
  name: NAME,
  title: 'Make, change or end a sale',
  category: 'pricing',
  riskTier: 'high',
  readOnly: false,
  requires: [F.pricingEdit],
  input: setInput,
  alwaysAsk: true,
  openWorld: true,
  // The prices come back; orders at the sale price stay.
  reversibility: 'partial',
  maxClaudeTrust: 'ask',
  alwaysPersonFor: personLockOf(NAME),
  afterOutsideWords: waitsAfterWords,
  // What a price leaves, and how low it may go: only for who may see all money, as on the page.
  restrictedFields: { youKeep: FIELDS.financialsView, lowInDetail: FIELDS.financialsView },
  undo: UNDO,
  description:
    'Make, change, move, end or start again a sale with a first and a last day, for chosen products on Shopify, Amazon and eBay (Etsy and WooCommerce: Nexus only reminds a person). This is the tool for a sale, also of a whole family or in many markets at once. '
    + 'Shopify has no sale dates: Nexus puts the sale price in on the first day, with the old price crossed out beside it, and puts both back after the last day by its own clock. Amazon and eBay start and end it by themselves. '
    + 'The preview shows each price now → in the sale, the percent buyers read, what stays out and why. A price that is not lower than the lowest one of the 30 days before is no sale (EU rule) and stays out. Prices under all costs and 15 % go only with alsoUnderFloor: true, when the person said so. '
    + 'A person approves it in Nexus each time; only end and put-back, which take a discount away, may follow the rule of the business. Other tools: a discount CODE is set-shop-discount; a new normal price is set-listing-price or set-price; set-promotion is for a whole channel or product type on Amazon only. '
    + 'Read price-sales first: it has the ids.',
  handler: (args, ctx) => saying(async () => {
    const { preview } = await planOf(args as SetArgs, ctx)
    return { ok: true, preview: { ...preview, order: Object.keys(preview.changes ?? {}) } }
  }),
  execute: (args, ctx) => saying(async () => {
    const planned = await planOf(args as SetArgs, ctx)
    const stale = staleRefusal(ctx.approvedPreview, planned.preview, PRICE_SALE_MATERIAL, 'this sale, or a price in it,')
    if (stale) return { ok: false, error: stale }
    const { data, error, change } = await planned.run(ctx.userId ?? 'claude')
    return { ok: !error, data, ...(error ? { error } : {}), ...(change ? { change } : {}) }
  }, 'Nothing changed.'),
}

export const PRICE_SALE_TOOLS: AgentTool[] = [priceSales, setPriceSale]
