/**
 * Outbound › FBA — the send window's step 8, Receiving (FBA v3 FW-35, board F57 FbaSendReceiving). Pure and tested.
 *
 *   numbers   Amazon's count against what was sent, per SKU, over the shipments that reached Amazon (GET …/shipments/:id/
 *             reconcile). A shipment still in transit is named, never counted as short.
 *   claim     Amazon has no claim API: the server drafts the claim (FB-19), a person opens the case in Seller Central and
 *             types the case id back. Nothing here files anything, and no FBA number is ever changed.
 *   close     the plan closes by itself when Amazon closes receiving; a close by hand has no server step (NEED F).
 */
import type { FbaPlanView, FbaShipmentView } from '@nexus/shared/fba-send'

import { moneyWords } from '../../../_lib/money'
import { shortDay } from '../fbaBoardModel'
import { isAmazonCancelled } from '../fbaShipments'

const TIME_ZONE = 'Europe/Rome'
const DAY = 86_400_000
const num = (n: number) => n.toLocaleString('en-GB')
const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`

/* ── the server's shapes (apps/api/src/services/fba-inbound/claims.service.ts; not in @nexus/shared) ─── */

export type ClaimStatus = 'DRAFT' | 'READY' | 'FILED' | 'RESOLVED' | 'REJECTED'
export interface Reconcile {
  shipment: { id: string; shipmentConfirmationId: string; destinationFc: string; checkedInAt: string | null }
  left: boolean
  receivingClosed: boolean
  sent: number
  received: number
  missing: number
  extra: number
  lines: Array<{ productId: string; sku: string; sent: number; received: number; diff: number }>
  claim: { id: string; status: ClaimStatus; unitsMissing: number; caseId: string | null; version: number } | null
}
export interface Claim {
  id: string
  shipmentId: string
  shipmentConfirmationId: string
  status: ClaimStatus
  statusWords: string
  unitsMissing: number
  expectedCents: number | null
  currency: string
  evidence: Array<{ key: string; ok: boolean; required: boolean; words: string }>
  missingEvidence: string[]
  proof: Array<{ id: string; kind: string; boxRef: string | null; url: string | null; filename: string | null }>
  text: string
  caseId: string | null
  filedAt: string | null
  version: number
  actions: { refresh: boolean; file: boolean }
}

export const RECEIVING_COPY = {
  note: 'We never change FBA numbers here; Amazon\'s count is the truth until a claim says otherwise.',
  reconcile: 'Open Amazon\'s Reconcile',
  close: 'Close the plan',
  closeHeld: 'The plan closes by itself when Amazon closes receiving',
  arrivedTitle: 'Every unit arrived',
  arrivedText: 'The plan closes by itself when Amazon closes receiving. The proof is kept 18 months.',
  zip: 'Download the proof (ZIP)',
  copy: 'Copy the text',
  openCase: 'Open a case in Seller Central',
  draft: 'Draft the claim',
  refresh: 'Update the draft',
  caseId: 'Seller Central case id',
  saveCase: 'Save the case id',
} as const
/** Seller Central's support page: the person opens the case there (a link; Nexus sends nothing). */
export const CASE_HREF = 'https://sellercentral.amazon.it/help/hub/support'

const object = (body: unknown): Record<string, unknown> | null => (body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : null)
const failText = (status: number, body: unknown): string => {
  const error = object(body)?.error
  return typeof error === 'string' && error ? error : `The server answered ${status}`
}
export function readReconcile(status: number, body: unknown): Reconcile {
  const b = object(body)
  if (status !== 200 || !b || !Array.isArray(b.lines) || !object(b.shipment)) throw new Error(failText(status, body))
  return b as unknown as Reconcile
}
export function readClaim(status: number, body: unknown): Claim {
  const b = object(body)
  if (status < 200 || status > 299 || !b || typeof b.id !== 'string' || !Array.isArray(b.evidence)) throw new Error(failText(status, body))
  return b as unknown as Claim
}

/* ── the numbers ──────────────────────────────────────────────────────────────────────────────── */

/** Amazon has it: it counted a unit, or its status says checked in or later. */
export const arrived = (s: FbaShipmentView): boolean =>
  !isAmazonCancelled(s) && (!!s.receivingSince || /^(CHECKED_IN|RECEIVING|CLOSED)$/i.test(s.amazonStatus ?? s.status ?? ''))

/** The window is on Receiving: the plan is at Amazon, or it is on its way and one shipment arrived already (F57: "FCO1
 *  still in transit"). */
export const atReceiving = (plan: FbaPlanView): boolean =>
  !!plan.receiving && plan.receiving.lines.length > 0 && (['AT_AMAZON', 'CLOSED'].includes(plan.status) || (plan.status === 'SHIPPED' && plan.shipments.some(arrived)))

export interface ReceivingRow { id: string; sku: string; sent: number; received: number; diff: string; tone: 'good' | 'short' | 'over' }
export interface ReceivingNumbers {
  sent: number
  received: number
  missing: number
  /** "171" + " of 175 received at MXP5 · 1 SKU short (− 4) · FCO1 still in transit". */
  bold: string
  after: string
  rows: ReceivingRow[]
  /** Every shipment arrived, and every unit is counted. */
  all: boolean
}

const diffWords = (diff: number) => (diff === 0 ? '0' : diff > 0 ? `+ ${num(diff)}` : `− ${num(-diff)}`)
const fcOf = (s: Pick<FbaShipmentView, 'destinationFc' | 'shipmentConfirmationId'>) => s.destinationFc || s.shipmentConfirmationId

/** The numbers of the shipments that arrived; null while one of them is not read yet. */
export function receivingNumbers(plan: FbaPlanView, reads: ReadonlyMap<string, Reconcile>): ReceivingNumbers | null {
  const live = plan.shipments.filter((s) => !isAmazonCancelled(s))
  const here = live.filter(arrived)
  const away = live.filter((s) => !arrived(s))
  const got = here.map((s) => reads.get(s.id))
  if (!here.length || got.some((r) => !r)) return null
  const by = new Map<string, { sku: string; sent: number; received: number }>()
  for (const r of got as Reconcile[]) {
    for (const l of r.lines) {
      const row = by.get(l.productId) ?? { sku: l.sku, sent: 0, received: 0 }
      by.set(l.productId, { sku: row.sku, sent: row.sent + l.sent, received: row.received + l.received })
    }
  }
  const rows = [...by].map(([id, l]): ReceivingRow => {
    const diff = l.received - l.sent
    return { id, sku: l.sku, sent: l.sent, received: l.received, diff: diffWords(diff), tone: diff === 0 ? 'good' : diff > 0 ? 'over' : 'short' }
  })
  const short = rows.filter((r) => r.tone === 'short')
  const over = rows.filter((r) => r.tone === 'over')
  const sum = (list: readonly ReceivingRow[], f: (r: ReceivingRow) => number) => list.reduce((n, r) => n + f(r), 0)
  const sent = sum(rows, (r) => r.sent)
  const received = sum(rows, (r) => r.received)
  const missing = sum(short, (r) => r.sent - r.received)
  const extra = sum(over, (r) => r.received - r.sent)
  const parts = [
    `of ${num(sent)} received${away.length ? ` at ${[...new Set(here.map(fcOf))].join(', ')}` : ''}`,
    short.length ? `${plural(short.length, 'SKU')} short (− ${num(missing)})` : null,
    over.length ? `${plural(over.length, 'SKU')} over (+ ${num(extra)})` : null,
    !short.length && !over.length && !away.length ? 'no gap' : null,
    away.length ? `${[...new Set(away.map(fcOf))].join(', ')} still in transit` : null,
  ]
  return { sent, received, missing, bold: num(received), after: ` ${parts.filter(Boolean).join(' · ')}`, rows, all: !away.length && missing === 0 && sent > 0 }
}

/** "Now · at Amazon · MXP5" · "Now · at Amazon · all received"; a closed plan keeps the frame's title (null). */
export function receivingTitle(plan: FbaPlanView, numbers: ReceivingNumbers | null): string | null {
  if (plan.status === 'CLOSED') return null
  if (numbers?.all) return 'Now · at Amazon · all received'
  const fcs = [...new Set(plan.shipments.filter(arrived).map(fcOf))].join(', ')
  return fcs ? `Now · at Amazon · ${fcs}` : 'Now · at Amazon'
}

/** When Amazon first counted a unit of the plan. */
const checkedIn = (plan: FbaPlanView): number | null => {
  const at = plan.shipments.map((s) => (s.receivingSince ? Date.parse(s.receivingSince) : NaN)).filter(Number.isFinite)
  return at.length ? Math.min(...at) : null
}
/** The rail's note: "2 d" since Amazon checked the first unit in. */
export function receivingAge(plan: FbaPlanView, now: number): string | null {
  const at = checkedIn(plan)
  return at === null ? null : `${Math.max(0, Math.floor((now - at) / DAY))} d`
}
/** "Receiving for 2 d · checked in 18 Dec"; nothing once every unit is in or the plan closed. */
export function receivingRight(plan: FbaPlanView, numbers: ReceivingNumbers | null, now: number, timeZone = TIME_ZONE): string | null {
  const at = checkedIn(plan)
  if (at === null || plan.status === 'CLOSED' || numbers?.all) return null
  return `Receiving for ${receivingAge(plan, now)} · checked in ${shortDay(at, now, timeZone)}`
}

/** The pills (F57): Receiving + "Gap − 4", or Received; a closed plan keeps its own word. */
export function receivingPills(plan: FbaPlanView, numbers: ReceivingNumbers | null): { state: string | null; gap: string | null } {
  return {
    state: plan.status === 'CLOSED' ? null : numbers?.all ? 'Received' : 'Receiving',
    gap: numbers && numbers.missing > 0 ? `Gap − ${num(numbers.missing)}` : null,
  }
}

/* ── the claim ────────────────────────────────────────────────────────────────────────────────── */

/** The shipments a claim card is drawn for: units missing now, or a claim that still says something. */
export function claimShipments(plan: FbaPlanView, reads: ReadonlyMap<string, Reconcile>): Reconcile[] {
  return plan.shipments.map((s) => reads.get(s.id)).filter((r): r is Reconcile =>
    !!r && r.left && (r.missing > 0 || (!!r.claim && (r.claim.unitsMissing > 0 || !['DRAFT', 'READY'].includes(r.claim.status)))))
}

/** "Claim draft · 4 units · value €287.60" · "Claim · 4 units · value €287.60" once filed. */
export function claimTitle(claim: Claim, fc: string | null): string {
  const open = claim.status === 'DRAFT' || claim.status === 'READY'
  return [open ? 'Claim draft' : 'Claim', fc, plural(claim.unitsMissing, 'unit'), claim.expectedCents === null ? 'value not known (no cost)' : `value ${moneyWords(claim.expectedCents / 100, claim.currency, { decimals: 'always' })}`].filter(Boolean).join(' · ')
}

export function claimPill(claim: Claim): { words: string; tone: 'warning' | 'info' | 'success' | 'danger' } {
  if (claim.status === 'DRAFT') {
    const closed = claim.evidence.find((e) => e.key === 'RECEIVING_CLOSED')?.ok ?? false
    return { words: closed ? 'Proof missing' : 'Ready when receiving closes', tone: 'warning' }
  }
  return { words: claim.statusWords, tone: claim.status === 'READY' ? 'info' : claim.status === 'FILED' ? 'info' : claim.status === 'RESOLVED' ? 'success' : 'danger' }
}

/** A kept-proof line: its bold start and the rest ("Amazon receiving closed?" · "not yet · …"). */
export function evidenceWords(words: string): { bold: string; rest: string } {
  const question = words.indexOf('? ')
  if (question > 0) return { bold: words.slice(0, question + 1), rest: words.slice(question + 1) }
  const dot = words.indexOf(' · ')
  return dot > 0 ? { bold: words.slice(0, dot), rest: words.slice(dot) } : { bold: words, rest: '' }
}

/** The draft is older than Amazon's count, or its proof is complete now: "Update the draft". */
export const claimStale = (claim: Claim, missing: number): boolean =>
  claim.actions.refresh && (claim.unitsMissing !== missing || (claim.status === 'DRAFT' && claim.missingEvidence.length === 0))

/** Why the case id cannot be saved; null = it can (the server's own rule). */
export const caseIdHeld = (value: string): string | null =>
  /^[A-Za-z0-9][A-Za-z0-9-]{3,39}$/.test(value.trim()) ? null : 'Type the case id from Seller Central (4 to 40 letters, digits or dashes)'

/** "Case 1234567890 · filed 20 Dec". */
export function caseWords(claim: Claim, now: number, timeZone = TIME_ZONE): string | null {
  if (!claim.caseId) return null
  return [`Case ${claim.caseId}`, claim.filedAt ? `filed ${shortDay(Date.parse(claim.filedAt), now, timeZone)}` : null].filter(Boolean).join(' · ')
}

/** One name per file in the ZIP: the kept name, else its kind and box; a name twice gets a number. */
export function zipNames(proof: Claim['proof']): Array<{ name: string; url: string }> {
  const used = new Map<string, number>()
  return proof.filter((p): p is typeof p & { url: string } => !!p.url).map((p) => {
    const ext = /\.([a-z0-9]{2,5})(?:$|\?)/i.exec(p.url)?.[1]?.toLowerCase()
    const base = (p.filename || `${p.kind.toLowerCase().replace(/_/g, '-')}${p.boxRef ? `-box-${p.boxRef}` : ''}${ext ? `.${ext}` : ''}`).replace(/[^\w.-]+/g, '-')
    const n = (used.get(base) ?? 0) + 1
    used.set(base, n)
    const dot = base.lastIndexOf('.')
    return { url: p.url, name: n === 1 ? base : dot > 0 ? `${base.slice(0, dot)}-${n}${base.slice(dot)}` : `${base}-${n}` }
  })
}
