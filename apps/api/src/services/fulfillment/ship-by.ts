/**
 * Outbound T13 — the one place an order's ship-by date is decided, and where it came from (`Order.shipBySource`).
 * Pure: no database, no clock, no channel call. Every order importer (create AND update path) and the ship-by
 * backfill route call these.
 *
 *   Amazon   LatestShipDate                                                → CHANNEL
 *   eBay     earliest lineItems[].lineItemFulfillmentInstructions.shipByDate → CHANNEL
 *            else purchase + the handling days the import uses (1)        → HANDLING_TIME (the old behaviour)
 *   Etsy     earliest transactions[].expected_ship_date (epoch seconds)    → CHANNEL
 *   Shopify  purchase + 1 working day (Europe/Rome), end of that day      → BUSINESS_DAY_RULE (decision D5)
 *   nothing to go on                                                       → UNKNOWN (date null)
 *
 * mergeShipBy: a re-import keeps the channel's value fresh, but a CHANNEL date is never replaced by a rule or a
 * handling-time estimate, and a known date is never cleared by an UNKNOWN read.
 *
 * Only the rule of the own shop counts working days. eBay's estimate stays as it was: eBay has its own calendar, and a later guess could
 * send a parcel late there.
 * A working day is Monday to Friday and no national holiday of Italy: the one list is @nexus/shared/fba-working-day (the
 * parcel of a swap reads it too). The day of a town's patron is not in it. There is no cut-off hour: an order of 23:59 counts
 * for its own day. A day that a channel gives is never moved, also when it is a holiday.
 *
 * An open order with a stored day: the next message of the shop works it out again from the purchase date; the
 * backfill does it for all at once. The day can only move later by that, never earlier, so no order becomes late.
 */
import { isItalianWorkingDay } from '@nexus/shared/fba-working-day'

export const SHIP_BY_SOURCES = ['CHANNEL', 'HANDLING_TIME', 'BUSINESS_DAY_RULE', 'UNKNOWN'] as const
export type ShipBySource = (typeof SHIP_BY_SOURCES)[number]

export interface ShipBy {
  shipByDate: Date | null
  shipBySource: ShipBySource
}

const UNKNOWN: ShipBy = Object.freeze({ shipByDate: null, shipBySource: 'UNKNOWN' }) as ShipBy
const DAY_MS = 24 * 60 * 60 * 1000
export const SHIP_BY_TIME_ZONE = 'Europe/Rome'
/** The handling days the eBay import has always assumed (O.1) when eBay sends no ship-by. */
export const EBAY_DEFAULT_HANDLING_DAYS = 1

const validDate = (value: unknown): Date | null => {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value : null
  if (typeof value !== 'string' || !value) return null
  const d = new Date(value)
  return Number.isFinite(d.getTime()) ? d : null
}
const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
const earliest = (dates: Array<Date | null>): Date | null =>
  dates.reduce<Date | null>((min, d) => (d && (!min || d.getTime() < min.getTime()) ? d : min), null)

/** Amazon: LatestShipDate as the importer parsed it. Unchanged behaviour, now tagged. */
export function amazonShipBy(latestShipDate: Date | string | null | undefined): ShipBy {
  const date = validDate(latestShipDate)
  return date ? { shipByDate: date, shipBySource: 'CHANNEL' } : UNKNOWN
}

/** eBay's own ship-by from a Fulfillment API order: the earliest line's lineItemFulfillmentInstructions.shipByDate. */
export function ebayChannelShipByDate(rawOrder: unknown): Date | null {
  const lines = object(rawOrder)?.lineItems
  if (!Array.isArray(lines)) return null
  return earliest(lines.map((line) => validDate(object(object(line)?.lineItemFulfillmentInstructions)?.shipByDate)))
}

/** eBay: eBay's ship-by when it sends one, else purchase + handling days (the import's old +24 h). */
export function ebayShipBy(input: { channelShipByDate: Date | null; purchaseDate: Date | null; handlingDays?: number }): ShipBy {
  if (input.channelShipByDate) return { shipByDate: input.channelShipByDate, shipBySource: 'CHANNEL' }
  if (!input.purchaseDate) return UNKNOWN
  const days = input.handlingDays ?? EBAY_DEFAULT_HANDLING_DAYS
  return { shipByDate: new Date(input.purchaseDate.getTime() + days * DAY_MS), shipBySource: 'HANDLING_TIME' }
}

/** Etsy expected_ship_date (epoch seconds) of a raw transaction; anything else reads as absent, never refuses. */
export function etsyExpectedShipSeconds(transaction: unknown): number | null {
  const v = object(transaction)?.expected_ship_date
  return typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : null
}

/** Etsy: the earliest expected ship date of the receipt's transactions. */
export function etsyShipBy(expectedShipSeconds: Array<number | null>): ShipBy {
  const date = earliest(expectedShipSeconds.map((s) => (s === null ? null : new Date(s * 1000))))
  return date ? { shipByDate: date, shipBySource: 'CHANNEL' } : UNKNOWN
}

// ── Europe/Rome calendar without a library ─────────────────────────────────────────────────────────────

const romeParts = new Intl.DateTimeFormat('en-US', {
  timeZone: SHIP_BY_TIME_ZONE, hourCycle: 'h23',
  year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
})

/** The Rome wall-clock of an instant, as if it were UTC (ms). */
function romeWallClock(instantMs: number): number {
  const p = Object.fromEntries(romeParts.formatToParts(new Date(instantMs)).map((x) => [x.type, x.value]))
  return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second), ((instantMs % 1000) + 1000) % 1000)
}

/** The instant a Rome wall-clock time happens (DST-correct away from the 02:00–03:00 switch hour). */
function romeInstant(wallClockAsUtcMs: number): number {
  const offset = romeWallClock(wallClockAsUtcMs) - wallClockAsUtcMs
  const guess = wallClockAsUtcMs - offset
  const offset2 = romeWallClock(guess) - guess
  return wallClockAsUtcMs - offset2
}

/**
 * Add N working days to the Rome calendar day of `from`, counting only working days as they pass: Mon → Tue, Fri → Mon,
 * Sat → Mon, Sun → Mon, 31 Dec → the first working day after New Year. Returns the END of that Rome day (23:59:59.999 Rome time).
 */
export function addRomeBusinessDaysEndOfDay(from: Date, days: number): Date {
  const wall = new Date(romeWallClock(from.getTime()))
  let day = Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate())
  let added = 0
  while (added < days) {
    day += DAY_MS
    if (isItalianWorkingDay(new Date(day).toISOString().slice(0, 10))) added++
  }
  return new Date(romeInstant(day + DAY_MS - 1))
}

/** Shopify (our own shop, no channel ship-by): purchase + 1 working day, Europe/Rome (Owner decision D5). */
export function shopifyShipBy(purchaseDate: Date | null | undefined, businessDays = 1): ShipBy {
  const date = validDate(purchaseDate ?? null)
  return date ? { shipByDate: addRomeBusinessDaysEndOfDay(date, businessDays), shipBySource: 'BUSINESS_DAY_RULE' } : UNKNOWN
}

const isSource = (v: unknown): v is ShipBySource => typeof v === 'string' && (SHIP_BY_SOURCES as readonly string[]).includes(v)

/**
 * What to store when a read derives `next` for an order that holds `existing`. A CHANNEL date is never replaced by a
 * non-CHANNEL one; a known date is never cleared by UNKNOWN. A fresh CHANNEL value always wins (re-import keeps it fresh).
 */
export function mergeShipBy(existing: { shipByDate: Date | null; shipBySource: string | null } | null | undefined, next: ShipBy): ShipBy {
  if (!existing) return next
  if (next.shipBySource === 'CHANNEL') return next
  if (existing.shipBySource === 'CHANNEL' && existing.shipByDate) return { shipByDate: existing.shipByDate, shipBySource: 'CHANNEL' }
  if (next.shipBySource === 'UNKNOWN' && existing.shipByDate) {
    return { shipByDate: existing.shipByDate, shipBySource: isSource(existing.shipBySource) ? existing.shipBySource : 'UNKNOWN' }
  }
  return next
}
