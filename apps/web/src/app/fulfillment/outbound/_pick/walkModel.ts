/**
 * Outbound › Pick lists — the visual pass's pure logic (P1 spec §3.2, boards O11PickLists, O11PickListsPhone, O12Batches,
 * O13Batch, O14EmptyCap). No React: the tests import it in Node.
 *
 *   pickProgressView   the ring "2/6 · 2 of 6 shipments picked today" + "7 units to pick in 5 bins" (desktop)
 *   floorProgressView  the phone's ring "1/5 · 1 of 5 bins ticked" + "1 of 7 units in the basket"
 *   walkView           the walk strip: the rows in walk order, grouped by aisle (the bin's first letter), the next one
 *                      lit, the ticked ones filled, "1 of 5 bins ticked on this device · next A-05-3"
 *   onHandView         the have / need bar of a row: "1 of 9 on hand", red "to pick · only 1 on hand, 2 short"
 *   shipByBar          whether a ship-by draws the DueCell bar (today or passed) or plain words (a later day)
 *   allPickedWords     the earned empty To pick: "All picked · 5 today"
 *   batchSizeWords     the Batches tab's "4 · 6 u" stack, said whole for a screen reader
 */
import { dayWords } from '../_lib/whenWords'
import type { PickLine } from './pickModel'

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/**
 * The walk's stops: one per distinct bin, in walk order (the list's own order); every row without a bin is ONE "No bin"
 * stop. A stop is ticked when all its rows are. The desktop's "in n bins", the walk strip and the phone's ring all count
 * these, so one list never says two bin counts (audit V).
 */
interface WalkStop { bin: string | null; lines: PickLine[] }
function walkStops(lines: readonly PickLine[]): WalkStop[] {
  const byBin = new Map<string, WalkStop>()
  const stops: WalkStop[] = []
  for (const l of lines) {
    const id = `${l.warehouse}|${l.bin ?? ''}`
    let stop = byBin.get(id)
    if (!stop) { stop = { bin: l.bin ?? null, lines: [] }; byBin.set(id, stop); stops.push(stop) }
    stop.lines.push(l)
  }
  return stops
}

function binCount(lines: readonly PickLine[]): number {
  return walkStops(lines).length
}

const stopDone = (stop: WalkStop, ticked: ReadonlySet<string>) => stop.lines.every((l) => ticked.has(l.key))

function unitCount(lines: readonly Pick<PickLine, 'quantity'>[]): number {
  return lines.reduce((sum, l) => sum + l.quantity, 0)
}

export interface ProgressView {
  /** The ring: done of all; null when the count is not known (the read failed or is still on its way). */
  ring: { value: number; max: number; words: string; text: string } | null
  /** The words beside it. */
  sub: string
}

/**
 * The desktop progress line. `pickedToday` is GET /outbound/today `done.picked` (null: not read); `toPickShipments` is
 * the To pick list's shipment count (same warehouse filter; null: not read). The ring counts shipments: picked today of
 * (picked today + still to pick) — the same ring on both tabs.
 */
export function pickProgressView(
  pickedToday: number | null, tab: 'to-pick' | 'picked', lines: readonly PickLine[], shipmentsShown: number, toPickShipments: number | null,
): ProgressView {
  const sub = tab === 'picked'
    ? `${plural(shipmentsShown, 'shipment waits', 'shipments wait')} for Pack`
    : `${plural(unitCount(lines), 'unit', 'units')} to pick in ${plural(binCount(lines), 'bin', 'bins')}`
  if (pickedToday === null || toPickShipments === null) return { ring: null, sub }
  const max = pickedToday + toPickShipments
  const words = `of ${plural(max, 'shipment', 'shipments')} picked today`
  return { ring: { value: pickedToday, max, words, text: `${pickedToday} ${words}` }, sub }
}

/** The phone's progress: bins ticked on this device (a bin is ticked when all its rows are), and the units in the basket. */
export function floorProgressView(lines: readonly PickLine[], ticked: ReadonlySet<string>): ProgressView {
  const stops = walkStops(lines)
  const done = stops.filter((s) => stopDone(s, ticked)).length
  const words = `of ${plural(stops.length, 'bin', 'bins')} ticked`
  return {
    ring: { value: done, max: stops.length, words, text: `${done} ${words}` },
    sub: `${unitCount(lines.filter((l) => ticked.has(l.key)))} of ${plural(unitCount(lines), 'unit', 'units')} in the basket`,
  }
}

export type WalkState = 'done' | 'next' | 'todo'

export interface WalkBin {
  /** The row a press goes to: the bin's first row not yet ticked (all ticked: its first row). */
  key: string
  bin: string
  state: WalkState
  /** "A-05-3, AIREON-PNT-GRY-32 × 1, next bin" */
  aria: string
}

export interface WalkAisle {
  /** The bin's first letter; '' for the "No bin" stop (it is its own label). */
  letter: string
  bins: WalkBin[]
}

/** The walk strip: one pill per bin in walk order, grouped by aisle; null when there is nothing to walk. */
export function walkView(lines: readonly PickLine[], ticked: ReadonlySet<string>): { aisles: WalkAisle[]; words: string } | null {
  if (lines.length === 0) return null
  const stops = walkStops(lines)
  const next = stops.find((s) => !stopDone(s, ticked)) ?? null
  const aisles: WalkAisle[] = []
  for (const stop of stops) {
    const letter = stop.bin ? stop.bin.charAt(0).toUpperCase() : ''
    let aisle = aisles[aisles.length - 1]
    if (!aisle || aisle.letter !== letter) { aisle = { letter, bins: [] }; aisles.push(aisle) }
    const state: WalkState = stopDone(stop, ticked) ? 'done' : stop === next ? 'next' : 'todo'
    const bin = stop.bin ?? 'No bin'
    const what = stop.lines.map((l) => `${l.sku} × ${l.quantity}`).join(', ')
    const go = stop.lines.find((l) => !ticked.has(l.key)) ?? stop.lines[0]
    aisle.bins.push({ key: go.key, bin, state, aria: `${bin}, ${what}${state === 'done' ? ', ticked' : state === 'next' ? ', next bin' : ''}` })
  }
  const n = stops.filter((s) => stopDone(s, ticked)).length
  return { aisles, words: `${n} of ${plural(stops.length, 'bin', 'bins')} ticked on this device${next ? ` · next ${next.bin ?? 'No bin'}` : ''}` }
}

export interface OnHandView {
  /** On the shelf; units to pick. */
  have: number
  need: number
  short: boolean
  /** Under the bar: "1 of 9 on hand" · "to pick · only 1 on hand, 2 short". */
  words: string
  /** The whole sentence for a screen reader. */
  aria: string
}

/** The have / need bar of a row; null for a row without a bin (it keeps the "No bin" tag). */
export function onHandView(line: Pick<PickLine, 'bin' | 'onHand' | 'quantity' | 'sku'>): OnHandView | null {
  if (line.bin === null || line.onHand === null) return null
  const have = line.onHand
  const need = line.quantity
  const short = have < need
  return {
    have, need, short,
    words: short ? `to pick · only ${have} on hand, ${need - have} short` : `of ${have} on hand`,
    aria: `${line.sku}: ${need} to pick, ${have} on hand at ${line.bin}${short ? `, ${need - have} short` : ''}`,
  }
}

/** A ship-by draws the DueCell bar when it is today or already passed; a later day is plain words. */
export function shipByBar(iso: string | null, now: number, timeZone?: string): boolean {
  if (!iso) return false
  const at = Date.parse(iso)
  if (Number.isNaN(at)) return false
  return at <= now || dayWords(iso, { now, timeZone }) === dayWords(now, { now, timeZone })
}

/** The earned empty To pick (O14): "All picked · 5 today"; null when nothing was picked today (plain empty state). */
export function allPickedWords(pickedToday: number | null): string | null {
  return pickedToday && pickedToday > 0 ? `All picked · ${pickedToday} today` : null
}

/** The Batches tab's size cell, said whole: "4 shipments, 6 units, 1 on hold". */
export function batchSizeWords(b: { shipments: number; units: number; held?: number }): string {
  return [plural(b.shipments, 'shipment', 'shipments'), plural(b.units, 'unit', 'units'), b.held ? `${b.held} on hold` : null].filter(Boolean).join(', ')
}

/** GET /fulfillment/outbound/today → `done.picked` (shipments marked picked since 00:00), or null when not that shape. */
export function pickedTodayFrom(body: unknown): number | null {
  const done = body && typeof body === 'object' ? (body as { done?: { picked?: unknown } }).done : undefined
  const n = done?.picked
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.floor(n) : null
}

/** The plain empty To pick's toolbar (O14): "0 shipments to pick · 0 picked today" (the count unknown: "—"). */
export function emptyToPickWords(pickedToday: number | null): string {
  return `0 shipments to pick · ${pickedToday ?? '—'} picked today`
}

/** The phone row's tag when its ship-by has passed (O11PickListsPhone): "Ship by passed · 3h late" / "· 2d late"; else null. */
export function shipByPassedWords(iso: string | null, now: number): string | null {
  const at = iso ? Date.parse(iso) : Number.NaN
  if (Number.isNaN(at) || at > now) return null
  const hours = Math.max(1, Math.floor((now - at) / 3_600_000))
  return `Ship by passed · ${hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`} late`
}
