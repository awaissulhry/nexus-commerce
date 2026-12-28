/**
 * ISR v2 IN-5 — the shipment window's words and numbers (boards I12 Lines, I12b In transit, I12P phone, I13 Receipts,
 * I19 states). Pure: no React, no fetch; the Node tests read it.
 *
 *   WindowShipment            GET /api/fulfillment/inbound/:id (apps/api services/supply/inbound-shipment.service.ts
 *                             readInboundShipment): the shipment, its lines with their receipts (newest first) and history
 *   windowTab                 the tab in the address: lines | receipts | problems | costs | files | history (an old FBA
 *                             shipment has only lines | history)
 *   headerOf                  title (the supplier's own reference, else the PO), the line under it, the tags
 *   unitsOf                   good / held / failed / scrapped / not here yet, with their share of expected
 *   heroOf                    the ONE next step (DS NextStepHero): one sentence, why, ONE button
 *   milestonesOf              Expected → In transit → Receiving → Quality check → Done (DS MilestoneTracker)
 *   lineNext / costOf / lotOf the Lines table: Next (Done · Decide n · Receive n), unit cost in EUR and in the PO
 *                             currency, lot · expiry
 *   receiptRows / undoOf      the Receipts table and its "Undo last receipt…" (a lower total through the receive route)
 *   conflictWords / refusalWords / loadStateOf   I19: 409 words, refused codes in words, 404 / 403 / failed
 *   receivingSheetHtml        "Print receiving sheet" (client side, no backend)
 */
import { HIDDEN_WORD, isHidden } from '../../../_shared/hidden/hiddenMoney'
import { dayWords, clockWords, whenWords } from '../../_lib/whenWords'
import { moneyWords } from '../../_lib/money'
import type { MilestoneStep } from '@/design-system/components/MilestoneTracker'
import {
  romeDaysBetween, shipmentTitle, shortDay, statusWords, typeTag, trackingView,
  type ArrivalLine, type ArrivalRow, type TagToneName,
} from '../_arrivals/arrivalsModel'
import { receiveLine } from '../_receive/receive-line'

const WHEN = { timeZone: 'Europe/Rome' } as const

// ── The API answer ──

export interface WindowReceipt {
  id: string
  inboundShipmentItemId: string
  quantity: number
  qcStatus: string | null
  qcNotes?: string | null
  notes?: string | null
  stockMovementId?: string | null
  receivedBy?: string | null
  /** The person's name when `receivedBy` is a user id. */
  receivedByName?: string | null
  receivedAt: string
  lotNumber?: string | null
  expiresAt?: string | null
  binCode?: string | null
  /** The save it came from: `<save>:pass`, `<save>:hold`, `<save>:fail`. */
  idempotencyKey?: string | null
}

export interface WindowLine extends ArrivalLine {
  productId?: string | null
  qcStatus?: string | null
  qcNotes?: string | null
  unitCostCents?: number | null
  lotNumber?: string | null
  expiryDate?: string | null
  /** The PO line this line came from; null without a PO. Its price is in the PO's own currency. */
  poLine?: { id: string; quantityOrdered: number; unitCostCents: number | null } | null
  receipts?: WindowReceipt[]
}

export interface WindowHistoryRow {
  id: string
  action: string
  before?: Record<string, unknown> | null
  after?: Record<string, unknown> | null
  source?: string | null
  reason?: string | null
  at: string
  /** The person (the API sends { id, name }; null = Nexus itself or not recorded). */
  by?: { id: string; name: string } | string | null
}

export interface WindowQcDecision {
  id: string
  sku: string
  action: 'passed' | 'scrapped'
  from: 'HELD' | 'FAILED' | 'PASSED' | string
  quantity: number
  reason: string | null
  at: string
  /** The user id, or what an older row kept; `byName` is the person's name when it is an id. */
  by: string | null
  byName?: string | null
}

export interface WindowShipment extends Omit<ArrivalRow, 'items' | 'purchaseOrder'> {
  version: number
  currencyCode?: string | null
  exchangeRate?: string | number | null
  purchaseOrderId?: string | null
  purchaseOrder?: {
    id?: string
    poNumber: string
    currencyCode?: string | null
    supplierId?: string | null
    submittedAt?: string | null
    supplierConfirmedDeliveryDate?: string | null
    supplier?: { id: string; name: string } | null
  } | null
  history?: WindowHistoryRow[]
  /** What Quality check decided after the goods came in, newest first. */
  qcDecisions?: WindowQcDecision[]
  items: WindowLine[]
}

// ── Small words ──

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`
const sum = (lines: readonly WindowLine[], pick: (l: WindowLine) => number | null | undefined) =>
  lines.reduce((n, l) => n + Math.max(0, pick(l) ?? 0), 0)
const isOld = (s: Pick<WindowShipment, 'type'>) => s.type === 'FBA' || s.type === 'TRANSFER'

const ON_THE_WAY = new Set(['DRAFT', 'SUBMITTED', 'IN_TRANSIT'])
const RECEIVING = new Set(['ARRIVED', 'RECEIVING', 'PARTIALLY_RECEIVED'])
const SHUT = new Set(['CLOSED', 'CANCELLED'])

/** A shipment that can still take stock in (the receive route refuses the others). */
export function canReceive(s: Pick<WindowShipment, 'status' | 'type' | 'deletedAt'>): boolean {
  return !s.deletedAt && !isOld(s) && (ON_THE_WAY.has(s.status) || RECEIVING.has(s.status) || s.status === 'RECEIVED')
}

/**
 * Who did it, in words. New rows keep the signed-in person's user id and the read sends the name beside it (IB-6): the
 * person themself reads "You", a user that is gone "A Nexus user"; older rows keep the name that was typed.
 */
export function actorWords(raw: string | null | undefined, meId?: string | null, name?: string | null): string {
  const v = raw?.trim()
  if (!v) return 'Not recorded'
  if (meId && v === meId) return 'You'
  if (name?.trim()) return name.trim()
  if (/^[a-z]+_[0-9a-f]{8}-[0-9a-f-]{20,}$/i.test(v) || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{20,}$/i.test(v) || /^c[a-z0-9]{20,}$/.test(v)) return 'A Nexus user'
  return v
}

// ── Tabs ──

export const WINDOW_TABS = ['lines', 'receipts', 'problems', 'costs', 'files', 'history'] as const
export type WindowTab = (typeof WINDOW_TABS)[number]

/** The tab in the address; anything else opens Lines. An old FBA shipment has only Lines and History. */
export function windowTab(value: string | null | undefined, s?: Pick<WindowShipment, 'type'> | null): WindowTab {
  const v = (value ?? '').trim().toLowerCase()
  const tab = (WINDOW_TABS as readonly string[]).includes(v) ? (v as WindowTab) : 'lines'
  if (s?.type === 'FBA' && tab !== 'lines' && tab !== 'history') return 'lines'
  return tab
}

export function receiptCount(s: WindowShipment): number {
  return s.items.reduce((n, l) => n + (l.receipts?.length ?? 0), 0)
}

// ── Header ──

export interface WindowHeader {
  title: string
  /** "PO-2026-0398 · Dongguan Riders Gear Co. → IT-MAIN · 3 lines · 300 units" */
  subtitle: string
  tags: Array<{ word: string; tone: TagToneName; dot?: boolean }>
  /** The PO number, when the shipment has one ("Open purchase order"). */
  poNumber: string | null
}

/** The supplier's own reference: not the "Expected from PO-…" the PO send writes. */
function ownReference(s: Pick<WindowShipment, 'reference' | 'purchaseOrder'>): string | null {
  const ref = s.reference?.trim()
  const po = s.purchaseOrder?.poNumber
  if (!ref || (po && ref.includes(po))) return null
  return ref
}

export function headerOf(s: WindowShipment, sender: string | null, now: number = Date.now()): WindowHeader {
  const ref = ownReference(s)
  const po = s.purchaseOrder?.poNumber ?? null
  // I12b: the supplier's reference is the name while it is on the way (that is what the carrier and the door show);
  // the PO number then leads the line under it. I12: a shipment with no reference of its own is its PO.
  const title = ref && po ? ref : shipmentTitle(s as unknown as ArrivalRow)
  const parts: string[] = []
  if (ref && po) parts.push(po)
  const who = sender ?? (s.type === 'MANUFACTURING' ? 'Own manufacturing' : null)
  const where = s.warehouse?.code ?? null
  if (who && where) parts.push(`${who} → ${where}`)
  else if (who || where) parts.push((who ?? where) as string)
  const units = sum(s.items, (l) => l.quantityExpected)
  parts.push(`${plural(s.items.length, 'line')} · ${plural(units, 'unit')}`)
  const tags: WindowHeader['tags'] = []
  const type = typeTag(s.type)
  tags.push({ word: type.label, tone: type.tone })
  const st = statusWords(s.status)
  tags.push({ word: st.label, tone: st.tone, dot: true })
  if (s.deletedAt) tags.push({ word: 'In Trash', tone: 'danger' })
  // I18: an old FBA shipment shows only its type and status.
  const arrived = s.type === 'FBA' ? null : arrivalWords(s, now)
  if (arrived) tags.push({ word: arrived, tone: 'neutral' })
  return { title, subtitle: parts.join(' · '), tags, poNumber: po }
}

/** "Arrived 4 d after ETA" · "Arrived on time" · "Arrived 2 d early"; nothing before it arrived. */
export function arrivalWords(s: Pick<WindowShipment, 'arrivedAt' | 'expectedAt'>, _now?: number): string | null {
  if (!s.arrivedAt || !s.expectedAt) return null
  const gap = romeDaysBetween(s.expectedAt, s.arrivedAt) ?? 0
  if (gap > 0) return `Arrived ${gap} d after ETA`
  if (gap < 0) return `Arrived ${-gap} d early`
  return 'Arrived on time'
}

// ── Units ──

export interface UnitsView {
  expected: number
  received: number
  good: number
  held: number
  failed: number
  scrapped: number
  notHere: number
  /** Held + failed: the units a person must still decide. */
  toDecide: number
  /** Over-received units (received past expected). */
  over: number
  pct: (n: number) => string
}

export function unitsOf(s: Pick<WindowShipment, 'items'>): UnitsView {
  const expected = sum(s.items, (l) => l.quantityExpected)
  const received = sum(s.items, (l) => l.quantityReceived)
  const held = sum(s.items, (l) => l.quantityHeld)
  const failed = sum(s.items, (l) => l.quantityFailed)
  const scrapped = sum(s.items, (l) => l.quantityScrapped)
  const good = Math.max(0, received - held - failed - scrapped)
  const notHere = sum(s.items, (l) => Math.max(0, l.quantityExpected - l.quantityReceived))
  const over = Math.max(0, received - expected)
  const base = Math.max(expected, received, 1)
  return {
    expected, received, good, held, failed, scrapped, notHere, toDecide: held + failed, over,
    pct: (n: number) => `${Math.round((n / base) * 100)} %`,
  }
}

/** One line's split: good / held / failed / scrapped, and what is not here yet. */
export function lineUnits(l: WindowLine): { good: number; held: number; failed: number; scrapped: number; notHere: number } {
  const held = Math.max(0, l.quantityHeld ?? 0)
  const failed = Math.max(0, l.quantityFailed ?? 0)
  const scrapped = Math.max(0, l.quantityScrapped ?? 0)
  return {
    good: Math.max(0, l.quantityReceived - held - failed - scrapped), held, failed, scrapped,
    notHere: Math.max(0, l.quantityExpected - l.quantityReceived),
  }
}

// ── The next step (hero) ──

export type HeroAction =
  | { kind: 'qc'; label: string }
  | { kind: 'arrive'; label: string }
  /** A draft made here, without a purchase order: its units count as expected from this press on. */
  | { kind: 'expect'; label: string }
  | { kind: 'receive'; label: string }

export interface WindowHero {
  tone: 'neutral' | 'info' | 'success' | 'warning' | 'danger'
  icon: 'alert' | 'pause' | 'go' | 'ok'
  title: string
  desc: string
  action: HeroAction | null
}

export function heroOf(s: WindowShipment, now: number = Date.now()): WindowHero {
  const u = unitsOf(s)
  if (s.deletedAt) return { tone: 'neutral', icon: 'pause', title: 'In Trash', desc: 'Restore it in Arrivals › Trash first; nothing can be received while it is there.', action: null }
  if (s.type === 'FBA') return { tone: 'neutral', icon: 'pause', title: 'Old FBA shipment: read only', desc: 'Sends to Amazon now live in Outbound.', action: null }
  if (s.type === 'TRANSFER') return { tone: 'neutral', icon: 'pause', title: 'Old transfer: read only', desc: 'It is a Stock transfer order now.', action: null }
  if (s.status === 'CANCELLED') return { tone: 'neutral', icon: 'pause', title: 'Cancelled', desc: `Nothing more comes in on it. ${u.received ? `${plural(u.received, 'unit')} were received before.` : 'Nothing was received.'}`, action: null }
  const decide = u.toDecide > 0
    ? { kind: 'qc' as const, label: `Decide ${u.toDecide} in Quality check` }
    : null
  if (ON_THE_WAY.has(s.status)) {
    const eta = s.expectedAt
    const late = eta ? -(romeDaysBetween(now, eta) ?? 0) : 0
    const carrier = trackingView(s).carrier
    const where = s.status === 'IN_TRANSIT' ? (carrier ? `in transit with ${carrier}` : 'in transit') : s.status === 'DRAFT' ? 'a draft' : 'expected'
    const confirmed = s.purchaseOrder?.supplierConfirmedDeliveryDate
    const etaWords = eta
      ? `${confirmed ? 'The supplier confirmed' : 'ETA'} ${dayWords(eta, { ...WHEN, now })}.`
      : 'No ETA yet.'
    const tail = 'When it is at the door, mark it arrived or just start receiving.'
    if (s.status === 'DRAFT' && !s.purchaseOrder) {
      return { tone: 'info', icon: 'go', title: 'Draft: its units are not expected yet', desc: 'Check the lines. Then mark it as expected: its units show as coming in.', action: { kind: 'expect', label: 'Mark as expected' } }
    }
    if (s.status === 'DRAFT') {
      return { tone: 'neutral', icon: 'pause', title: 'Draft: not sent to the supplier yet', desc: 'Send its purchase order; then its units are expected here.', action: null }
    }
    if (late > 0) {
      return { tone: 'danger', icon: 'alert', title: `${plural(late, 'day')} late · ${where}`, desc: `${etaWords} ${tail}`, action: { kind: 'arrive', label: 'Mark arrived' } }
    }
    const when = eta ? (late === 0 ? 'today' : dayWords(eta, { ...WHEN, now })) : null
    return {
      tone: 'info', icon: 'go', title: `${where[0].toUpperCase()}${where.slice(1)}${when ? ` · due ${when}` : ''}`,
      desc: `${etaWords} ${tail}`, action: { kind: 'arrive', label: 'Mark arrived' },
    }
  }
  const since = s.arrivedAt ? ` since ${shortDay(s.arrivedAt, now)}` : ''
  const got = `Received ${u.received} of ${u.expected}${since}.`
  if (RECEIVING.has(s.status) || s.status === 'RECEIVED') {
    if (decide && u.notHere > 0) {
      return {
        tone: 'warning', icon: 'alert', title: `${plural(u.toDecide, 'unit')} ${u.toDecide === 1 ? 'waits' : 'wait'} for a quality decision · ${plural(u.notHere, 'unit')} not here yet`,
        desc: `${got} Pass or scrap the held and failed units; then receive the rest or close it short.`, action: decide,
      }
    }
    if (decide) {
      return { tone: 'warning', icon: 'alert', title: `${plural(u.toDecide, 'unit')} ${u.toDecide === 1 ? 'waits' : 'wait'} for a quality decision`, desc: `${got} Pass or scrap the held and failed units.`, action: decide }
    }
    if (u.received === 0) {
      return { tone: 'info', icon: 'go', title: 'At the door · nothing counted yet', desc: `${plural(u.expected, 'unit')} on ${plural(s.items.length, 'line')}. Count them in.`, action: { kind: 'receive', label: 'Receive' } }
    }
    if (u.notHere > 0) {
      return { tone: 'info', icon: 'go', title: `${plural(u.notHere, 'unit')} not here yet`, desc: `${got} Receive the rest or close it short.`, action: { kind: 'receive', label: 'Receive' } }
    }
    return { tone: 'success', icon: 'ok', title: 'Everything is here', desc: `${got} Every unit is counted and decided.`, action: null }
  }
  // RECONCILED, CLOSED
  if (decide) return { tone: 'warning', icon: 'alert', title: `${plural(u.toDecide, 'unit')} still ${u.toDecide === 1 ? 'waits' : 'wait'} for a quality decision`, desc: got, action: decide }
  const short = Math.max(0, u.expected - u.received)
  return {
    tone: 'success', icon: 'ok', title: s.status === 'CLOSED' ? (short ? `Closed short · ${plural(short, 'unit')} never came` : 'Closed') : statusWords(s.status).label,
    desc: got, action: null,
  }
}

// ── Milestones ──

/** When the history says the shipment reached `status` (the newest such row). */
function reachedAt(s: WindowShipment, status: string): string | null {
  const row = (s.history ?? []).find((h) => h.action === 'status' && (h.after as { status?: string } | null)?.status === status)
  return row?.at ?? null
}

const ORDER = ['DRAFT', 'SUBMITTED', 'IN_TRANSIT', 'ARRIVED', 'RECEIVING', 'PARTIALLY_RECEIVED', 'RECEIVED', 'RECONCILED', 'CLOSED']

export function milestonesOf(s: WindowShipment, now: number = Date.now()): MilestoneStep[] {
  const u = unitsOf(s)
  const at = ORDER.indexOf(s.status)
  const past = (status: string) => at > ORDER.indexOf(status)
  const day = (x: string | null | undefined) => (x ? shortDay(x, now).replace(/^\w/, (c) => c.toUpperCase()) : null)
  const sent = s.purchaseOrder?.submittedAt ?? reachedAt(s, 'SUBMITTED') ?? s.createdAt ?? null
  const shipped = reachedAt(s, 'IN_TRANSIT')
  const carrier = trackingView(s).carrier
  const lateDays = s.expectedAt && ON_THE_WAY.has(s.status) ? -(romeDaysBetween(now, s.expectedAt) ?? 0) : 0
  const receiving = RECEIVING.has(s.status)
  const shut = SHUT.has(s.status) || s.status === 'RECONCILED' || s.status === 'RECEIVED'

  const expected: MilestoneStep = {
    id: 'expected', label: 'Expected', state: s.status === 'DRAFT' || s.status === 'SUBMITTED' ? 'current' : 'done',
    note: s.status === 'DRAFT' ? (s.purchaseOrder ? 'Draft: PO not sent' : 'Draft') : sent ? `${s.purchaseOrder ? 'PO sent' : 'Created'} ${day(sent)}` : null,
  }
  const transit: MilestoneStep = {
    id: 'transit', label: 'In transit',
    state: s.status === 'IN_TRANSIT' ? 'current' : past('IN_TRANSIT') ? 'done' : 'todo',
    note: shipped
      ? `Shipped ${day(shipped)}${carrier ? ` · ${carrier}` : ''}`
      : past('IN_TRANSIT') ? 'Not marked' : null,
    since: s.status === 'IN_TRANSIT' && shipped ? `${Math.max(0, romeDaysBetween(shipped, now) ?? 0)} d` : null,
    late: lateDays > 0 && s.status === 'IN_TRANSIT' ? `${lateDays} d past ETA` : null,
  }
  const arrivedNote = s.arrivedAt ? `Arrived ${day(s.arrivedAt)} ${clockWords(s.arrivedAt, WHEN)}` : null
  const receive: MilestoneStep = {
    id: 'receiving', label: 'Receiving',
    state: receiving ? 'current' : shut ? 'done' : 'todo',
    // I12: "Arrived 9 Dec 09:31" over "56 of 60 · 5 d" (the count and the days in this step on one line).
    note: receiving || shut
      ? [arrivedNote, [`${u.received} of ${u.expected}`, receiving && s.arrivedAt ? `${Math.max(0, romeDaysBetween(s.arrivedAt, now) ?? 0)} d` : null].filter(Boolean).join(' · ')].filter(Boolean).join('\n')
      : s.expectedAt ? `ETA ${dayWords(s.expectedAt, { ...WHEN, now })}` : null,
  }
  const qc: MilestoneStep = {
    id: 'qc', label: 'Quality check',
    state: u.toDecide > 0 && (shut || (receiving && u.notHere === 0)) ? 'current' : u.toDecide === 0 && shut ? 'done' : 'todo',
    note: u.toDecide > 0 ? `${plural(u.toDecide, 'unit')} to decide` : null,
  }
  const done: MilestoneStep = {
    id: 'done', label: 'Done',
    state: shut && u.toDecide === 0 ? 'done' : 'todo',
    note: s.status === 'CANCELLED' ? 'Cancelled' : s.closedAt ? `Closed ${day(s.closedAt)}` : 'Received or closed short',
  }
  return [expected, transit, receive, qc, done]
}

// ── Lines ──

export type LineNext = { kind: 'done' } | { kind: 'decide'; n: number } | { kind: 'receive'; n: number } | { kind: 'none' }

/** The Next column: Decide n (held + failed, in Quality check) · Receive n (not here yet) · Done. */
export function lineNext(l: WindowLine, receivable = true): LineNext {
  const u = lineUnits(l)
  if (u.held + u.failed > 0) return { kind: 'decide', n: u.held + u.failed }
  if (u.notHere > 0) return receivable ? { kind: 'receive', n: u.notHere } : { kind: 'none' }
  return l.quantityReceived > 0 ? { kind: 'done' } : { kind: 'none' }
}

export interface CostView {
  /** "€42.50" (EUR), or the PO currency's amount when there is no rate. */
  main: string
  /** "($46.15)" in the PO currency, beside an EUR amount. */
  original: string | null
  /** "PO in USD · rate 0.9210". */
  note: string | null
}

/** The unit cost: lines are costed in the shipment currency; EUR at the shipment rate (B: "€42.50 ($46.15)"). */
export function costOf(l: Pick<WindowLine, 'unitCostCents'>, s: Pick<WindowShipment, 'currencyCode' | 'exchangeRate'>): CostView {
  if (isHidden(l.unitCostCents)) return { main: HIDDEN_WORD, original: null, note: null }
  if (l.unitCostCents === null) return { main: 'No cost', original: null, note: null }
  const cur = (s.currencyCode || 'EUR').toUpperCase()
  const own = moneyWords(l.unitCostCents / 100, cur)
  if (cur === 'EUR') return { main: own, original: null, note: null }
  const rate = s.exchangeRate == null || s.exchangeRate === '' ? null : Number(s.exchangeRate)
  if (rate == null || !Number.isFinite(rate) || rate <= 0) return { main: own, original: null, note: `PO in ${cur} · no rate` }
  return { main: moneyWords((l.unitCostCents * rate) / 100, 'EUR'), original: `(${own})`, note: `PO in ${cur} · rate ${rate.toFixed(4)}` }
}

/** "L26-1107" over "No expiry" / "Expires 31 Dec 2031"; no lot → null over "No lot yet". */
export function lotOf(l: Pick<WindowLine, 'lotNumber' | 'expiryDate'>): { lot: string | null; expiry: string } {
  const lot = l.lotNumber?.trim() || null
  if (!lot) return { lot: null, expiry: 'No lot yet' }
  return { lot, expiry: l.expiryDate ? `Expires ${fullDay(l.expiryDate)}` : 'No expiry' }
}

/** "31 Dec 2031" (the year always: an expiry is years away). */
function fullDay(at: string): string {
  const d = dayWords(at, { ...WHEN, now: 0 })
  return d.replace(/^\w{3} /, '')
}

/** "GALE Touring Jacket", else the SKU. */
export function lineTitle(l: Pick<WindowLine, 'sku' | 'product'>): string {
  return l.product?.title?.trim() || l.sku
}

// ── Receipts ──

export type QcBucket = 'good' | 'held' | 'failed' | 'correction'

export interface ReceiptRow {
  id: string
  itemId: string
  when: string
  who: string
  sku: string
  title: string
  variant: string | null
  photo: string | null
  qty: string
  bucket: QcBucket
  qc: { word: string; tone: TagToneName }
  lot: string | null
  bin: string
  /** The stock movement of good units; held / failed units have none until they are released. */
  movement: { kind: 'link'; id: string } | { kind: 'words'; words: string }
  note: string
}

const QC_TAG: Record<QcBucket, { word: string; tone: TagToneName }> = {
  good: { word: 'Good', tone: 'success' },
  held: { word: 'Held', tone: 'warning' },
  failed: { word: 'Failed', tone: 'danger' },
  correction: { word: 'Undone', tone: 'neutral' },
}

function bucketOf(r: Pick<WindowReceipt, 'qcStatus' | 'quantity'>): QcBucket {
  if (r.quantity < 0) return 'correction'
  const qc = (r.qcStatus ?? '').toUpperCase()
  if (qc === 'HOLD') return 'held'
  if (qc === 'FAIL') return 'failed'
  return 'good'
}

/** Every receipt of the shipment, newest first (same time: the later id first). */
export function sortedReceipts(s: WindowShipment): Array<{ r: WindowReceipt; line: WindowLine }> {
  return s.items
    .flatMap((line) => (line.receipts ?? []).map((r) => ({ r, line })))
    .sort((a, b) => Date.parse(b.r.receivedAt) - Date.parse(a.r.receivedAt) || b.r.id.localeCompare(a.r.id))
}

export function receiptRows(s: WindowShipment, now: number = Date.now()): ReceiptRow[] {
  return sortedReceipts(s).map(({ r, line }) => {
    const bucket = bucketOf(r)
    const note = (r.qcNotes || r.notes || '').trim()
    return {
      id: r.id,
      itemId: line.id,
      when: whenWords(r.receivedAt, { ...WHEN, now }).replace(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) /, ''),
      who: actorWords(r.receivedBy, null, r.receivedByName),
      sku: line.sku,
      title: lineTitle(line),
      variant: line.product?.variant ?? null,
      photo: line.product?.thumbnailUrl ?? null,
      qty: r.quantity > 0 ? `+${r.quantity}` : String(r.quantity),
      bucket,
      qc: QC_TAG[bucket],
      lot: r.lotNumber?.trim() || null,
      bin: r.binCode?.trim() || '—',
      movement: r.stockMovementId
        ? { kind: 'link', id: r.stockMovementId }
        : { kind: 'words', words: bucket === 'held' || bucket === 'failed' ? 'Not in stock' : '—' },
      note: note || '—',
    }
  })
}

export interface UndoView {
  /** The newest receipt. */
  receipt: WindowReceipt
  /** Everything its save booked on this line: good, held, failed. One press undoes them all. */
  parts: WindowReceipt[]
  line: WindowLine
  /** Why it cannot be undone here; null = it can. */
  held: string | null
  /** The line's received total after the undo. */
  after: number
  /** "Today 10:41 · Luca Bianchi · GALE-JKT-BLK-XL +6 good". */
  words: string
}

const UNDO_ORDER: Record<QcBucket, number> = { good: 0, held: 1, failed: 2, correction: 3 }
/** `rcv-1:hold` → `rcv-1`: the save a receipt belongs to; null without a key of a split save. */
const saveOf = (r: WindowReceipt): string | null => /^(.+):(?:pass|hold|fail)$/.exec(r.idempotencyKey ?? '')?.[1] ?? null

/** `undo:r7` → `r7`: the receipt this correction took back; null for any other row. */
const takesBack = (r: WindowReceipt): string | null => /^undo:(.+)$/.exec(r.idempotencyKey ?? '')?.[1] ?? null

/**
 * "Undo last receipt…": the newest save that still stands (one receipt, or its good, held and failed parts), booked back as a
 * lower total through the same receive route (409-safe). A save already taken back and its correction are passed over, so
 * two wrong saves can both be undone, the newest first.
 */
export function undoOf(s: WindowShipment, now: number = Date.now()): UndoView | null {
  const rows = sortedReceipts(s)
  const undone = new Set(rows.map((x) => takesBack(x.r)).filter((id): id is string => id !== null && rows.some((x) => x.r.id === id)))
  const all = rows.filter((x) => !undone.has(x.r.id) && !undone.has(takesBack(x.r) ?? ''))
  const last = all[0]
  if (!last) return null
  const { r, line } = last
  const bucket = bucketOf(r)
  const save = saveOf(r)
  const parts = bucket === 'correction' ? [r] : all
    .filter((x) => x.line.id === line.id && x.r.quantity > 0 && (x.r.id === r.id || (save ? saveOf(x.r) === save : x.r.receivedAt === r.receivedAt)))
    .map((x) => x.r).sort((a, b) => UNDO_ORDER[bucketOf(a)] - UNDO_ORDER[bucketOf(b)])
  const unitsIn = (b: QcBucket) => parts.reduce((n, p) => n + (bucketOf(p) === b ? p.quantity : 0), 0)
  const after = Math.max(0, line.quantityReceived - parts.reduce((n, p) => n + p.quantity, 0))
  const words = `${whenWords(r.receivedAt, { ...WHEN, now })} · ${actorWords(r.receivedBy, null, r.receivedByName)} · ${line.sku} ${r.quantity > 0 ? '+' : ''}${parts.map((p) => `${p.quantity} ${QC_TAG[bucketOf(p)].word.toLowerCase()}`).join(' · ')}`
  let held: string | null = null
  if (!canReceive(s)) held = s.deletedAt ? 'In Trash. Restore it first.' : "Closed shipments can't be changed."
  else if (bucket === 'correction') held = 'The last receipt is already a correction.'
  else if ((line.quantityHeld ?? 0) < unitsIn('held')) held = `Only ${line.quantityHeld ?? 0} of these units are still held: decide them in Quality check.`
  else if ((line.quantityFailed ?? 0) < unitsIn('failed')) held = `Only ${line.quantityFailed ?? 0} of these units are still failed: decide them in Quality check.`
  return { receipt: r, parts, line, held, after, words }
}

/**
 * The receive body of an undo: the line back to its total before the save, from the total the screen saw. A split save
 * goes back part by part, each a running total under the one before. Good goes first: it is the only part the server can
 * refuse (the units left the shelf), and then nothing of the save is undone.
 */
export function undoBody(u: UndoView): { items: Array<Record<string, unknown>> } {
  let at = u.line.quantityReceived
  return {
    items: u.parts.map((part) => {
      const seen = at
      at = Math.max(0, at - part.quantity)
      return {
        ...receiveLine(u.line.id, seen, at),
        qcStatus: part.qcStatus ?? 'PASS',
        idempotencyKey: `undo:${part.id}`,
        notes: `Undo of the receipt of ${whenWords(part.receivedAt, WHEN)}`,
      }
    }),
  }
}

// ── I19: states and refusals ──

export type LoadState = 'not-found' | 'no-access' | 'failed'

export function loadStateOf(status: number | null): LoadState {
  if (status === 404) return 'not-found'
  if (status === 401 || status === 403) return 'no-access'
  return 'failed'
}

export const NOT_FOUND_WORDS = { title: 'This shipment is not here', hint: 'It may be in Trash, or the link is old.' }
export const NO_ACCESS_WORDS = { title: "You can't open this shipment", hint: 'It needs the "Manage inbound" right.' }

/** The refused codes in words (I19), the code kept for support; an unknown code → the server's own sentence. */
export const REFUSAL_WORDS: Record<string, string> = {
  IN_BIN: 'In Trash. Restore it first.',
  FBA_MOVED: 'Old FBA shipment: read only. Sends to Amazon live in Outbound now.',
  NOT_EDITABLE: "Closed shipments can't be edited.",
  NOTHING_RECEIVED: 'Nothing was received. Cancel it instead.',
}

// ── The window's notes: one flash and one conflict, and what clears them ─────────────────────────────────────
export type WindowFlash = { tone: 'success' | 'info' | 'warning' | 'danger'; title: string; desc?: string }
export interface WindowNotes { flash: WindowFlash | null; conflict: string | null }
export const NO_NOTES: WindowNotes = { flash: null, conflict: null }
export type NotesEvent =
  | { type: 'write' }                      // a write starts: the last answer no longer stands
  | { type: 'conflict'; sentence: string } // a 409: the server's sentence, no older note beside it
  | { type: 'flash'; flash: WindowFlash }
  | { type: 'dismiss' }
  | { type: 'reload' }                     // "Load the new numbers": fresh numbers, nothing old said over them
  | { type: 'reset' }                      // another shipment

export function notesOn(n: WindowNotes, e: NotesEvent): WindowNotes {
  switch (e.type) {
    case 'write': case 'reload': case 'reset': return NO_NOTES
    case 'conflict': return { flash: null, conflict: e.sentence }
    case 'flash': return { ...n, flash: e.flash }
    case 'dismiss': return { ...n, flash: null }
  }
}

/** How a pencil save ended. A saved or stale (409) edit closes the cell: after a 409 the banner asks for the
 *  new numbers, and a draft typed over the old ones must not stay open over them. A refusal keeps the draft. */
export type ExpectedEditOutcome = 'saved' | 'conflict' | 'refused'
export function expectedEditCloses(outcome: ExpectedEditOutcome): boolean {
  return outcome !== 'refused'
}

export function refusalWords(body: { code?: unknown; error?: unknown } | null, status: number): string {
  const code = typeof body?.code === 'string' ? body.code : null
  const error = typeof body?.error === 'string' && body.error.trim() ? body.error.trim() : null
  if (code === 'QC_OPEN' && error) return error
  if (code && REFUSAL_WORDS[code]) return REFUSAL_WORDS[code]
  return error ?? `Nexus answered ${status}.`
}

/**
 * A receive answered 409 because lines moved (another receiver, another tab): "GALE-JKT-BLK-XL now shows 6 received.
 * Nothing was booked for it; the other lines were booked." (I19, Addendum 1). Other 409s keep the server's sentence.
 */
export function conflictWords(body: unknown, asked: number): string | null {
  const b = body as { conflicts?: Array<{ sku?: string; quantityReceived?: number }>; error?: string } | null
  const conflicts = Array.isArray(b?.conflicts) ? b.conflicts : []
  if (!conflicts.length) return typeof b?.error === 'string' && b.error.trim() ? b.error.trim() : null
  const moved = conflicts.map((c) => `${c.sku ?? 'A line'} now shows ${c.quantityReceived ?? '?'} received`).join(', ')
  const one = conflicts.length === 1
  const others = asked > conflicts.length ? '; the other lines were booked' : ''
  return `${moved}. Nothing was booked for ${one ? 'it' : 'them'}${others}.`
}

/** "Luca Bianchi received 6 × GALE-JKT-BLK-XL at 10:41": a receipt that came in while the window was open. */
export function liveReceiptWords(before: WindowShipment, after: WindowShipment): string | null {
  const seen = new Set(sortedReceipts(before).map((x) => x.r.id))
  const fresh = sortedReceipts(after).find((x) => !seen.has(x.r.id))
  if (!fresh) return null
  const who = fresh.r.receivedBy?.trim() ? actorWords(fresh.r.receivedBy, null, fresh.r.receivedByName) : 'Someone'
  const verb = fresh.r.quantity < 0 ? `took back ${-fresh.r.quantity}` : `received ${fresh.r.quantity}`
  return `${who} ${verb} × ${fresh.line.sku} at ${clockWords(fresh.r.receivedAt, WHEN)}`
}

// ── Print receiving sheet ──

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string))

/** A plain printable page: the shipment, then one row per line with an empty box to count into. */
export function receivingSheetHtml(s: WindowShipment, header: WindowHeader, now: number = Date.now()): string {
  const rows = s.items.map((l) => {
    const lot = lotOf(l)
    return `<tr><td>${esc(lineTitle(l))}<br><small>${esc(l.sku)}${l.product?.variant ? ` · ${esc(l.product.variant)}` : ''}</small></td>`
      + `<td class="n">${l.quantityExpected}</td><td class="n">${l.quantityReceived}</td><td>${esc(lot.lot ?? '')}</td><td class="box"></td></tr>`
  }).join('')
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Receiving sheet · ${esc(header.title)}</title>`
    + '<style>body{font:13px system-ui,sans-serif;margin:24px}h1{font-size:18px;margin:0}p{margin:4px 0 16px;color:#444}'
    + 'table{border-collapse:collapse;width:100%}th,td{border:1px solid #999;padding:6px 8px;text-align:left;vertical-align:top}'
    // The paper is named: without it the browser takes the size it had last (Letter).
    + '.n{text-align:right}.box{width:90px}small{color:#555}@page{size:A4;margin:14mm}@media print{body{margin:0}}</style></head><body>'
    + `<h1>Receiving sheet · ${esc(header.title)}</h1><p>${esc(header.subtitle)} · printed ${esc(whenWords(now, { ...WHEN, now }))}</p>`
    + '<table><thead><tr><th>Product</th><th class="n">Expected</th><th class="n">Received</th><th>Lot</th><th>Counted</th></tr></thead>'
    + `<tbody>${rows}</tbody></table></body></html>`
}
