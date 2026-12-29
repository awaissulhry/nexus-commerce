/**
 * Outbound › Pack station (`/fulfillment/outbound/pack/<shipmentId>`, ov2/pack-station; boards O15PackStation,
 * O16SplitMeasureCustoms) — the pure logic. No React: the tests import it in Node.
 *
 *   countScan        a scan (a scanner types the SKU and Enter) counts one unit of the first line of that SKU that still
 *                    needs one; a code not on the parcel or one unit too many counts nothing and says so
 *   scanNotice       the banner under the scan box; logLine the Scan log's line ("14:02 AIREON-PNT-GRY-32 1/1")
 *   lineCells        a line's scan cells (one per unit, a red cell per unit too many); ringView the scan ring
 *   weightGauge      the weight gauge: the products' weight ± 25 % (GET /shipments/:id suggestedWeightGrams), the typed weight
 *   printHeld        why "Pack + print label · €" waits (every unit, a weight, the customs check, a price, the status)
 *   packOnlyHeld     why "Mark packed only" waits
 *   packBody         what POST …/pack gets. Never `packedBy`: since Outbound T3 the API takes it from the session.
 *   splitPlan        the units to move into a new parcel of the same order (POST …/split)
 *   labelCard        the Label card's words from the bulk-rates read of this one parcel
 *   customsCard      the Customs card's words from GET …/customs-preflight (international parcels only)
 */
import type { LabelExtras } from '../_order/parcelsModel'
import type { OrderPayment } from '@nexus/shared/orders'
import { amountError, typedAmount } from '@/lib/typed-money'
import { needsPermission } from '../../_lib/heldWords'
import { channelWords } from '../_lib/outboundWords'
import { statusWords } from '../_lib/shipmentAnswer'
import { moneyWords } from '../../_lib/money'
import { standsHeld, type StandsStill } from '../../_lib/standsStill'
import { clockWords, whenInSentence } from '../../_lib/whenWords'
import type { FulfilmentInput } from '../_lib/outboundWords'
import { viaWords, type RateRead } from './packHomeModel'

// ── Reads ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A line of GET /fulfillment/shipments/:id (title · variant · photo and the product's unit weight since Outbound v2). */
export interface PackItem {
  id: string
  sku: string
  quantity: number
  productId: string | null
  title?: string | null
  variant?: string | null
  thumbnailUrl?: string | null
  unitWeightGrams?: number | null
}

export interface PackShipment {
  id: string
  orderId: string | null
  status: string
  carrierCode?: string
  pickBatchId?: string | null
  heldReason?: string | null
  /** What the shipping rule that made the parcel asks for: here its box and its words count (`packNote`). */
  labelExtras?: LabelExtras | null
  /** It lies in the trash since then: nothing is packed or bought for it. */
  deletedAt?: string | null
  weightGrams: number | null
  /** Prisma Decimals come over the wire as strings. */
  lengthCm: number | string | null
  widthCm: number | string | null
  heightCm: number | string | null
  items: PackItem[]
  suggestedWeightGrams?: number | null
  /** Goes up with every change of the parcel; the pack step says which one the packer saw. */
  version?: number
  /** The parcel waits (the buyer was asked, or somebody holds the order): it may be packed, but it gets no label. */
  /** It waits until a time, or a cancel of its order is open at the channel (`until` null). */
  wait?: StandsStill
  /** The channel says: not paid yet, or paid at the door. */
  payment?: OrderPayment
  /** Why a person must look at the order before its label is bought (`_lib/askFirst.ts`). */
  askFirst?: string
}

/** The part of GET /fulfillment/outbound/orders/:id the header reads. */
export interface PackOrder {
  channelOrderId?: string | null
  channel?: string | null
  marketplace?: string | null
  customerName?: string | null
  fulfilment?: FulfilmentInput | null
  isPrime?: boolean | null
  isBusinessOrder?: boolean | null
}

export interface CustomsLine { sku: string; productId?: string | null; quantity: number; totalValue: number; hsCode: string | null; originCountry: string | null }

export interface CustomsPreflight {
  destinationCountry: string | null
  isInternational: boolean
  currency: string
  totalValue: number
  lines: CustomsLine[]
  issues: Array<{ sku: string; severity: 'error' | 'warning'; code: string; message: string }>
  ready: boolean
}

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const units = (n: number) => plural(n, 'unit', 'units')

// ── Header ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** The order number the header and the crumb name; no order read → the shipment's short id. */
export function parcelRef(shipmentId: string, order: PackOrder | null): string {
  return order?.channelOrderId?.trim() || `Shipment ${shipmentId.slice(0, 8)}`
}

/** "Amazon DE · Lukas Berger". */
export function whoWords(order: PackOrder | null): string {
  if (!order) return ''
  return [order.channel ? channelWords(order.channel, order.marketplace) : null, order.customerName?.trim() || null].filter(Boolean).join(' · ')
}

// ── Scanning ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** Scanned units per line id. */
export type ScanCounts = Readonly<Record<string, number>>

export type ScanOutcome =
  | { kind: 'empty' }
  | { kind: 'notHere'; code: string }
  | { kind: 'tooMany'; sku: string; quantity: number }
  | { kind: 'counted'; item: PackItem; scanned: number; quantity: number }

const same = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase()

/** Counts one unit of the scanned SKU (letter case and spaces around it ignored). The counts change on a count only. */
export function countScan(items: readonly PackItem[], counts: ScanCounts, raw: string): { counts: ScanCounts; outcome: ScanOutcome } {
  const code = raw.trim()
  if (!code) return { counts, outcome: { kind: 'empty' } }
  const lines = items.filter((it) => same(it.sku, code))
  if (lines.length === 0) return { counts, outcome: { kind: 'notHere', code } }
  const open = lines.find((it) => (counts[it.id] ?? 0) < it.quantity)
  if (!open) return { counts, outcome: { kind: 'tooMany', sku: lines[0].sku, quantity: lines.reduce((n, it) => n + it.quantity, 0) } }
  const next = { ...counts, [open.id]: (counts[open.id] ?? 0) + 1 }
  return { counts: next, outcome: { kind: 'counted', item: open, scanned: next[open.id], quantity: open.quantity } }
}

export interface Notice { tone: Tone; title: string; detail: string }

/** "AIREON Rain Trousers · Grey · 32" (what is known of the product). */
export function productWords(item: Pick<PackItem, 'title' | 'variant'>): string {
  return [item.title?.trim(), item.variant?.trim()].filter(Boolean).join(' · ')
}

/** The banner under the scan box after a scan; null → nothing to say (board O15 words). */
export function scanNotice(outcome: ScanOutcome | null, ref: string): Notice | null {
  if (!outcome || outcome.kind === 'empty') return null
  if (outcome.kind === 'notHere') {
    return { tone: 'danger', title: 'Not in this parcel', detail: `${outcome.code} is not on ${ref}. Put it back; nothing was counted.` }
  }
  if (outcome.kind === 'tooMany') {
    return { tone: 'warning', title: 'One too many', detail: `${outcome.sku}: only ${outcome.quantity} ordered, all counted. Not counted again.` }
  }
  const what = productWords(outcome.item)
  return { tone: 'success', title: `Counted ${outcome.item.sku}`, detail: [`${outcome.scanned} of ${outcome.quantity}`, what].filter(Boolean).join(' · ') }
}

/** One Scan log line: "14:02 AIREON-PNT-GRY-32 1/1", "14:03 MOSS-BOOT-BRN-43 — not in this parcel". */
export function logLine(outcome: ScanOutcome, at: Date): string | null {
  // "14:02": the Scan log's own stamp (board O15 draws it bare: one session, one screen); R5's one helper.
  const t = clockWords(at)
  if (outcome.kind === 'empty') return null
  if (outcome.kind === 'notHere') return `${t} ${outcome.code} — not in this parcel`
  if (outcome.kind === 'tooMany') return `${t} ${outcome.sku} — one too many`
  return `${t} ${outcome.item.sku} ${outcome.scanned}/${outcome.quantity}`
}

/** The log keeps the newest first; the card shows the last six. */
export const LOG_SHOWN = 6

export function allScanned(items: readonly PackItem[], counts: ScanCounts): boolean {
  return items.length > 0 && items.every((it) => (counts[it.id] ?? 0) >= it.quantity)
}

/** Units still to scan, every line added up. */
export function unitsLeft(items: readonly PackItem[], counts: ScanCounts): number {
  return items.reduce((n, it) => n + Math.max(0, it.quantity - (counts[it.id] ?? 0)), 0)
}

/** The toolbar's tag: "3 units to scan" (warning) / "Every unit is scanned" (success). */
export function leftWords(items: readonly PackItem[], counts: ScanCounts): { text: string; tone: Tone } {
  const left = unitsLeft(items, counts)
  return left > 0 ? { text: `${units(left)} to scan`, tone: 'warning' } : { text: 'Every unit is scanned', tone: 'success' }
}

// ── The parcel changed elsewhere ────────────────────────────────────────────────────────────────────────────────

/** The API's answer to a pack step made on an older parcel (services/fulfillment/parcel-change.service.ts). */
export const PARCEL_CHANGED = 'PARCEL_CHANGED'

/** Other goods than the ticks were made on: a line more or less, another product on a line, another number of pieces. */
export function linesChanged(before: readonly PackItem[], after: readonly PackItem[]): boolean {
  const word = (items: readonly PackItem[]) => items.map((it) => JSON.stringify([it.id, it.productId, it.sku, it.quantity])).sort().join()
  return word(before) !== word(after)
}

/** The loud line when they did (06-10): the packer has the old goods in the hand. */
export function changedLinesNotice(before: readonly PackItem[], after: readonly PackItem[]): Notice {
  const list = (items: readonly PackItem[]) => items.map((it) => `${it.quantity} × ${it.sku}`).join(', ') || 'nothing'
  return {
    tone: 'danger',
    title: 'Stop: the goods of this parcel changed',
    detail: `It was ${list(before)}. Now it is ${list(after)}. Take the old goods out of the box and scan again: the ticks are gone.`,
  }
}

// ── Box ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A measurement as typed ("30,5" and "30.5" are the same): a positive number, else undefined. */
export function measure(text: string): number | undefined {
  const n = typedAmount(text)
  return n != null && n > 0 ? n : undefined
}

const ABOVE_ZERO = 'Write a number above 0, like 30,5 or 30.5'
/** What a measurement field says under it: null while it is empty or right. "1.200" reads two ways, so it is asked again. */
export function measureError(text: string): string | undefined {
  return text.trim() === '' || measure(text) !== undefined ? undefined : amountError(text, ABOVE_ZERO) ?? ABOVE_ZERO
}

/** A stored measurement back to the field's text ('' when none). */
export function measureText(value: number | string | null | undefined): string {
  const n = typeof value === 'string' ? Number(value) : value
  return n != null && Number.isFinite(n) && n > 0 ? String(n) : ''
}

/** Not packed yet: a weight stored on the shipment now is a guess from its creation, not a weighing. */
const BEFORE_PACK = new Set(['DRAFT', 'READY_TO_PICK', 'PICKED'])

/**
 * The weight the field opens with (board O15: "weight pre-filled from the products" → In tolerance). Before a pack the
 * products' weights come first (a weight stored at creation would open the station "Too light" before anyone weighed;
 * audit V); once packed, what that pack stored. Each falls back to the other.
 */
export function startWeight(s: Pick<PackShipment, 'status' | 'weightGrams' | 'suggestedWeightGrams'>): string {
  const stored = measureText(s.weightGrams)
  const products = measureText(s.suggestedWeightGrams)
  return BEFORE_PACK.has(s.status) ? products || stored : stored || products
}

export interface PackForm { weight: string; length: string; width: string; height: string }

export function startForm(s: PackShipment): PackForm {
  return { weight: startWeight(s), length: measureText(s.lengthCm), width: measureText(s.widthCm), height: measureText(s.heightCm) }
}

/** A box size the business saved (GET /api/fba/box-sizes: the same list as a send to Amazon). */
export interface SavedBox { id: string; name: string; lengthCm: number; widthCm: number; heightCm: number }
export type SavedBoxesRead = { ok: true; sizes: readonly (SavedBox & { emptyKg: number; maxKg: number })[] } | { ok: false } | null
export const SAVED_BOXES = 'Saved boxes'

/** Why there is nothing to pick; null: there is. */
export function savedBoxesHeld(read: SavedBoxesRead): string | null {
  if (!read) return 'Reading the box sizes…'
  if (!read.ok) return 'The box sizes could not be read. Type the size of this box.'
  return read.sizes.length ? null : 'No box size is saved yet. Save yours in Outbound › FBA, in a send: Box sizes.'
}

/** The size of the box in the fields; what was weighed stays. */
export const withBox = (form: PackForm, box: Pick<SavedBox, 'lengthCm' | 'widthCm' | 'heightCm'>): PackForm =>
  ({ ...form, length: measureText(box.lengthCm), width: measureText(box.widthCm), height: measureText(box.heightCm) })

/**
 * What POST /fulfillment/shipments/:id/pack gets. No `packedBy`: the API reads the signed-in person (Outbound T3).
 * `version` is the parcel the ticks were made on: the API refuses with PARCEL_CHANGED when it is newer. `log`: the Scan log, newest first.
 */
export function packBody(form: PackForm, items: readonly PackItem[], version?: number, log: readonly string[] = []) {
  return {
    ...(log.length ? { scans: [...log].reverse() } : {}),
    ...(version !== undefined ? { version } : {}),
    weightGrams: measure(form.weight) !== undefined ? Math.round(measure(form.weight)!) : undefined,
    lengthCm: measure(form.length),
    widthCm: measure(form.width),
    heightCm: measure(form.height),
    verifiedSkus: items.map((it) => it.sku),
  }
}

// ── Status ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** The statuses POST …/pack accepts (the state table: DRAFT, READY_TO_PICK, PICKED → PACKED; PACKED again re-weighs). */
export const PACKABLE = ['DRAFT', 'READY_TO_PICK', 'PICKED', 'PACKED'] as const
/** The statuses a split accepts: no label yet (ON_HOLD included). */
export const SPLITTABLE = ['DRAFT', 'READY_TO_PICK', 'PICKED', 'PACKED', 'ON_HOLD'] as const
/** The statuses POST …/hold accepts (before a label). */
export const HOLDABLE = ['DRAFT', 'READY_TO_PICK', 'PICKED', 'PACKED'] as const

export const canPack = (status: string) => (PACKABLE as readonly string[]).includes(status)
export const canSplit = (status: string) => (SPLITTABLE as readonly string[]).includes(status)
export const canHold = (status: string) => (HOLDABLE as readonly string[]).includes(status)

/** Why this parcel cannot be packed at all (its status), or null. */
export function statusBlock(status: string, heldReason?: string | null): string | null {
  if (canPack(status)) return null
  if (status === 'ON_HOLD') {
    const r = heldReason?.trim().replace(/[.!?]+$/, '')
    return `${r ? `This parcel is on hold: ${r}.` : 'This parcel is on hold.'} Release it on the Problem shelf before packing.`
  }
  return `This parcel is ${statusWords(status)}: it can no longer be packed.${status === 'LABEL_PRINTED' ? ' Void the label first to pack it again.' : ''}`
}

/**
 * A parcel that is not picked yet (DRAFT, READY_TO_PICK) still packs — POST …/pack accepts it — but the station said
 * nothing about it (audit pick-pack O15, lead ruling 2026-12-11). The honest notice: it is still on the pick list.
 * Null for every other status (PICKED, PACKED, and the blocked ones, which say their own words).
 */
export function notPickedNotice(status: string): { title: string; words: string; link: string } | null {
  if (status !== 'DRAFT' && status !== 'READY_TO_PICK') return null
  return {
    title: 'Not picked yet',
    words: 'This parcel is still on the pick list. You can pack it now; it leaves the pick list when it is packed.',
    link: 'Pick lists',
  }
}

export const MANAGE = needsPermission('Manage outbound', 'pack')

// ── The two buttons ──────────────────────────────────────────────────────────────────────────────────────────────

export interface HoldInput {
  status: string
  heldReason?: string | null
  items: readonly PackItem[]
  counts: ScanCounts
  weight: string
  /** Length, width and height as typed: one that is no number holds the pack, it is never left out in silence. */
  sizes?: readonly string[]
  busy: boolean
  canManage: boolean
}

/** Why "Mark packed only" waits (board: "n units to scan first", "Type the weight first"). */
export function packOnlyHeld(o: HoldInput): string | null {
  if (!o.canManage) return MANAGE
  if (o.busy) return 'Working…'
  if (!canPack(o.status)) return statusBlock(o.status, o.heldReason)
  if (o.items.length === 0) return 'This parcel has no items'
  const left = unitsLeft(o.items, o.counts)
  if (left > 0) return `${units(left)} to scan first`
  if (measure(o.weight) === undefined) return o.weight.trim() === '' ? 'Type the weight first' : 'Look at the weight: it is not clear'
  if (o.sizes?.some((t) => measureError(t))) return 'Look at the size of the box: it is not clear'
  return null
}

/** The first line the customs check stops the label on, in the board's words; null when nothing stops it. */
export function customsHold(c: CustomsPreflight | null): string | null {
  if (!c?.isInternational || c.ready) return null
  const missing = c.lines.find((l) => !l.hsCode)
  const first = c.issues.find((i) => i.severity === 'error')
  if (missing) return `Customs: ${missing.sku} has no HS code. Add it to the product, or Mark packed only.`
  return first ? `Customs: ${first.message.replace(/[.\s]+$/, '')}. Mark packed only still works.` : 'Customs: the customs check is not ready. Mark packed only still works.'
}

/**
 * The phone station has no "Mark packed only" (board O17, lead ruling 12-11): its held reason never offers that button,
 * it says the packing alone is done on a computer.
 */
export function phoneHeld(reason: string | null): string | null {
  if (reason == null) return null
  return reason
    .replace(/, or Mark packed only\.$/, '. To pack it without a label, use Mark packed only on a computer.')
    .replace(/\. Mark packed only still works\.$/, '. To pack it without a label, use Mark packed only on a computer.')
}

/** A buy of this parcel got "bought, not recorded" earlier: never bought again from here. */
export interface PrintInput extends HoldInput {
  wait?: PackShipment['wait']
  rate: RateRead | undefined
  customs: CustomsPreflight | null
  /** The customs check could not be read: a label is never bought blind on an international parcel. */
  customsError: string | null
  /** The parcel's earlier buy is not settled (shipments/_ship unrecordedStore). */
  unrecorded: string | null
}

/** Why "Pack + print label · €" waits; the pack reasons first, then the label's own. */
export function printHeld(o: PrintInput): string | null {
  // Said first: scanning and weighing do not change it.
  if (o.canManage && o.wait) return o.wait.until ? `The parcel waits until ${whenInSentence(o.wait.until)}: release it first` : standsHeld(o.wait)
  const pack = packOnlyHeld(o)
  if (pack) return pack
  if (o.unrecorded) return o.unrecorded
  if (o.customsError) return `The customs check could not be read: ${o.customsError}`
  const customs = customsHold(o.customs)
  if (customs) return customs
  if (!o.rate || o.rate.state === 'reading') return 'Reading the price…'
  if (o.rate.state === 'none') return `No price: ${o.rate.why.replace(/[.!?]+$/, '')}`
  return null
}

// ── Label card ───────────────────────────────────────────────────────────────────────────────────────────────────

/** The Label card: description, big price, service, via, and the button's price. */
export function labelCard(read: RateRead | undefined, readAt: Date | null, now: number | Date = Date.now()): { desc: string; price: string; service: string; via: string } {
  const at = readAt ? ` · rate read ${whenInSentence(readAt, { now })}` : ''
  if (!read || read.state === 'reading') return { desc: 'Reading the rate…', price: '—', service: '', via: '' }
  // "No price" once (the service line), with why; no "—" price bar (audit pick-pack r2).
  if (read.state === 'none') return { desc: readAt ? `Rate read ${whenInSentence(readAt, { now })}` : 'No rate read', price: '', service: 'No price', via: read.why }
  const { rate } = read
  return {
    desc: `${rate.matched === 'SERVICE' ? 'Chosen by the shipping rule' : 'No rule chose a service: the cheapest rate'}${at}`,
    price: moneyWords(rate.priceEur, 'EUR'),
    service: rate.serviceName,
    via: viaWords(rate),
  }
}

/** "Pack + print label · €5.92" (no price → no amount; the button is held then). */
export function printWord(read: RateRead | undefined): string {
  return read?.state === 'ok' ? `Pack + print label · ${moneyWords(read.rate.priceEur, 'EUR')}` : 'Pack + print label'
}

/** The line under the button (board O15; the next parcel opening is O15b, autoNext.ts). */
export function printLine(read: RateRead | undefined): string | null {
  return read?.state === 'ok' ? `One click packs, buys this label for ${moneyWords(read.rate.priceEur, 'EUR')} and opens the PDF; then the next parcel opens.` : null
}

// ── Customs card ─────────────────────────────────────────────────────────────────────────────────────────────────

export function customsCard(c: CustomsPreflight) {
  return {
    desc: `Destination ${c.destinationCountry ?? '—'} · Total ${moneyWords(c.totalValue, c.currency)}`,
    tag: c.ready ? { tone: 'success' as const, text: 'Ready' } : { tone: 'warning' as const, text: 'Action needed' },
    lines: c.lines.map((l) => ({
      sku: l.sku,
      hs: l.hsCode,
      origin: l.originCountry ? `Origin ${l.originCountry}` : 'Origin missing',
      value: `×${l.quantity} · ${moneyWords(l.totalValue, c.currency)}`,
    })),
    /** The product to open for the first line with no HS code (where it is added). */
    fixProductId: c.lines.find((l) => !l.hsCode && l.productId)?.productId ?? null,
  }
}

export const CUSTOMS_HELD_WORDS = 'The label is held until every line has an HS code (customs check). Add it on the product, then come back:'

// ── Split ────────────────────────────────────────────────────────────────────────────────────────────────────────

export const SPLIT_INFO = 'Choose how many of each line move to a new parcel of the same order. The new parcel starts in Pick lists.'

/** The lines to move (only quantities above 0), how many units, the button's words and why it waits. */
export function splitPlan(items: readonly PackItem[], moves: Readonly<Record<string, number>>) {
  const picked = items
    .map((it) => ({ shipmentItemId: it.id, quantity: Math.min(Math.max(0, moves[it.id] ?? 0), it.quantity) }))
    .filter((m) => m.quantity > 0)
  const moved = picked.reduce((n, m) => n + m.quantity, 0)
  const all = items.reduce((n, it) => n + it.quantity, 0)
  const heldReason = moved === 0 ? 'Choose what moves to the new parcel' : moved >= all ? 'At least one unit must stay in this parcel' : null
  return { items: picked, units: moved, word: `Move ${units(moved)} to a new parcel`, heldReason }
}

/** −1 / +1 on one line's move, held within 0 … quantity. */
export function stepMove(moves: Readonly<Record<string, number>>, item: Pick<PackItem, 'id' | 'quantity'>, by: 1 | -1): Record<string, number> {
  const now = moves[item.id] ?? 0
  return { ...moves, [item.id]: Math.min(item.quantity, Math.max(0, now + by)) }
}

export function moveHeld(move: number, quantity: number): { less: string | null; more: string | null } {
  return {
    less: move <= 0 ? 'Nothing of this line moves yet' : null,
    more: move >= quantity ? `All ${quantity} move already` : null,
  }
}

export function splitToast(ref: string, moved: number): string {
  return `New parcel created for ${ref} with ${units(moved)}. It starts in Pick lists.`
}

// ── Problem shelf ────────────────────────────────────────────────────────────────────────────────────────────────

export const HOLD_REASONS = ['Damaged item', 'Item missing at the bin', 'Wrong item picked', 'Address problem', 'Other'] as const

/** The reason POST …/hold stores: "Damaged item: the box is torn" (a note after the reason). */
export function holdReasonText(reason: string, note: string): string {
  const n = note.trim()
  return n ? `${reason}: ${n}` : reason
}

export function holdToast(ref: string, reason: string): string {
  return `${ref} on hold: ${reason}. It is on the problem shelf (Ship queue › On hold).`
}

export function problemHeld(status: string, canManage: boolean, busy: boolean): string | null {
  if (!canManage) return needsPermission('Manage outbound', 'hold a parcel')
  if (busy) return 'Working…'
  if (status === 'ON_HOLD') return 'This parcel is on the problem shelf already'
  if (!canHold(status)) return `This parcel is ${statusWords(status)}: void the label first to hold it`
  return null
}

export function packedToast(ref: string): string {
  return `${ref} packed. Buy its label in Shipments › Label to buy.`
}

// ── Keys ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The board's first words of the key hint: not a key, how a scanner counts. */
export const SCANNER_HINT = { key: '', keyLabel: 'a scanner types the SKU and', label: 'Enter', disabled: false } as const

export const KEYS = { scan: 'Scan box', mode: 'Scan or split', print: 'Pack + print label', pack: 'Mark packed only', problem: 'Problem shelf' } as const

// ── Visual pass (P1 spec §3.4, boards O15PackStation, O17PackPhone) ──────────────────────────────────────────────────

/** The scan ring: units scanned of all, and its words ("2 of 3 units scanned"). */
export function ringView(items: readonly PackItem[], counts: ScanCounts): { done: number; total: number; text: string } {
  const total = items.reduce((n, it) => n + it.quantity, 0)
  const done = items.reduce((n, it) => n + Math.min(it.quantity, counts[it.id] ?? 0), 0)
  return { done, total, text: `${done} of ${units(total)} scanned` }
}

/** Units scanned once too often per line (a red cell each): the line of the SKU a "one too many" scan was for. */
export type ScanExtras = Readonly<Record<string, number>>

/** After a scan: one more red cell on the SKU's last line when the scan was one too many; else the same. */
export function addExtra(items: readonly PackItem[], extras: ScanExtras, outcome: ScanOutcome): ScanExtras {
  if (outcome.kind !== 'tooMany') return extras
  const line = [...items].reverse().find((it) => same(it.sku, outcome.sku))
  return line ? { ...extras, [line.id]: (extras[line.id] ?? 0) + 1 } : extras
}

/** A line's cells (board O15): one per unit ordered, filled when scanned, then a red cell per unit too many. */
export function lineCells(quantity: number, scanned: number, extra = 0): { state: 'done' | 'todo' | 'wrong' }[] {
  const q = Math.max(0, quantity)
  return [
    ...Array.from({ length: q }, (_, i) => ({ state: i < scanned ? 'done' as const : 'todo' as const })),
    ...Array.from({ length: Math.max(0, extra) }, () => ({ state: 'wrong' as const })),
  ]
}

/** "1 of 2 scanned" (· "1 too many"). */
export function lineCellWords(quantity: number, scanned: number, extra = 0): string {
  return `${Math.min(scanned, quantity)} of ${quantity} scanned${extra > 0 ? ` · ${extra} too many` : ''}`
}

/** What a scan flashes: green for a counted unit, red for a code not on the parcel or one too many; nothing for empty. */
export function scanFlash(outcome: ScanOutcome): 'good' | 'bad' | null {
  if (outcome.kind === 'counted') return 'good'
  if (outcome.kind === 'notHere' || outcome.kind === 'tooMany') return 'bad'
  return null
}

/** The last-scan card: the counted line, and "1 of 2 of this item". */
export function lastScanWords(scanned: number, quantity: number): string {
  return `${scanned} of ${quantity} of this item`
}

/** The scan sound's switch is kept on this device (plan §6.3: on, with an off switch). */
export const SOUND_KEY = 'nexus.pack.scanSound'
export const soundOn = (stored: string | null): boolean => stored !== 'off'

/**
 * The weight gauge (LimitMeter lg): the products' weight ± 25 %, the needle the typed weight, in kg. Null when no product
 * weight is stored: then the page says "No product weight stored: type the scale weight" and draws no band.
 */
export function weightGauge(expectedGrams: number | null | undefined, typed: string): { nominal: number; tolerance: number; value: number | null } | null {
  if (!expectedGrams || expectedGrams <= 0) return null
  const nominal = Math.round(expectedGrams) / 1000
  const w = measure(typed)
  return { nominal, tolerance: Math.round(nominal * 250) / 1000, value: w === undefined ? null : w / 1000 }
}

export const NO_PRODUCT_WEIGHT = 'No product weight stored: type the scale weight. No expected band is drawn.'

/** The lines toolbar (board O15): "2 lines · 3 units". */
export function linesWords(items: readonly PackItem[]): string {
  return `${plural(items.length, 'line', 'lines')} · ${units(items.reduce((n, it) => n + it.quantity, 0))}`
}
