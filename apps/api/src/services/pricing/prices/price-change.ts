/**
 * One way to change prices from Pricing: check, save, Undo. The screen, "Edit…", a suggestion ("Use this price") and the
 * Undo all come here, and every price leaves through the ONE price door (`pim/channel-price-write.service.ts`), which
 * waits 30 seconds, sends once and writes the history.
 *
 * What is checked before the door, because only Pricing knows it: the floor worked out from the costs, a running sale, a
 * number that looks like a lost comma, and what the person saw. The floor a person gave (typed, or as the smallest margin
 * of the product) is a wall. The one Nexus works out by itself (all costs and 15 %) only asks: old goods must go out too. The door checks its own again (0, the typed floor and
 * ceiling, the money of the market, a paused listing).
 */
import { randomUUID } from 'node:crypto'
import { FLOOR_MARGIN, keepOf } from '@nexus/shared/price-keep'
import prisma from '../../../db.js'
import { auditLogService } from '../../audit-log.service.js'
import type { PriceChangeSourceLiteral } from '../../price-history.service.js'
import { writeChannelPrices, type PriceWriteOutcome, type PriceWriteTarget, type PriceWriteUnguardedReason } from '../../pim/channel-price-write.service.js'
import { forgetPrices, readPriceTable, type PriceCell, type PriceColumn, type PriceSize, type PriceTable } from './prices-read.js'
import { dayWords } from '../days-words.js'

export interface PriceAsk {
  listingId: string
  /** null = back to the master price. */
  priceCents: number | null
  /** The price without a sale that the person saw. Another one now = somebody was faster, and nothing is written. */
  seenCents?: number | null
  /** The money the number is in, when one number goes to many markets. */
  currency?: string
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
  /** A price that would do. */
  useCents?: number
  /** Allowed, but only after a yes: under the worked-out floor. The question in one sentence. */
  ask?: string
}

const SIGN: Record<string, string> = { EUR: '€', GBP: '£', USD: '$' }
export const money = (value: number, currency: string) => (SIGN[currency] ? `${SIGN[currency]}${(value / 100).toFixed(2)}` : `${(value / 100).toFixed(2)} ${currency}`)

interface Place { size: PriceSize; cell: PriceCell; column: PriceColumn; name: string }
function placesOf(table: PriceTable): Map<string, Place> {
  const column = new Map(table.columns.map((c) => [c.key, c]))
  return new Map(table.rows.flatMap((row) => row.sizes.flatMap((size) => Object.entries(size.cells).map(([key, cell]) => [cell.listingId, { size, cell, column: column.get(key.split('#')[0])!, name: row.name }] as const))))
}
const placeName = (c: PriceColumn) => [c.channelName, c.market === 'GLOBAL' ? '' : c.name, c.account ? `(${c.account})` : ''].filter(Boolean).join(' ')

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
  const no = (why: No, words: string, useCents?: number): PriceCheck => ({ ...line, ok: false, no: why, words, ...(useCents !== undefined ? { useCents } : {}) })
  if (ask.seenCents !== undefined && ask.seenCents !== cell.normalCents) return no('CHANGED', `Somebody changed it to ${cell.normalCents === null ? 'no price' : say(cell.normalCents)} a moment ago.`)
  if (ask.currency && ask.currency.toUpperCase() !== currency) return no('CURRENCY', `${placeName(column)} sells in ${currency}, not in ${ask.currency.toUpperCase()}.`)
  if (toMaster) {
    if (cell.follows) return { ...line, nextCents: cell.normalCents, same: true }
    if (currency !== table.master) return no('CURRENCY', `${placeName(column)} sells in ${currency} and the master price is in ${table.master}. It needs a price of its own.`)
    if (nextCents === null) return no('NO_MASTER', 'This product has no master price.')
  } else if (!Number.isInteger(nextCents) || nextCents! <= 0) return no('ZERO', 'A price must be above 0.')
  if (cell.sale && cell.sale.saleId && column.channel === 'SHOPIFY') return no('SALE', `A sale runs here${cell.sale.until ? ` until ${dayWords(cell.sale.until)}` : ''}. End the sale first.`)
  if (nextCents === cell.normalCents && !toMaster) return { ...line, same: true }
  const sale = cell.sale ?? cell.next
  if (sale && sale.priceCents >= nextCents!) return no('SALE', `A sale at ${say(sale.priceCents)} ${cell.sale ? 'runs' : 'is planned'} here. The normal price must stay above it.`)
  if (cell.floorCents !== null && nextCents! < cell.floorCents) {
    const left = !after ? '' : after.keepCents < 0 ? `You lose ${say(-after.keepCents)} for each piece. ` : `${say(nextCents!)} leaves ${after.margin} % (${say(after.keepCents)}). `
    if (cell.floorHow === 'TYPED') return no('FLOOR', `${left}It is under the floor of this product, ${say(cell.floorCents)}.`, cell.floorCents)
    if (cell.floorHow === 'MARGIN') return no('FLOOR', `${left}This product must leave ${size.minMargin} %: the lowest price here is ${say(cell.floorCents)}.`, cell.floorCents)
    line.useCents = cell.floorCents
    line.ask = lowWords(after!, currency)
  }
  if (cell.ceilingCents !== null && nextCents! > cell.ceilingCents) return no('CEILING', `It is over the ceiling of this product, ${say(cell.ceilingCents)}.`, cell.ceilingCents)
  return line
}

/** "You keep €2.10 (4 %). Under 15 %. Send it?" */
export function lowWords(keep: { keepCents: number; margin: number }, currency: string): string {
  return keep.keepCents < 0 ? `You lose ${money(-keep.keepCents, currency)} for each piece. Send it?` : `You keep ${money(keep.keepCents, currency)} (${keep.margin} %). Under ${FLOOR_MARGIN} %. Send it?`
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
interface ChangeRecord { lines: Array<Before & { nextCents: number | null }>; what: string }
export const CHANGE = 'PriceChange'

export interface SaveOptions { by: string | null; yes?: readonly Yes[]; what?: string; source?: PriceChangeSourceLiteral; now?: Date; ruleId?: string }
export async function savePrices(asks: readonly PriceAsk[], opts: SaveOptions): Promise<PriceAnswer> {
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
  if (low.length && !go.length) return nothing({ same, refused, low, question: { kind: 'LOW', words: low.length === 1 ? low[0].ask! : `${low.length} prices leave less than ${FLOOR_MARGIN} %. Send them?` } })
  if (!go.length) return nothing({ same, refused })
  if (!said.has('COMMA')) {
    // 4990 for 49.90: a number three times as high, or a third, is asked about once.
    const odd = go.find(({ line }) => line.nowCents && line.nextCents && (line.nextCents >= line.nowCents * 3 || line.nextCents * 3 <= line.nowCents))
    if (odd) return nothing({ same, refused, low, question: { kind: 'COMMA', words: `${money(odd.line.nowCents!, odd.line.currency)} → ${money(odd.line.nextCents!, odd.line.currency)} for ${odd.line.sku}. Is the comma in the right place?` } })
  }
  if (go.length > MANY && !said.has('MANY')) return nothing({ same, refused, low, question: { kind: 'MANY', words: `This changes ${go.length} prices.` } })
  const written = await writeChannelPrices({
    targets: go.map(({ ask, line }): PriceWriteTarget => {
      const { cell } = places.get(ask.listingId)!
      const own = cell.follows || cell.normalCents === null ? null : cell.normalCents / 100
      return { listingId: ask.listingId, price: ask.priceCents === null ? null : line.nextCents! / 100, expectedVersion: cell.v, expectedPrice: own }
    }),
    actor: opts.by ?? 'pricing', source: opts.source ?? 'MANUAL_OVERRIDE', reason: opts.what ?? 'Pricing',
  })
  const { applied, held } = settle(written.results, go.map(({ line }) => line), refused)
  forgetPrices()
  if (!applied.size) return nothing({ same, refused, low })
  const record: ChangeRecord = {
    what: opts.what ?? 'Pricing',
    lines: go.filter(({ line }) => applied.has(line.listingId)).map(({ ask, line }) => {
      const { cell } = places.get(ask.listingId)!
      return { listingId: line.listingId, sku: line.sku, where: line.where, currency: line.currency, follow: cell.follows, priceCents: cell.normalCents, nextCents: ask.priceCents === null ? null : line.nextCents }
    }),
  }
  const changeId = randomUUID()
  await auditLogService.write({ userId: opts.by, entityType: CHANGE, entityId: changeId, action: 'set-prices', before: { lines: record.lines }, after: { count: record.lines.length }, metadata: { what: record.what, ...(said.size ? { saidYesTo: [...said], under: go.filter(({ line }) => line.ask && applied.has(line.listingId)).map(({ line }) => ({ sku: line.sku, where: line.where, words: line.ask })) } : {}), ...(opts.ruleId ? { ruleId: opts.ruleId } : {}) } } as never)
  return { saved: applied.size, same, refused, low, changeId, leavesAt: new Date(now.getTime() + 30_000).toISOString(), held }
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
/**
 * Put the prices of one change back. A price that somebody changed after it stays, and is named. Within the 30 seconds
 * the channel never saw the new price; after them it gets the old one again.
 */
export async function undoPrices(changeId: string, by: string | null, now = new Date(), only?: readonly string[]): Promise<UndoAnswer | null> {
  const rows = await prisma.auditLog.findMany({ where: { entityType: CHANGE, entityId: changeId }, select: { action: true, before: true, after: true } })
  const made = rows.find((r) => r.action === 'set-prices')
  if (!made) return null
  // One line of a change can be taken back alone ("Undo" beside one suggestion of "Use all"): the log names which.
  const undone = new Set(rows.filter((r) => r.action === 'undo-prices').flatMap((r) => (r.after as { listingIds?: string[] } | null)?.listingIds ?? []))
  const wanted = only?.length ? new Set(only) : null
  const lines = ((made.before ?? {}) as unknown as ChangeRecord).lines.filter((l) => !undone.has(l.listingId) && (!wanted || wanted.has(l.listingId)))
  if (!lines.length) return { back: 0, left: [], already: true, leavesAt: null }
  const table = await readPriceTable(now, { only: lines.map((l) => l.listingId) })
  const places = placesOf(table)
  const left: UndoAnswer['left'] = []
  const skip = (l: Before, words: string) => { left.push({ listingId: l.listingId, sku: l.sku, where: l.where, words }) }
  const back = lines.filter((l) => {
    const cell = places.get(l.listingId)?.cell
    if (!cell) { skip(l, 'This price is not there any more.'); return false }
    const still = l.nextCents === null ? cell.follows : !cell.follows && cell.normalCents === l.nextCents
    if (!still) skip(l, `It is ${cell.normalCents === null ? 'without a price' : money(cell.normalCents, l.currency)} now: somebody changed it after you.`)
    return still
  })
  const write = (targets: PriceWriteTarget[]) => writeChannelPrices({ targets, actor: by ?? 'pricing', source: 'MANUAL_OVERRIDE', reason: 'Undo' })
  const why: { unguardedReason: PriceWriteUnguardedReason } = { unguardedReason: 'price-undo' }
  // A listing that followed the master goes back to it. One with other money (€ → £) held a price while it followed: that
  // price first, then the follow.
  const kept = back.filter((l) => l.follow && l.currency !== table.master && l.priceCents !== null)
  const results = [
    ...(await write(back.map((l) => (l.follow && !kept.includes(l) ? { listingId: l.listingId, price: null, ...why } : { listingId: l.listingId, price: l.priceCents === null ? null : l.priceCents / 100, ...why })))).results,
  ]
  if (kept.length) await write(kept.map((l) => ({ listingId: l.listingId, follow: true, ...why })))
  for (const r of results) if (r.outcome === 'refused' || r.outcome === 'conflict') skip(back.find((l) => l.listingId === r.listingId)!, r.reason ?? 'It was not put back.')
  forgetPrices()
  const failed = new Set(results.filter((r) => r.outcome === 'refused' || r.outcome === 'conflict').map((r) => r.listingId))
  const done = back.map((l) => l.listingId).filter((id) => !failed.has(id))
  const count = done.length
  if (count) {
    await auditLogService.write({ userId: by, entityType: CHANGE, entityId: changeId, action: 'undo-prices', before: null, after: { count, listingIds: done } } as never)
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
