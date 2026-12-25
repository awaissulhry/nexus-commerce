/**
 * One way to change prices from Pricing: check, save, Undo. The screen, "Edit…", a suggestion ("Use this price") and the
 * Undo all come here, and every price leaves through the ONE price door (`pim/channel-price-write.service.ts`), which
 * waits 30 seconds, sends once and writes the history.
 *
 * What is checked before the door, because only Pricing knows it: the floor worked out from the costs, a running sale, a
 * number that looks like a lost comma, and what the person saw. The floor a person gave (typed, or as the smallest margin
 * of the product) is a wall. The one Nexus works out by itself (all costs and 15 %) only asks: old goods must go out too. The door checks its own again (0, the typed floor and
 * ceiling, the money of the market, a paused listing).
 *
 * "Set price" for many listings (Listings, `listings/listing-bulk-price.service.ts`) comes here too, in parts that share one
 * `changeId`, so it has the same walls, the same record and the same Undo.
 */
import { money } from '../money-words.js'
import { randomUUID } from 'node:crypto'
import { FLOOR_MARGIN, keepOf, lowestPriceFor } from '@nexus/shared/price-keep'
import prisma from '../../../db.js'
import { auditLogService } from '../../audit-log.service.js'
import { logger } from '../../../utils/logger.js'
import type { PriceChangeSourceLiteral } from '../../price-history.service.js'
import { writeChannelPrices, type PriceWriteOutcome, type PriceWriteTarget } from '../../pim/channel-price-write.service.js'
import { forgetPrices, losesMoney, readPriceTable, type PriceCell, type PriceColumn, type PriceSize, type PriceTable } from './prices-read.js'
import { dayWords } from '../days-words.js'

export interface PriceAsk {
  listingId: string
  /** null = back to the master price. */
  priceCents: number | null
  /** The price without a sale that the person saw. Another one now = somebody was faster, and nothing is written. */
  seenCents?: number | null
  /** The money the number is in, when one number goes to many markets. */
  currency?: string
  /** "Set price" of Listings: a listing that follows the master stops following, also when the master makes the very same price. */
  own?: true
}
export type No = 'GONE' | 'ZERO' | 'CURRENCY' | 'FLOOR' | 'CEILING' | 'SALE' | 'CHANGED' | 'NO_MASTER' | 'DOOR'
export interface PriceCheck {
  listingId: string
  sku: string
  size: string | null
  where: string
  currency: string
  nowCents: number | null
  nextCents: number | null
  keepNow: number | null
  keepNext: number | null
  marginNow: number | null
  marginNext: number | null
  floorCents: number | null
  ceilingCents: number | null
  ok: boolean
  /** The same price as now: nothing to do. */
  same?: true
  no?: No
  words?: string
  /** The refusal without what the price leaves: for a person without the right to see money, and for a log that many read. */
  plain?: string
  /** A price that would do. */
  useCents?: number
  /** Allowed, but only after a yes: under the worked-out floor, or at a loss. The question in one sentence. */
  ask?: string
  /** `ask` is about a floor or a ceiling that could not be looked at: there is no rate for the money of the market. */
  noRate?: true
}

export { money } from '../money-words.js'

/** What the price column holds: 99,999,999.99. */
const HIGHEST = 9_999_999_999
interface Place { size: PriceSize; cell: PriceCell; column: PriceColumn; name: string }
function placesOf(table: PriceTable): Map<string, Place> {
  const column = new Map(table.columns.map((c) => [c.key, c]))
  return new Map(table.rows.flatMap((row) => row.sizes.flatMap((size) => Object.entries(size.cells).map(([key, cell]) => [cell.listingId, { size, cell, column: column.get(key.split('#')[0])!, name: row.name }] as const))))
}
const placeName = (c: PriceColumn) => [c.channelName, c.market === 'GLOBAL' ? '' : c.name, c.account ? `(${c.account})` : ''].filter(Boolean).join(' ')

const shopSaleRuns = ({ cell, column }: Place) => !!cell.sale?.saleId && column.channel === 'SHOPIFY'
/** Shopify holds the sale price itself while a sale runs; everywhere the normal price stays above the sale. Null = no sale stands in the way. */
function saleInTheWay(place: Place, nextCents: number): string | null {
  const { cell, column } = place
  if (shopSaleRuns(place)) return `A sale runs here${cell.sale!.until ? ` until ${dayWords(cell.sale!.until)}` : ''}. End the sale first.`
  const sale = cell.sale ?? cell.next
  return sale && sale.priceCents >= nextCents ? `A sale at ${money(sale.priceCents, column.currency)} ${cell.sale ? 'runs' : 'is planned'} here. The normal price must stay above it.` : null
}

function check(ask: PriceAsk, place: Place | undefined, table: PriceTable): PriceCheck {
  if (!place) return { listingId: ask.listingId, sku: '', size: null, where: '', currency: '', nowCents: null, nextCents: null, keepNow: null, keepNext: null, marginNow: null, marginNext: null, floorCents: null, ceilingCents: null, ok: false, no: 'GONE', words: 'This price is not there any more. Read the page again.' }
  const { cell, size, column } = place
  const parts = cell.parts === null ? null : table.parts[cell.parts]
  const { currency } = column
  const say = (value: number) => money(value, currency)
  const toMaster = ask.priceCents === null
  const nextCents = toMaster ? cell.masterCents ?? null : ask.priceCents
  const before = parts && cell.normalCents !== null ? keepOf(cell.normalCents, parts) : null
  const after = parts && nextCents !== null ? keepOf(nextCents, parts) : null
  const line: PriceCheck = {
    listingId: ask.listingId, sku: size.sku, size: size.size, where: placeName(column), currency, nowCents: cell.normalCents, nextCents,
    keepNow: before?.keepCents ?? null, keepNext: after?.keepCents ?? null, marginNow: before?.margin ?? null, marginNext: after?.margin ?? null,
    floorCents: cell.floorCents, ceilingCents: cell.ceilingCents, ok: true,
  }
  const no = (why: No, words: string, useCents?: number, plain?: string): PriceCheck => ({ ...line, ok: false, no: why, words, ...(useCents !== undefined ? { useCents } : {}), ...(plain ? { plain } : {}) })
  if (ask.seenCents !== undefined && ask.seenCents !== cell.normalCents) return no('CHANGED', `Somebody changed it to ${cell.normalCents === null ? 'no price' : say(cell.normalCents)} a moment ago.`)
  if (ask.currency && ask.currency.toUpperCase() !== currency) return no('CURRENCY', `${placeName(column)} sells in ${currency}, not in ${ask.currency.toUpperCase()}.`)
  if (toMaster) {
    if (cell.follows) return { ...line, nextCents: cell.normalCents, same: true }
    if (currency !== table.master) return no('CURRENCY', `${placeName(column)} sells in ${currency} and the master price is in ${table.master}. It needs a price of its own.`)
    if (nextCents === null) return no('NO_MASTER', 'This product has no master price.')
  } else if (!Number.isInteger(nextCents) || nextCents! <= 0) return no('ZERO', 'A price must be above 0.')
  else if (nextCents! > HIGHEST) return no('CEILING', `The highest price Nexus can hold is ${say(HIGHEST)}.`, undefined)
  if (nextCents === cell.normalCents && !toMaster && !shopSaleRuns(place) && !(ask.own && cell.follows)) return { ...line, same: true }
  const inTheWay = saleInTheWay(place, nextCents!)
  if (inTheWay) return no('SALE', inTheWay)
  if (cell.floorCents !== null && nextCents! < cell.floorCents) {
    const left = !after ? '' : after.keepCents < 0 ? `You lose ${say(-after.keepCents)} for each piece. ` : `${say(nextCents!)} leaves ${after.margin} % (${say(after.keepCents)}). `
    if (cell.floorHow === 'TYPED') return no('FLOOR', `${left}It is under the floor of this product, ${say(cell.floorCents)}.`, cell.floorCents, `${say(nextCents!)} is under the floor of this product, ${say(cell.floorCents)}.`)
    if (cell.floorHow === 'MARGIN') return no('FLOOR', `${left}This product must leave ${size.minMargin} %: the lowest price here is ${say(cell.floorCents)}.`, cell.floorCents, 'It is under the lowest price of this product.')
    line.useCents = cell.floorCents
    line.ask = lowWords(after!, currency)
  } else if (losesMoney(after)) {
    // A floor was typed that is lower than the costs. It is a wall, and no yes to a loss.
    line.useCents = lowestPriceFor(parts!, 0) ?? undefined
    line.ask = lowWords(after!, currency)
  } else if (cell.noRate) {
    line.ask = noRateWords(size, nextCents!, currency, table.master)
    line.noRate = true
  }
  if (cell.ceilingCents !== null && nextCents! > cell.ceilingCents) return no('CEILING', `It is over the ceiling of this product, ${say(cell.ceilingCents)}.`, cell.ceilingCents)
  return line
}

/** "You keep €2.10 (4 %). Under 15 %. Send it?" */
export function lowWords(keep: { keepCents: number; margin: number }, currency: string): string {
  return keep.keepCents < 0 ? `You lose ${money(-keep.keepCents, currency)} for each piece. Send it?` : `You keep ${money(keep.keepCents, currency)} (${keep.margin} %). Under ${FLOOR_MARGIN} %. Send it?`
}

/** "Nexus knows no rate for GBP today, so it cannot look at the floor of this product, €50.00. Send £20.00?" */
export function noRateWords(size: Pick<PriceSize, 'floorCents' | 'ceilingCents'>, cents: number, currency: string, master: string): string {
  const [what, value] = size.floorCents !== null ? ['floor', size.floorCents] : ['ceiling', size.ceilingCents!]
  return `Nexus knows no rate for ${currency} today, so it cannot look at the ${what} of this product, ${money(value, master)}. Send ${money(cents, currency)}?`
}

/** What these prices would do. Nothing is saved. */
export async function checkPrices(asks: readonly PriceAsk[], now = new Date()): Promise<PriceCheck[]> {
  const table = await readPriceTable(now, { only: asks.map((a) => a.listingId) })
  const places = placesOf(table)
  return asks.map((a) => check(a, places.get(a.listingId), table))
}

/** More prices than this at once are asked again. */
export const MANY = 50
/** LOW: under the worked-out floor. The page sends the kind back in `yes` when the person says yes. */
export const QUESTIONS = ['MANY', 'COMMA', 'LOW'] as const
export type Yes = (typeof QUESTIONS)[number]
export interface Question { kind: Yes; words: string }
export interface PriceAnswer {
  /** Set: nothing was saved; the person must say yes first (`yes: ["LOW"]`). */
  question?: Question
  /** Many prices: these stand under the worked-out floor and were left out ("also these 3" sends them with a yes). */
  low: PriceCheck[]
  saved: number
  same: number
  /** The lines that were not saved, with the reason and a price that would do. */
  refused: PriceCheck[]
  /** For Undo. */
  changeId: string | null
  /** When the prices leave: until then Undo stops them before a buyer sees anything. */
  leavesAt: string | null
  /** Saved in Nexus and not sent: a paused listing or a draft. */
  held: Array<{ listingId: string; words: string }>
}
const nothing = (over: Partial<PriceAnswer>): PriceAnswer => ({ saved: 0, same: 0, refused: [], low: [], changeId: null, leavesAt: null, held: [], ...over })

interface Before { listingId: string; sku: string; where: string; currency: string; follow: boolean; priceCents: number | null }
/** One price of a change: what the listing had, and what it got (null = back to the master). */
export type ChangeLine = Before & { nextCents: number | null }
interface ChangeRecord { lines: ChangeLine[] }
export const CHANGE = 'PriceChange'
/** The record of a change: what Undo and Settings › Change history read. A run of the Matrix writes it too. */
export const keepChange = (changeId: string, lines: readonly ChangeLine[], by: string | null, meta: { what: string } & Record<string, unknown>) =>
  auditLogService.write({ userId: by, entityType: CHANGE, entityId: changeId, action: 'set-prices', before: { lines }, after: { count: lines.length }, metadata: meta })
/** These lines of a change were put back. */
export const keepUndo = (changeId: string, listingIds: readonly string[], by: string | null) =>
  auditLogService.write({ userId: by, entityType: CHANGE, entityId: changeId, action: 'undo-prices', before: null, after: { count: listingIds.length, listingIds } })

export interface SaveOptions {
  by: string | null; yes?: readonly Yes[]; what?: string; source?: PriceChangeSourceLiteral; now?: Date; ruleId?: string
  /** A change that is saved in parts (a job over many listings): every part names the same change, and one Undo takes all of them back. */
  changeId?: string
}
export const savePrices = async (asks: readonly PriceAsk[], opts: SaveOptions): Promise<PriceAnswer> => (await changePrices(asks, opts)).answer
/** The same, with the listings whose price it changed. */
export async function changePrices(asks: readonly PriceAsk[], opts: SaveOptions): Promise<{ answer: PriceAnswer; changed: string[] }> {
  const none = (over: Partial<PriceAnswer>) => ({ answer: nothing(over), changed: [] })
  const now = opts.now ?? new Date()
  // The last word on one price counts.
  const wanted = [...new Map(asks.map((a) => [a.listingId, a])).values()]
  const table = await readPriceTable(now, { only: wanted.map((a) => a.listingId) })
  const places = placesOf(table)
  const lines = wanted.map((ask) => ({ ask, line: check(ask, places.get(ask.listingId), table) }))
  const refused = lines.filter(({ line }) => !line.ok).map(({ line }) => line)
  const same = lines.filter(({ line }) => line.same).length
  const said = new Set(opts.yes ?? [])
  const all = lines.filter(({ line }) => line.ok && !line.same)
  const under = said.has('LOW') ? [] : all.filter(({ line }) => line.ask)
  const low = under.map(({ line }) => line)
  const go = under.length ? all.filter(({ line }) => !line.ask) : all
  // One price, or nothing but such prices: the question itself. Among others they are left out and named.
  if (low.length && !go.length) return none({ same, refused, low, question: { kind: 'LOW', words: low.length === 1 || low.every((l) => l.ask === low[0].ask) ? low[0].ask! : low.every((l) => l.noRate) ? `Nexus knows no rate for ${low[0].currency} today, so it cannot look at the floor of ${low.length} prices. Send them?` : `${low.length} prices leave less than ${FLOOR_MARGIN} %. Send them?` } })
  if (!go.length) return none({ same, refused })
  if (!said.has('COMMA')) {
    // 4990 for 49.90: a number three times as high, or a third, is asked about once.
    const odd = go.find(({ line }) => line.nowCents && line.nextCents && (line.nextCents >= line.nowCents * 3 || line.nextCents * 3 <= line.nowCents))
    if (odd) return none({ same, refused, low, question: { kind: 'COMMA', words: `${money(odd.line.nowCents!, odd.line.currency)} → ${money(odd.line.nextCents!, odd.line.currency)} for ${odd.line.sku}. Is the comma in the right place?` } })
  }
  if (go.length > MANY && !said.has('MANY')) return none({ same, refused, low, question: { kind: 'MANY', words: `This changes ${go.length} prices.` } })
  const targets = go.map(({ ask, line }): PriceWriteTarget => {
    const { cell } = places.get(ask.listingId)!
    const own = cell.follows || cell.normalCents === null ? null : cell.normalCents / 100
    return { listingId: ask.listingId, price: ask.priceCents === null ? null : line.nextCents! / 100, expectedVersion: cell.v, expectedPrice: own }
  })
  const results = await writeInParts(targets, { actor: opts.by ?? 'pricing', source: opts.source ?? 'MANUAL_OVERRIDE', reason: opts.what ?? 'Pricing' })
  const { applied, held } = settle(results, go.map(({ line }) => line), refused)
  forgetPrices()
  if (!applied.size) return none({ same, refused, low })
  const record = go.filter(({ line }) => applied.has(line.listingId)).map(({ ask, line }): ChangeLine => {
    const { cell } = places.get(ask.listingId)!
    return { listingId: line.listingId, sku: line.sku, where: line.where, currency: line.currency, follow: cell.follows, priceCents: cell.normalCents, nextCents: ask.priceCents === null ? null : line.nextCents }
  })
  const changeId = opts.changeId ?? randomUUID()
  await keepChange(changeId, record, opts.by, {
    what: opts.what ?? 'Pricing', ...(opts.ruleId ? { ruleId: opts.ruleId } : {}),
    ...(said.size ? { saidYesTo: [...said], under: go.filter(({ line }) => line.ask && applied.has(line.listingId)).map(({ line }) => ({ sku: line.sku, where: line.where, words: line.ask })) } : {}),
  })
  return { answer: { saved: applied.size, same, refused, low, changeId, leavesAt: new Date(now.getTime() + 30_000).toISOString(), held }, changed: record.map((l) => l.listingId) }
}

const PART = 100
/**
 * The door writes each price by itself. When one breaks (the database says no), the ones before it are saved and on their way, so
 * they are written down for Undo like every change, and the broken one is named. A part that breaks is asked again price by price: one that
 * was saved already is the same price now, and the door writes nothing twice. When the first price of all breaks, nothing was saved.
 */
async function writeInParts(targets: readonly PriceWriteTarget[], by: Omit<Parameters<typeof writeChannelPrices>[0], 'targets'>): Promise<PriceWriteOutcome[]> {
  const out: PriceWriteOutcome[] = []
  const broken = (t: PriceWriteTarget, error: unknown): PriceWriteOutcome => {
    logger.error('pricing: one price could not be written', { listingId: t.listingId, error: error instanceof Error ? error.message : String(error) })
    return { listingId: t.listingId, productId: null, channel: null, marketplace: null, outcome: 'refused', reason: 'This price could not be saved. Try it again on its own.', version: 0, guarded: true, queueId: null }
  }
  for (let from = 0; from < targets.length; from += PART) {
    const part = targets.slice(from, from + PART)
    try { out.push(...(await writeChannelPrices({ ...by, targets: part })).results) } catch (error) {
      if (targets.length === 1) throw error
      for (const t of part) {
        try {
          const [r] = (await writeChannelPrices({ ...by, targets: [t] })).results
          // Saved a moment ago, before the part broke: the version moved and the price is the wanted one.
          out.push(r.outcome === 'conflict' && (await holdsNow(t)) ? { ...r, outcome: 'applied', reason: undefined } : r)
        } catch (one) { out.push(broken(t, one)) }
      }
    }
  }
  return out
}
async function holdsNow(t: PriceWriteTarget): Promise<boolean> {
  const l = await prisma.channelListing.findUnique({ where: { id: t.listingId }, select: { price: true, priceOverride: true, followMasterPrice: true } })
  if (!l) return false
  return t.price === null ? l.followMasterPrice : !l.followMasterPrice && Number(l.priceOverride ?? l.price) === t.price
}

/** The door's answers beside our lines: what it refused joins the refused ones, in its words. */
function settle(results: readonly PriceWriteOutcome[], lines: readonly PriceCheck[], refused: PriceCheck[]) {
  const applied = new Set<string>()
  const held: PriceAnswer['held'] = []
  const lineOf = new Map(lines.map((l) => [l.listingId, l]))
  for (const r of results) {
    if (r.outcome === 'applied') { applied.add(r.listingId); if (!r.queueId && r.notSent) held.push({ listingId: r.listingId, words: r.notSent }) }
    else if (r.outcome !== 'noop') refused.push({ ...lineOf.get(r.listingId)!, ok: false, no: r.outcome === 'conflict' ? 'CHANGED' : 'DOOR', words: r.reason ?? 'The price was not changed.' })
  }
  return { applied, held }
}

export interface UndoAnswer { back: number; left: Array<{ listingId: string; sku: string; where: string; words: string }>; already?: true; leavesAt: string | null }
export interface UndoPlan extends PriceChangeRecord {
  goes: Array<ChangeLine & { cell: PriceCell; /** The price first and the follow after it: the master does not make this price. */ kept: boolean }>
  left: UndoAnswer['left']
}

export interface PriceChangeRecord { what: string; lines: ChangeLine[]; undone: Set<string>; /** The last time that somebody took lines of it back. */ back: { by: string | null; at: Date } | null }
/** The lines of a change (a job writes it in parts), and what was taken back already: one line can go back alone. */
export async function readChanges(changeIds: readonly string[]): Promise<Map<string, PriceChangeRecord>> {
  if (!changeIds.length) return new Map()
  const rows = await prisma.auditLog.findMany({ where: { entityType: CHANGE, entityId: { in: [...new Set(changeIds)] } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { entityId: true, action: true, before: true, after: true, metadata: true, userId: true, createdAt: true } })
  const changes = new Map<string, PriceChangeRecord>()
  for (const r of rows) if (r.action === 'set-prices') {
    const lines = ((r.before ?? {}) as unknown as ChangeRecord).lines ?? []
    const known = changes.get(r.entityId)
    if (known) known.lines.push(...lines)
    else changes.set(r.entityId, { what: (r.metadata as { what?: string } | null)?.what ?? 'Pricing', lines: [...lines], undone: new Set(), back: null })
  }
  for (const r of rows) if (r.action === 'undo-prices') {
    const change = changes.get(r.entityId)
    for (const id of (r.after as { listingIds?: string[] } | null)?.listingIds ?? []) change?.undone.add(id)
    if (change) change.back = { by: r.userId, at: r.createdAt }
  }
  return changes
}
/** The change that gave a listing this price at this moment (the price log names the moment, not the change). */
export async function changeBehind(listingId: string, nextCents: number, at: Date): Promise<{ changeId: string; follow: boolean } | null> {
  const [row] = await prisma.$queryRaw<Array<{ changeId: string; lines: ChangeLine[] }>>`
    SELECT a."entityId" AS "changeId", a.before->'lines' AS lines FROM "AuditLog" a
     WHERE a."entityType" = ${CHANGE} AND a.action = 'set-prices' AND a."createdAt" BETWEEN ${new Date(at.getTime() - 1000)} AND ${new Date(at.getTime() + 300_000)}
       AND a.before->'lines' @> ${JSON.stringify([{ listingId, nextCents }])}::jsonb
     ORDER BY a."createdAt" LIMIT 1`
  return row ? { changeId: row.changeId, follow: row.lines.find((l) => l.listingId === listingId)!.follow } : null
}

/** What an Undo would do now, and what stays with the reason. Nothing is written. */
export async function planUndo(changeId: string, now = new Date(), only?: readonly string[]): Promise<UndoPlan | null> {
  const change = (await readChanges([changeId])).get(changeId)
  if (!change) return null
  const wanted = only?.length ? new Set(only) : null
  const lines = change.lines.filter((l) => !change.undone.has(l.listingId) && (!wanted || wanted.has(l.listingId)))
  const plan: UndoPlan = { ...change, goes: [], left: [] }
  if (!lines.length) return plan
  const [table, rules] = await Promise.all([
    readPriceTable(now, { only: lines.map((l) => l.listingId) }),
    prisma.channelListing.findMany({ where: { id: { in: lines.filter((l) => l.follow).map((l) => l.listingId) }, pricingRule: 'MATCH_AMAZON' }, select: { id: true } }),
  ])
  const places = placesOf(table)
  const byAmazon = new Set(rules.map((r) => r.id))
  for (const l of lines) {
    const place = places.get(l.listingId)
    const skip = (words: string) => { plan.left.push({ listingId: l.listingId, sku: l.sku, where: l.where, words }) }
    if (!place) { skip('This price is not there any more.'); continue }
    const { cell, size } = place
    const still = l.nextCents === null ? cell.follows : !cell.follows && cell.normalCents === l.nextCents
    if (!still) { skip(`It is ${cell.normalCents === null ? 'without a price' : money(cell.normalCents, l.currency)} now: somebody changed it after you.`); continue }
    // An own price of nothing cannot be sent, and the master price would be a new one.
    if (!l.follow && l.priceCents === null) { skip('It had no price before this change.'); continue }
    // A listing that followed the master goes back to it. Where the master makes no price (other money, "Match Amazon", a
    // product without a master price) it held one while it followed: that price first, then the follow.
    const kept = l.follow && l.priceCents !== null && (l.currency !== table.master || byAmazon.has(l.listingId) || size.masterCents === null)
    const next = l.follow && !kept ? cell.masterCents ?? null : l.priceCents
    const sale = next === null ? null : saleInTheWay(place, next)
    if (sale) { skip(sale); continue }
    plan.goes.push({ ...l, cell, kept })
  }
  return plan
}

/**
 * Put the prices of one change back. A price that somebody changed after it stays, and is named. Within the 30 seconds
 * the channel never saw the new price; after them it gets the old one again.
 */
export async function undoPrices(changeId: string, by: string | null, now = new Date(), only?: readonly string[]): Promise<UndoAnswer | null> {
  const plan = await planUndo(changeId, now, only)
  if (!plan) return null
  const { goes: back, left } = plan
  if (!back.length && !left.length) return { back: 0, left: [], already: true, leavesAt: null }
  const skip = (l: ChangeLine, words: string) => { left.push({ listingId: l.listingId, sku: l.sku, where: l.where, words }) }
  const write = (targets: PriceWriteTarget[]) => writeChannelPrices({ targets, actor: by ?? 'pricing', source: 'MANUAL_OVERRIDE', reason: 'Undo' })
  // The version we looked at: somebody who is faster than the write wins, and is named.
  const { results } = await write(back.map((l): PriceWriteTarget => ({
    listingId: l.listingId, price: l.follow && !l.kept ? null : l.priceCents! / 100,
    expectedVersion: l.cell.v, expectedPrice: l.cell.follows || l.cell.normalCents === null ? null : l.cell.normalCents / 100,
  })))
  const failed = new Set<string>()
  for (const r of results) if (r.outcome === 'refused' || r.outcome === 'conflict') { failed.add(r.listingId); skip(back.find((l) => l.listingId === r.listingId)!, r.reason ?? 'It was not put back.') }
  const kept = back.filter((l) => l.kept && !failed.has(l.listingId))
  if (kept.length) await write(kept.map((l) => ({ listingId: l.listingId, follow: true, unguardedReason: 'price-undo' })))
  forgetPrices()
  const done = back.map((l) => l.listingId).filter((id) => !failed.has(id))
  const count = done.length
  if (count) {
    await keepUndo(changeId, done, by)
    // A suggestion that was used and taken back: its rule does not ask the same again for a while.
    await prisma.repricingDecision.updateMany({ where: { changeId, state: 'USED', channelListingId: { in: done } }, data: { applied: false } })
  }
  return { back: count, left, leavesAt: count ? new Date(now.getTime() + 30_000).toISOString() : null }
}

/** Send the price a listing holds once more: after a refusal, or when the channel shows another one. */
export async function sendAgain(listingIds: readonly string[], by: string | null): Promise<{ sent: number; refused: Array<{ listingId: string; words: string }> }> {
  const written = await writeChannelPrices({ targets: [...new Set(listingIds)].map((listingId) => ({ listingId, resend: true, unguardedReason: 'pricing-push' })), actor: by ?? 'pricing', source: 'MANUAL_OVERRIDE', reason: 'Sent again' })
  forgetPrices()
  return { sent: written.applied, refused: written.results.filter((r) => r.outcome !== 'applied').map((r) => ({ listingId: r.listingId, words: r.reason ?? 'It was not sent.' })) }
}
