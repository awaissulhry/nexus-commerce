/**
 * ISR v2 IN-9 — Close short (boards I25CloseShort canonical, I25CloseShortRefused, I42CloseShort; ruling L3: ONE dialog,
 * opened from the Receive desk, its Done summary (I43), the shipment window footer and Cancel's "Close it short instead").
 *
 * The route: POST /fulfillment/inbound/:id/close { expectedVersion, reason } (inbound.service closeShipment). In one
 * transaction it refuses VERSION_MOVED (another version than the screen showed), NOTHING_RECEIVED (cancel instead),
 * QC_OPEN (held or failed units not decided; with the lines), a status it cannot close from; else it closes the missing
 * units on each PO line, files ONE Short shipped problem per short line (a line that has one keeps it) and closes the
 * shipment. Pure here: what the dialog says before the tap and the body it sends.
 */
import { HIDDEN_WORD, isHidden } from '../../../_shared/hidden/hiddenMoney'
import { centsWords } from '../../_lib/money'
import { shipmentTitle } from '../_arrivals/arrivalsModel'
import type { ArrivalRow } from '../_arrivals/arrivalsModel'
import { moneyPair, toEuroCents } from '../_window/problemsModel'
import type { WindowLine, WindowShipment } from '../_window/windowModel'

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`

type Problem = { reasonCode?: string | null }
type CloseLine = WindowLine & { discrepancies?: Problem[] }

/** The statuses the route closes from (inbound.service CLOSABLE_STATUSES). */
const CLOSABLE = new Set(['RECEIVED', 'RECONCILED', 'PARTIALLY_RECEIVED', 'RECEIVING'])

export const CLOSE_REASONS = [
  'Supplier sent less',
  'Supplier cancelled the rest',
  'Damaged in transit, not resent',
  'Lost by the carrier',
  'No longer needed',
  'Other',
] as const

export interface ShortLine {
  id: string
  sku: string
  title: string
  variant: string | null
  received: number
  expected: number
  short: number
  /** "€42.50" + "($46.15)" — the unit cost, euro first. */
  unit: { main: string; original: string | null }
  /** "€85.00" — short × unit cost in euros; null when the line has no cost or the shipment no rate; NaN when it is kept back. */
  atStakeCents: number | null
  /** The line already has a Short shipped problem: kept, not doubled. */
  hasProblem: boolean
}

export interface QcWait { sku: string; held: number; failed: number }

export interface ClosePlan {
  name: string
  received: number
  expected: number
  lines: ShortLine[]
  shortUnits: number
  atStakeCents: number
  /** Short lines without a price (their € is not in the total). */
  unpriced: number
  /** Problems the close files (short lines without one yet). */
  newProblems: number
  /** A refusal known before the tap (same words as the route's), or null. */
  refusal: CloseRefusal | null
}

export type CloseRefusal =
  | { code: 'QC_OPEN'; title: string; text: string; more: string; lines: QcWait[] }
  | { code: 'NOTHING_RECEIVED'; title: string; text: string }
  | { code: 'VERSION_MOVED'; title: string; text: string }
  | { code: 'NOT_CLOSABLE'; title: string; text: string }
  | { code: 'OTHER'; title: string; text: string }

const lineTitle = (l: WindowLine) => l.product?.title?.trim() || l.sku

/** "GALE-JKT-BLK-M (3 on hold), GALE-JKT-BLK-L (2 on hold, 1 failed)". */
export function qcWaitWords(lines: readonly QcWait[]): string {
  return lines.map((l) => {
    const parts = [l.held > 0 ? `${l.held} on hold` : null, l.failed > 0 ? `${l.failed} failed` : null].filter(Boolean)
    return `${l.sku} (${parts.join(', ')})`
  }).join(', ')
}

export function qcRefusal(lines: readonly QcWait[]): CloseRefusal {
  const held = lines.reduce((n, l) => n + l.held, 0)
  const failed = lines.reduce((n, l) => n + l.failed, 0)
  const units = [held > 0 ? `${held} on hold` : null, failed > 0 ? `${failed} failed` : null].filter(Boolean).join(', ')
  return {
    code: 'QC_OPEN',
    title: 'It cannot close yet',
    text: `Decide the units in Quality check first: ${qcWaitWords(lines)}.`,
    more: `The ${plural(held + failed, 'unit')} in Quality check (${units}) must be passed or scrapped first, then Close short works. Nothing was changed.`,
    lines: [...lines],
  }
}

export const NOTHING_RECEIVED: CloseRefusal = { code: 'NOTHING_RECEIVED', title: 'It cannot close', text: 'Nothing was received on this shipment. Cancel it instead.' }
export const VERSION_MOVED: CloseRefusal = { code: 'VERSION_MOVED', title: 'It changed meanwhile', text: 'The shipment changed since you opened it. Load the new numbers and look again; nothing was closed.' }

/** The dialog's facts for the shipment as read (the version it sends is this read's). */
export function closePlanOf(s: WindowShipment): ClosePlan {
  const items = s.items as CloseLine[]
  const name = shipmentTitle(s as unknown as ArrivalRow)
  const received = items.reduce((n, l) => n + Math.max(0, l.quantityReceived), 0)
  const expected = items.reduce((n, l) => n + Math.max(0, l.quantityExpected), 0)
  const lines: ShortLine[] = items.filter((l) => l.quantityExpected > l.quantityReceived).map((l) => {
    const short = l.quantityExpected - l.quantityReceived
    const own = l.unitCostCents == null ? null : l.unitCostCents * short
    const hidden = isHidden(l.unitCostCents)
    return {
      id: l.id, sku: l.sku, title: lineTitle(l), variant: l.product?.variant ?? null, received: l.quantityReceived, expected: l.quantityExpected, short,
      unit: hidden ? { main: HIDDEN_WORD, original: null } : moneyPair(l.unitCostCents ?? null, s),
      atStakeCents: hidden ? NaN : own == null ? null : toEuroCents(own, s),
      hasProblem: (l.discrepancies ?? []).some((d) => d.reasonCode === 'SHORT_SHIP'),
    }
  })
  const qc: QcWait[] = items
    .map((l) => ({ sku: l.sku, held: Math.max(0, l.quantityHeld ?? 0), failed: Math.max(0, l.quantityFailed ?? 0) }))
    .filter((l) => l.held + l.failed > 0)
  let refusal: CloseRefusal | null = null
  if (s.deletedAt) refusal = { code: 'NOT_CLOSABLE', title: 'It cannot close', text: 'In Trash. Restore it first.' }
  else if (s.status === 'CLOSED' || s.status === 'CANCELLED') refusal = { code: 'NOT_CLOSABLE', title: 'It cannot close', text: `It is ${s.status === 'CLOSED' ? 'closed' : 'cancelled'} already.` }
  else if (received === 0) refusal = NOTHING_RECEIVED
  else if (qc.length) refusal = qcRefusal(qc)
  else if (!CLOSABLE.has(s.status)) refusal = { code: 'NOT_CLOSABLE', title: 'It cannot close yet', text: 'Count something in first: Close short runs once receiving has started.' }
  return {
    name, received, expected, lines,
    shortUnits: lines.reduce((n, l) => n + l.short, 0),
    atStakeCents: lines.reduce((n, l) => n + (l.atStakeCents ?? 0), 0),
    unpriced: lines.filter((l) => l.atStakeCents == null).length,
    newProblems: lines.filter((l) => !l.hasProblem).length,
    refusal,
  }
}

export function closeTitle(p: Pick<ClosePlan, 'name' | 'shortUnits'>): string {
  return p.shortUnits > 0 ? `Close ${p.name} short?` : `Close ${p.name}?`
}

/** "56 of 60 units came in. 4 units on 2 lines will not come." */
export function closeSubtitle(p: ClosePlan): string {
  if (p.refusal) return 'Checked before anything moves.'
  const came = `${p.received} of ${plural(p.expected, 'unit')} came in.`
  if (p.shortUnits === 0) return `${came} Nothing is short.`
  return `${came} ${plural(p.shortUnits, 'unit')} on ${plural(p.lines.length, 'line')} will not come.`
}

/** The "What happens" list, said before the tap. */
export function whatHappens(p: ClosePlan): string[] {
  const out: string[] = []
  if (p.lines.length) {
    const kept = p.lines.filter((l) => l.hasProblem)
    const filed = p.newProblems > 0
      ? `One Short shipped problem per short line (${p.newProblems}), with the money at stake, in Problems.`
      : 'No new problem: every short line has its Short shipped problem already.'
    const keptWords = kept.length && p.newProblems > 0
      ? ` ${kept.length === 1 ? `The ${kept[0].sku} line already has one` : `${kept.length} lines already have one`}: it is kept, not doubled.`
      : ''
    out.push(filed + keptWords)
    out.push(`The PO lines close the missing ${plural(p.shortUnits, 'unit')}, so Replenishment stops waiting for them.`)
  }
  out.push('The shipment closes. Checked against the version you see: if someone changed it meanwhile, nothing happens and you are told.')
  return out
}

export function totalWords(p: ClosePlan): string {
  if (Number.isNaN(p.atStakeCents)) return HIDDEN_WORD
  const money = centsWords(p.atStakeCents, 'EUR')
  return p.unpriced ? `${money} + ${plural(p.unpriced, 'line')} not priced` : money
}

export function closeButtonWords(p: Pick<ClosePlan, 'shortUnits'>): string {
  return p.shortUnits > 0 ? `Close short · ${plural(p.shortUnits, 'unit')}` : 'Close the shipment'
}

/** The body: the version this read showed, the reason and the note in one text (the route keeps 500 characters). */
export function closeBody(version: number, reason: string, note: string): { expectedVersion: number; reason: string } {
  const n = note.trim()
  return { expectedVersion: version, reason: (n ? `${reason} — ${n}` : reason).slice(0, 500) }
}

/** The route's refusal in words (I25 refused): the same three as before the tap, or the server's sentence. */
export function closeRefusalOf(body: { code?: unknown; error?: unknown; lines?: unknown; [k: string]: unknown } | null, status: number): CloseRefusal {
  const code = typeof body?.code === 'string' ? body.code : null
  const error = typeof body?.error === 'string' && body.error.trim() ? body.error.trim() : null
  if (code === 'QC_OPEN') {
    const lines = Array.isArray(body?.lines) ? (body.lines as Array<{ sku?: unknown; held?: unknown; failed?: unknown }>).flatMap((l) =>
      typeof l?.sku === 'string' ? [{ sku: l.sku, held: Number(l.held) || 0, failed: Number(l.failed) || 0 }] : []) : []
    return lines.length ? qcRefusal(lines) : { code: 'QC_OPEN', title: 'It cannot close yet', text: error ?? 'Decide the held or failed units first.', more: 'Nothing was changed.', lines: [] }
  }
  if (code === 'NOTHING_RECEIVED') return NOTHING_RECEIVED
  if (code === 'VERSION_MOVED') return VERSION_MOVED
  if (status === 403) return { code: 'OTHER', title: 'It was not closed', text: 'You need the "Manage inbound" right to close a shipment.' }
  if (status === 409) return { code: 'NOT_CLOSABLE', title: 'It cannot close', text: error ?? 'Its status does not allow a close.' }
  return { code: 'OTHER', title: 'It was not closed', text: error ?? `Nexus answered ${status}. Nothing was closed.` }
}

/** After the close: "Closed short: 4 units on 2 lines. 2 Short shipped problems filed." */
export function closedWords(answer: unknown): string {
  const short = Array.isArray((answer as { short?: unknown } | null)?.short) ? (answer as { short: Array<{ short?: number }> }).short : []
  if (!short.length) return 'Closed. Nothing was short.'
  const units = short.reduce((n, l) => n + (Number(l.short) || 0), 0)
  return `Closed short: ${plural(units, 'unit')} on ${plural(short.length, 'line')}. Each short line has its Short shipped problem in Problems.`
}
