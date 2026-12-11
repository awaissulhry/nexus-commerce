/**
 * Outbound › Pack — the pack station's pure logic (plan U4, P3 §3.4). No React: the tests import it in Node.
 *
 *   applyScan        a scan (or a typed SKU + Enter) counts one unit of the first line of that SKU that still needs one
 *   lineState        a line's chip: to scan / n of m / done
 *   weightCheck      the scale reading against the products' weights (the customs preflight's expectedGrams)
 *   packHeldReason   why Mark packed waits (every unit scanned, a weight, a status the state table lets pack)
 *   packBody         what POST …/pack gets. Never `packedBy`: since Outbound T3 the API takes it from the session.
 *   splitPlan        the units to move into a new package
 */

import { orderHref } from '../_lib/orderParam'
import { outboundHref } from '../_lib/outboundRoutes'
import { statusWords } from '../_lib/shipmentAnswer'

export interface PackItem { id: string; sku: string; quantity: number; productId: string | null }

export interface PackShipment {
  id: string
  orderId: string | null
  status: string
  carrierCode: string
  weightGrams: number | null
  lengthCm: number | null
  widthCm: number | null
  heightCm: number | null
  notes: string | null
  items: PackItem[]
  warehouse?: { code: string; name: string } | null
}

export interface CustomsPreflight {
  destinationCountry: string | null
  isInternational: boolean
  currency: string
  totalValue: number
  lines: Array<{ sku: string; quantity: number; totalValue: number; hsCode: string | null; originCountry: string | null }>
  issues: Array<{ sku: string; severity: 'error' | 'warning'; code: string; message: string }>
  weightCheck?: { expectedGrams: number | null }
  ready: boolean
}

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

/** Scanned units per line id. */
export type ScanCounts = Readonly<Record<string, number>>

// ── Scanning ─────────────────────────────────────────────────────────────────────────────────────────────────────

export type ScanOutcome =
  | { kind: 'empty' }
  | { kind: 'unknown'; code: string }
  | { kind: 'full'; sku: string; quantity: number }
  | { kind: 'counted'; sku: string; scanned: number; quantity: number; allDone: boolean }

/** Counts one unit of the scanned SKU (letter case and spaces around it ignored). The counts are new on a hit only. */
export function applyScan(items: readonly PackItem[], counts: ScanCounts, raw: string): { counts: ScanCounts; outcome: ScanOutcome } {
  const code = raw.trim()
  if (!code) return { counts, outcome: { kind: 'empty' } }
  const same = items.filter((it) => it.sku.trim().toUpperCase() === code.toUpperCase())
  if (same.length === 0) return { counts, outcome: { kind: 'unknown', code } }
  const open = same.find((it) => (counts[it.id] ?? 0) < it.quantity)
  if (!open) return { counts, outcome: { kind: 'full', sku: same[0].sku, quantity: same.reduce((n, it) => n + it.quantity, 0) } }
  const next = { ...counts, [open.id]: (counts[open.id] ?? 0) + 1 }
  return { counts: next, outcome: { kind: 'counted', sku: open.sku, scanned: next[open.id], quantity: open.quantity, allDone: allScanned(items, next) } }
}

/** The notice under the scan box after a scan; null → nothing to say. */
export function scanNotice(outcome: ScanOutcome | null): { tone: Tone; title: string; detail?: string } | null {
  if (!outcome || outcome.kind === 'empty') return null
  if (outcome.kind === 'unknown') return { tone: 'danger', title: `${outcome.code} is not in this shipment`, detail: 'Put it aside and check the SKU on the item.' }
  if (outcome.kind === 'full') return { tone: 'warning', title: `All ${outcome.quantity} × ${outcome.sku} are already scanned`, detail: 'An extra unit does not belong in this box.' }
  if (outcome.allDone) return { tone: 'success', title: 'Every item is scanned', detail: 'Weigh the box, then Mark packed.' }
  return { tone: 'info', title: `${outcome.sku}: ${outcome.scanned} of ${outcome.quantity}` }
}

export function allScanned(items: readonly PackItem[], counts: ScanCounts): boolean {
  return items.length > 0 && items.every((it) => (counts[it.id] ?? 0) >= it.quantity)
}

/** Units still to scan, every line added up. */
export function unitsLeft(items: readonly PackItem[], counts: ScanCounts): number {
  return items.reduce((n, it) => n + Math.max(0, it.quantity - (counts[it.id] ?? 0)), 0)
}

export function lineState(item: PackItem, scanned: number): { label: string; tone: Tone } {
  if (scanned >= item.quantity) return { label: 'Done', tone: 'success' }
  if (scanned > 0) return { label: `${scanned} of ${item.quantity}`, tone: 'warning' }
  return { label: 'To scan', tone: 'neutral' }
}

// ── Measurements ─────────────────────────────────────────────────────────────────────────────────────────────────

/** A measurement as typed: a positive number, else undefined. */
export function measure(text: string): number | undefined {
  const n = Number(text.replace(',', '.'))
  return text.trim() !== '' && Number.isFinite(n) && n > 0 ? n : undefined
}

/** A stored measurement back to the field's text ('' when none). */
export function measureText(value: number | null | undefined): string {
  return value && value > 0 ? String(value) : ''
}

/** The scale reading against the expected weight: within 10 % fine, within 20 % check, beyond that a mismatch. */
export function weightCheck(expectedGrams: number | null | undefined, typed: string): { tone: Tone; words: string } | null {
  if (!expectedGrams || expectedGrams <= 0) return null
  const kg = (g: number) => (g / 1000).toFixed(2)
  const declared = measure(typed)
  if (declared === undefined) return { tone: 'neutral', words: `Expected about ${kg(expectedGrams)} kg from the products' weights.` }
  const variance = Math.abs(declared - expectedGrams) / expectedGrams
  const pct = Math.round(variance * 1000) / 10
  if (variance > 0.2) return { tone: 'danger', words: `Off by ${pct}%: ${kg(declared)} kg against ${kg(expectedGrams)} kg expected. Check the items or the scale.` }
  if (variance > 0.1) return { tone: 'warning', words: `Off by ${pct}%: ${kg(declared)} kg against ${kg(expectedGrams)} kg expected.` }
  return { tone: 'success', words: `Matches: ${kg(declared)} kg against ${kg(expectedGrams)} kg expected (${pct}%).` }
}

// ── Packing ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** The statuses POST …/pack accepts (the state table: DRAFT, READY_TO_PICK, PICKED → PACKED; PACKED again re-weighs). */
export const PACKABLE = ['DRAFT', 'READY_TO_PICK', 'PICKED', 'PACKED'] as const
/** The statuses a split accepts: no label yet (ON_HOLD included). */
export const SPLITTABLE = ['DRAFT', 'READY_TO_PICK', 'PICKED', 'PACKED', 'ON_HOLD'] as const

export function canPack(status: string): boolean {
  return (PACKABLE as readonly string[]).includes(status)
}

export function canSplit(status: string): boolean {
  return (SPLITTABLE as readonly string[]).includes(status)
}

/** Why the shipment cannot be packed at all (its status), or null. */
export function statusBlock(status: string): string | null {
  if (canPack(status)) return null
  if (status === 'ON_HOLD') return 'This shipment is on hold. Release it in Shipments before packing.'
  return `This shipment is ${statusWords(status)}: it can no longer be packed.${status === 'LABEL_PRINTED' ? ' Void the label first to pack it again.' : ''}`
}

export function packHeldReason(o: { status: string; items: readonly PackItem[]; counts: ScanCounts; weight: string; saving: boolean; splitting: boolean; canManage: boolean }): string | undefined {
  if (!o.canManage) return "You need 'Manage outbound' to pack."
  if (o.saving) return 'Working…'
  if (!canPack(o.status)) return statusBlock(o.status) ?? undefined
  if (o.splitting) return 'Finish or cancel the split first.'
  if (o.items.length === 0) return 'This shipment has no items.'
  const left = unitsLeft(o.items, o.counts)
  if (left > 0) return `Scan ${left} more ${left === 1 ? 'unit' : 'units'} first.`
  if (measure(o.weight) === undefined) return 'Enter the weight first.'
  return undefined
}

export interface PackForm { weight: string; length: string; width: string; height: string; notes: string }

/** What POST /fulfillment/shipments/:id/pack gets. No `packedBy`: the API reads the signed-in person (Outbound T3). */
export function packBody(form: PackForm, items: readonly PackItem[]) {
  return {
    weightGrams: measure(form.weight),
    lengthCm: measure(form.length),
    widthCm: measure(form.width),
    heightCm: measure(form.height),
    notes: form.notes.trim() || undefined,
    verifiedSkus: items.map((it) => it.sku),
  }
}

/** Where a packed shipment goes next: Shipments, its order open there in the order popup (the label is the next step). */
export function afterPackHref(orderId: string | null | undefined): string {
  const shipments = outboundHref('shipments')
  return orderId ? orderHref(shipments, orderId) : shipments
}

// ── Split ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A typed move quantity, held between 0 and the line's quantity. */
export function clampMove(text: string, quantity: number): number {
  const n = Math.floor(Number(text))
  return Number.isFinite(n) ? Math.min(Math.max(0, n), quantity) : 0
}

/** The lines to move (only quantities above 0) and how many units that is. Moving every unit is refused: nothing would stay. */
export function splitPlan(items: readonly PackItem[], moves: Readonly<Record<string, number>>): { items: { shipmentItemId: string; quantity: number }[]; units: number; heldReason?: string } {
  const picked = items.map((it) => ({ shipmentItemId: it.id, quantity: Math.min(Math.max(0, moves[it.id] ?? 0), it.quantity) })).filter((m) => m.quantity > 0)
  const units = picked.reduce((n, m) => n + m.quantity, 0)
  const all = items.reduce((n, it) => n + it.quantity, 0)
  const heldReason = units === 0 ? 'Choose how many units move to the new package.' : units >= all ? 'Leave at least one unit in this package.' : undefined
  return { items: picked, units, heldReason }
}

// ── Words ────────────────────────────────────────────────────────────────────────────────────────────────────────

export function shipmentSubtitle(s: Pick<PackShipment, 'id' | 'carrierCode' | 'status' | 'warehouse'>): string {
  return [`Shipment ${s.id.slice(0, 8)}`, s.carrierCode, s.warehouse?.code, statusWords(s.status)].filter(Boolean).join(' · ')
}

/** Money in the shipment's own currency (never a fixed locale's currency). */
export function moneyWords(value: number, currency: string | null | undefined): string {
  const c = currency || 'EUR'
  try {
    return new Intl.NumberFormat('en-GB', { style: 'currency', currency: c }).format(value)
  } catch {
    return `${value.toFixed(2)} ${c}`
  }
}
