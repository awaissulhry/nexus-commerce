/**
 * ISR v2 IN-6 — the window's Problems tab (boards I14 WindowProblems, I14P phone). Pure: no React, no fetch.
 *
 *   problemsOf        one list: the shipment's own problems and every line's (the old page hid line problems under each
 *                     line), open first, the oldest first inside each group (it has waited longest)
 *   problemsSummary   "2 open · €127.50 at stake · 0 unpriced" and the tab's ⚠ flag
 *   problemActions    Acknowledge · Resolve… · Waive… · Dispute… by status (a closed problem has none)
 *   statusBody        PATCH /fulfillment/inbound/discrepancies/:did — the status shown goes along (fromStatus): a problem
 *                     that moved since answers 409 STATUS_CHANGED and nothing is written
 *   addProblemBody    POST /fulfillment/inbound/:id/discrepancies. B4 fixed: the screen asks Short or Over and a plain
 *                     quantity; the schema's sign is written here (positive = short, negative = over)
 *
 * Money: the API keeps costImpactCents in the shipment's currency; the screen shows euros (× exchangeRate) with the
 * foreign amount in small text. The Add dialog asks euros and stores them back in the shipment's currency (÷ rate).
 */
import { typedCount } from '@/lib/typed-count'
import { NOT_AN_AMOUNT, amountError, typedAmount } from '@/lib/typed-money'
import { HIDDEN_WORD, isHidden } from '../../../_shared/hidden/hiddenMoney'
import { centsWords } from '../../_lib/money'
import { whenWords } from '../../_lib/whenWords'
import { actorWords, lineTitle, type WindowLine, type WindowShipment } from './windowModel'

const WHEN = { timeZone: 'Europe/Rome' } as const

export interface WindowProblem {
  id: string
  inboundShipmentId?: string
  inboundShipmentItemId: string | null
  reasonCode: string
  expectedValue?: string | null
  actualValue?: string | null
  quantityImpact?: number | null
  costImpactCents?: number | null
  description?: string | null
  photoUrls?: string[]
  status: string
  reportedAt: string
  reportedBy?: string | null
  reportedByName?: string | null
  acknowledgedAt?: string | null
  resolvedAt?: string | null
  resolutionNotes?: string | null
  /** A claim about several lines (Quality check): each line with its pieces. */
  lines?: Array<{ itemId: string; sku: string; quantity: number; costImpactCents?: number | null }>
  /** What happened to the problem, the newest first; a note of before this history has no time. */
  steps?: ProblemStep[]
}

export interface ProblemStep { id: string; from: string | null; to: string | null; note: string | null; at: string | null; by?: string | null; byName?: string | null }

/** Every step of a problem in words, the newest first: "Reopened · 28 Dec 10:02 · Luca B." and its note. No note is ever lost. */
export interface StepView { id: string; what: string; note: string | null }
const STEP_WORD: Record<string, string> = { ACKNOWLEDGED: 'Acknowledged', DISPUTED: 'Disputed', RESOLVED: 'Resolved', WAIVED: 'Waived', REPORTED: 'Reopened' }
export function stepViews(p: Pick<WindowProblem, 'steps' | 'resolutionNotes'>, now: number, meId?: string | null): StepView[] {
  const steps = p.steps ?? []
  // A problem of before the history: its one note.
  if (steps.length === 0) return p.resolutionNotes?.trim() ? [{ id: 'note', what: 'Note', note: p.resolutionNotes.trim() }] : []
  return steps.map((x) => ({
    id: x.id,
    what: x.at === null ? 'Earlier note' : [STEP_WORD[x.to ?? ''] ?? 'Changed', whenWords(x.at, { ...WHEN, now }).replace(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) /, ''), actorWords(x.by, meId, x.byName)].join(' · '),
    note: x.note?.trim() || null,
  }))
}

/** The 8 reasons the schema keeps, in the order the Add dialog lists them. */
export const PROBLEM_REASONS = [
  { code: 'SHORT_SHIP', word: 'Short' },
  { code: 'OVER_SHIP', word: 'Over' },
  { code: 'WRONG_ITEM', word: 'Wrong item' },
  { code: 'DAMAGED', word: 'Damaged' },
  { code: 'QUALITY_ISSUE', word: 'Quality issue' },
  { code: 'LATE_ARRIVAL', word: 'Late arrival' },
  { code: 'COST_VARIANCE', word: 'Cost differs from the PO' },
  { code: 'OTHER', word: 'Other' },
] as const
export type ProblemReason = (typeof PROBLEM_REASONS)[number]['code']

export function reasonWords(code: string): string {
  return PROBLEM_REASONS.find((r) => r.code === code)?.word ?? code.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())
}

export type ProblemStatus = 'REPORTED' | 'ACKNOWLEDGED' | 'DISPUTED' | 'RESOLVED' | 'WAIVED'
const OPEN = new Set(['REPORTED', 'ACKNOWLEDGED', 'DISPUTED'])
export const isOpen = (p: Pick<WindowProblem, 'status'>) => OPEN.has(p.status)

export const STATUS_PILL: Record<string, { word: string; tone: 'warning' | 'info' | 'danger' | 'success' | 'neutral' }> = {
  REPORTED: { word: 'New', tone: 'warning' },
  ACKNOWLEDGED: { word: 'Acknowledged', tone: 'info' },
  DISPUTED: { word: 'Disputed', tone: 'danger' },
  RESOLVED: { word: 'Resolved', tone: 'success' },
  WAIVED: { word: 'Waived', tone: 'neutral' },
}
export function statusPill(status: string) {
  return STATUS_PILL[status] ?? { word: status.toLowerCase().replace(/^\w/, (c) => c.toUpperCase()), tone: 'neutral' as const }
}

// ── Money ──

export function rateOf(s: Pick<WindowShipment, 'currencyCode' | 'exchangeRate'>): number | null {
  const cur = (s.currencyCode || 'EUR').toUpperCase()
  if (cur === 'EUR') return 1
  const r = s.exchangeRate == null || s.exchangeRate === '' ? NaN : Number(s.exchangeRate)
  return Number.isFinite(r) && r > 0 ? r : null
}

/** Cents in the shipment's currency → euro cents; null when there is no rate. */
export function toEuroCents(cents: number, s: Pick<WindowShipment, 'currencyCode' | 'exchangeRate'>): number | null {
  const r = rateOf(s)
  return r == null ? null : Math.round(cents * r)
}

/** "€42.50" and "($46.15)" in small text; no rate → the own amount and "no rate". */
export function moneyPair(cents: number | null | undefined, s: Pick<WindowShipment, 'currencyCode' | 'exchangeRate'>): { main: string; original: string | null } {
  if (cents == null) return { main: 'not priced', original: null }
  const cur = (s.currencyCode || 'EUR').toUpperCase()
  const eur = toEuroCents(Math.abs(cents), s)
  if (cur === 'EUR') return { main: centsWords(Math.abs(cents), 'EUR'), original: null }
  if (eur == null) return { main: centsWords(Math.abs(cents), cur), original: '(no rate to EUR)' }
  return { main: centsWords(eur, 'EUR'), original: `(${centsWords(Math.abs(cents), cur)})` }
}

// ── The list ──

export interface ProblemView {
  id: string
  status: string
  open: boolean
  reason: string
  pill: { word: string; tone: 'warning' | 'info' | 'danger' | 'success' | 'neutral' }
  line: WindowLine | null
  /** "2 short" · "1 failed" · "3 wrong" · null for a ship-level problem with no quantity. */
  qty: string | null
  money: { main: string; original: string | null } | null
  who: string
  when: string
  /** The note and the photos: "Left sleeve seam open. 2 photos." */
  text: string
  /** What happened to it, with every note, the newest first. */
  steps: StepView[]
  /** A claim about several lines: "GALE-JKT-BLK-L · 3". */
  claimed: Array<{ sku: string; quantity: number }>
}

const QTY_WORD: Record<string, [string, string]> = {
  SHORT_SHIP: ['short', 'over'],
  OVER_SHIP: ['over', 'short'],
  QUALITY_ISSUE: ['failed', 'failed'],
  DAMAGED: ['damaged', 'damaged'],
  WRONG_ITEM: ['wrong', 'wrong'],
}

/** The schema's sign in words: 2 = "2 short", -2 = "2 over"; other reasons count the units. */
export function qtyWords(reasonCode: string, quantityImpact: number | null | undefined): string | null {
  if (quantityImpact == null || quantityImpact === 0) return null
  const n = Math.abs(quantityImpact)
  if (reasonCode === 'SHORT_SHIP' || reasonCode === 'OVER_SHIP' || reasonCode === 'OTHER' || reasonCode === 'COST_VARIANCE' || reasonCode === 'LATE_ARRIVAL') {
    return `${n} ${quantityImpact > 0 ? 'short' : 'over'}`
  }
  return `${n} ${QTY_WORD[reasonCode]?.[0] ?? 'units'}`
}

export function allProblems(s: WindowShipment & { discrepancies?: WindowProblem[] }): WindowProblem[] {
  const own = s.discrepancies ?? []
  const lines = s.items.flatMap((l) => ((l as WindowLine & { discrepancies?: WindowProblem[] }).discrepancies ?? []))
  const seen = new Set<string>()
  return [...own, ...lines].filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)))
}

export function problemsOf(s: WindowShipment & { discrepancies?: WindowProblem[] }, now: number = Date.now(), meId?: string | null): ProblemView[] {
  const byLine = new Map(s.items.map((l) => [l.id, l]))
  return allProblems(s)
    .sort((a, b) => Number(isOpen(b)) - Number(isOpen(a)) || Date.parse(a.reportedAt) - Date.parse(b.reportedAt) || a.id.localeCompare(b.id))
    .map((p) => {
      const photos = p.photoUrls?.length ?? 0
      const desc = (p.description ?? '').trim().replace(/\.$/, '')
      const text = [desc ? `${desc}.` : null, photos ? `${photos} photo${photos === 1 ? '' : 's'}.` : null].filter(Boolean).join(' ')
      return {
        id: p.id,
        status: p.status,
        open: isOpen(p),
        reason: reasonWords(p.reasonCode),
        pill: statusPill(p.status),
        line: p.inboundShipmentItemId ? byLine.get(p.inboundShipmentItemId) ?? null : null,
        qty: p.lines && p.lines.length > 1 ? `${Math.abs(p.quantityImpact ?? 0)} pieces of ${p.lines.length} products` : qtyWords(p.reasonCode, p.quantityImpact),
        money: isHidden(p.costImpactCents) ? { main: HIDDEN_WORD, original: null } : p.costImpactCents === null ? null : moneyPair(p.costImpactCents, s),
        who: actorWords(p.reportedBy, meId, p.reportedByName),
        when: whenWords(p.reportedAt, { ...WHEN, now }).replace(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) /, ''),
        text: text || 'No note.',
        steps: stepViews(p, now, meId),
        claimed: (p.lines ?? []).length > 1 ? p.lines!.map((l) => ({ sku: l.sku, quantity: l.quantity })) : [],
      }
    })
}

export interface ProblemsSummary {
  open: number
  /** Euro cents at stake over the open problems that have a cost (and a rate); NaN when the server kept them back. */
  atStakeCents: number
  unpriced: number
  total: number
  /** The tab's flag (I12 note: "tabs with a ⚠ flag"): any open problem. */
  flag: boolean
}

export function problemsSummary(s: WindowShipment & { discrepancies?: WindowProblem[] }): ProblemsSummary {
  const all = allProblems(s)
  const open = all.filter(isOpen)
  let atStake = 0
  let unpriced = 0
  for (const p of open) {
    const eur = isHidden(p.costImpactCents) ? NaN : p.costImpactCents === null ? null : toEuroCents(Math.abs(p.costImpactCents), s)
    if (eur == null) unpriced += 1
    else atStake += eur
  }
  return { open: open.length, atStakeCents: atStake, unpriced, total: all.length, flag: open.length > 0 }
}

// ── Status changes ──

export type ProblemMove = 'ACKNOWLEDGED' | 'RESOLVED' | 'WAIVED' | 'DISPUTED'

export interface ProblemAction { to: ProblemMove; label: string; asks: boolean }

const ACK: ProblemAction = { to: 'ACKNOWLEDGED', label: 'Acknowledge', asks: false }
const RESOLVE: ProblemAction = { to: 'RESOLVED', label: 'Resolve…', asks: true }
const WAIVE: ProblemAction = { to: 'WAIVED', label: 'Waive…', asks: true }
const DISPUTE: ProblemAction = { to: 'DISPUTED', label: 'Dispute…', asks: true }

/** I14: New → Acknowledge · Resolve… · Waive… · Dispute…; Acknowledged → Resolve… · Waive… · Dispute…; Disputed → Resolve… · Waive…. */
export function problemActions(status: string): ProblemAction[] {
  if (status === 'REPORTED') return [ACK, RESOLVE, WAIVE, DISPUTE]
  if (status === 'ACKNOWLEDGED') return [RESOLVE, WAIVE, DISPUTE]
  if (status === 'DISPUTED') return [RESOLVE, WAIVE]
  return []
}

export const MOVE_WORDS: Record<ProblemMove, { title: string; note: string; button: string; done: string; needsNote: boolean }> = {
  ACKNOWLEDGED: { title: 'Acknowledge this problem', note: '', button: 'Acknowledge', done: 'Acknowledged', needsNote: false },
  RESOLVED: { title: 'Resolve this problem', note: 'How it was settled (credit note, replacement…)', button: 'Resolve', done: 'Resolved', needsNote: false },
  WAIVED: { title: 'Waive this problem', note: 'Why no claim is made', button: 'Waive', done: 'Waived', needsNote: true },
  DISPUTED: { title: 'Dispute this problem', note: 'What the supplier says and what you asked for', button: 'Dispute', done: 'Disputed', needsNote: true },
}

/** The status shown goes along: the server refuses with 409 STATUS_CHANGED when it moved since (nothing written). */
export function statusBody(fromStatus: string, to: ProblemMove, note: string): { status: ProblemMove; fromStatus: string; resolutionNotes?: string } {
  const n = note.trim()
  return { status: to, fromStatus, ...(n ? { resolutionNotes: n } : {}) }
}

// ── Add a problem ──

export type ProblemSide = 'short' | 'over'

export interface AddProblemDraft {
  reasonCode: ProblemReason
  itemId: string | null
  side: ProblemSide
  qty: string
  /** Euros, as typed ("85.00"); empty = not priced. */
  cost: string
  /** True once the person typed a cost: the "filled for you" amount stops following the quantity. */
  costTyped: boolean
  note: string
}

export function emptyDraft(s: WindowShipment): AddProblemDraft {
  return { reasonCode: 'SHORT_SHIP', itemId: s.items[0]?.id ?? null, side: 'short', qty: '1', cost: '', costTyped: false, note: '' }
}

/** Short and Over choose their side themselves; the other reasons keep the Short / Over the person chose. */
export function sideOf(d: Pick<AddProblemDraft, 'reasonCode' | 'side'>): ProblemSide {
  if (d.reasonCode === 'SHORT_SHIP') return 'short'
  if (d.reasonCode === 'OVER_SHIP') return 'over'
  return d.side
}

/** "2 units short (fewer came than expected)" — the words under the quantity. */
export function sideWords(d: Pick<AddProblemDraft, 'reasonCode' | 'side' | 'qty'>): { strong: string; rest: string } | null {
  const n = Number(d.qty)
  if (!Number.isInteger(n) || n <= 0) return null
  const side = sideOf(d)
  return { strong: `${n} unit${n === 1 ? '' : 's'} ${side}`, rest: side === 'short' ? '(fewer came than expected)' : '(more came than expected)' }
}

/** The line's unit cost in euro cents (null: no cost or no rate). */
export function unitEuroCents(line: Pick<WindowLine, 'unitCostCents'> | null | undefined, s: Pick<WindowShipment, 'currencyCode' | 'exchangeRate'>): number | null {
  if (!line || line.unitCostCents == null) return null
  return toEuroCents(line.unitCostCents, s)
}

/** "2 × €42.50 unit cost, filled for you" and the amount ("85.00"); null when the line has no cost. */
export function suggestedCost(d: Pick<AddProblemDraft, 'itemId' | 'qty'>, s: WindowShipment): { amount: string; words: string } | null {
  const line = s.items.find((l) => l.id === d.itemId)
  const unit = unitEuroCents(line, s)
  const n = Number(d.qty)
  if (unit == null || !Number.isInteger(n) || n <= 0) return null
  return { amount: ((unit * n) / 100).toFixed(2), words: `${n} × ${centsWords(unit, 'EUR')} unit cost, filled for you` }
}

export function lineOptionWords(l: WindowLine): string {
  return [l.sku, l.product?.variant].filter(Boolean).join(' · ') || lineTitle(l)
}

export interface AddProblemBody {
  reasonCode: string
  itemId?: string
  quantityImpact?: number
  costImpactCents?: number
  description?: string
}

/** The draft as the route wants it, or the first thing wrong with it. */
export function addProblemBody(d: AddProblemDraft, s: WindowShipment): { ok: true; body: AddProblemBody } | { ok: false; error: string; field: 'qty' | 'cost' | 'line' } {
  const body: AddProblemBody = { reasonCode: d.reasonCode }
  const shipLevel = d.reasonCode === 'LATE_ARRIVAL' || d.reasonCode === 'COST_VARIANCE'
  if (!shipLevel) {
    if (!d.itemId || !s.items.some((l) => l.id === d.itemId)) return { ok: false, error: 'Choose the line.', field: 'line' }
    body.itemId = d.itemId
  } else if (d.itemId && s.items.some((l) => l.id === d.itemId)) {
    body.itemId = d.itemId
  }
  if (d.qty.trim() !== '') {
    const n = typedCount(d.qty)
    if (n == null) return { ok: false, error: 'A whole number of units, 0 or more.', field: 'qty' }
    if (n > 0) body.quantityImpact = sideOf(d) === 'short' ? n : -n
  } else if (!shipLevel) {
    return { ok: false, error: 'How many units?', field: 'qty' }
  }
  if (d.cost.trim() !== '') {
    const eur = typedAmount(d.cost)
    if (eur == null) return { ok: false, error: amountError(d.cost) ?? NOT_AN_AMOUNT, field: 'cost' }
    const rate = rateOf(s)
    if (rate == null) return { ok: false, error: 'This shipment has no rate to EUR yet: set it on Costs, or leave the cost empty.', field: 'cost' }
    body.costImpactCents = Math.round((eur * 100) / rate)
  }
  const note = d.note.trim()
  if (note) body.description = note
  return { ok: true, body }
}

/** The stored amount in the shipment's own currency, said under a euro cost ("Stored as $92.29 at 0.9210"). */
export function storedAsWords(d: Pick<AddProblemDraft, 'cost'>, s: WindowShipment): string | null {
  const cur = (s.currencyCode || 'EUR').toUpperCase()
  if (cur === 'EUR' || d.cost.trim() === '') return null
  const eur = typedAmount(d.cost)
  const rate = rateOf(s)
  if (eur == null || rate == null) return null
  return `Stored in the shipment's currency: ${centsWords(Math.round((eur * 100) / rate), cur)} at ${rate.toFixed(4)}`
}
