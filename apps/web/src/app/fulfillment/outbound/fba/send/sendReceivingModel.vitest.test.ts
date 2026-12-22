import { describe, expect, it } from 'vitest'

import type { FbaPlanView } from '@nexus/shared/fba-send'

import { sendPill, sendRail, sendStep } from './sendFrameModel'
import {
  atReceiving, caseIdHeld, caseWords, claimPill, claimShipments, claimStale, claimTitle, evidenceWords, readClaim, readReconcile, receivingAge, receivingNumbers,
  receivingPills, receivingRight, receivingTitle, zipNames, type Claim, type Reconcile,
} from './sendReceivingModel'

/** FBA v3 FW-35 — the send window's Receiving step, with the numbers of board F57. */

const NOW = Date.parse('2026-12-20T09:42:00Z')
const shipment = (fc: string, over: Record<string, unknown> = {}) => ({
  id: `fs-${fc}`, amazonShipmentId: null, shipmentConfirmationId: `FBA-${fc}`, destinationFc: fc, status: 'RECEIVING', amazonStatus: 'RECEIVING', units: 1, boxes: [],
  transport: null, tracking: null, shippedAt: '2026-12-16T08:00:00Z', shippedBy: null, receivingSince: '2026-12-18T07:14:00Z', ...over,
})
const away = { amazonStatus: 'IN_TRANSIT', status: 'IN_TRANSIT', receivingSince: null }
const plan = (shipments: unknown[], over: Record<string, unknown> = {}) => ({
  id: 'p1', name: 'IT 12-15', status: 'AT_AMAZON', step: null, steps: [], units: 217, skus: 5, lines: [], problems: [], choice: null, options: null,
  receiving: { sent: 217, received: 171, missing: 46, extra: 0, final: false, closedShort: false, syncedAt: null, lines: [{ productId: 'a', sku: 'A', sent: 1, received: 1, diff: 0 }] },
  can: {}, shipments, ...over,
}) as unknown as FbaPlanView
const read = (fc: string, lines: Array<[string, number, number]>, over: Partial<Reconcile> = {}): Reconcile => {
  const rows = lines.map(([sku, sent, received]) => ({ productId: sku, sku, msku: sku, fnsku: null, sent, received, diff: received - sent, amazonShipped: null, boxes: [] }))
  const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((n, r) => n + f(r), 0)
  return {
    shipment: { id: `fs-${fc}`, shipmentConfirmationId: `FBA-${fc}`, destinationFc: fc, status: 'RECEIVING', amazonStatus: 'RECEIVING', planId: 'p1', planName: null, checkedInAt: null, receivedSyncedAt: null },
    left: true, receivingClosed: false, receivingWords: '', noGap: false,
    sent: sum((r) => r.sent), received: sum((r) => r.received), missing: sum((r) => Math.max(0, -r.diff)), extra: sum((r) => Math.max(0, r.diff)), lines: rows, claim: null, ...over,
  }
}
const MXP = read('MXP5', [['GRY-M', 96, 96], ['BLK-L', 52, 48], ['YEL-L', 24, 24], ['WHT-L', 3, 3]])
const reads = (...list: Reconcile[]) => new Map(list.map((r) => [r.shipment.id, r]))

describe('the numbers', () => {
  const p = plan([shipment('MXP5'), shipment('FCO1', away)], { status: 'SHIPPED' })
  it('counts only what reached Amazon; the one in transit is named, never short', () => {
    const n = receivingNumbers(p, reads(MXP))!
    expect(n.bold + n.after).toBe('171 of 175 received at MXP5 · 1 SKU short (− 4) · FCO1 still in transit')
    expect(n.rows.map((r) => r.diff)).toEqual(['0', '− 4', '0', '0'])
    expect(n.all).toBe(false)
    expect(receivingTitle(p, n)).toBe('Now · at Amazon · MXP5')
    expect(receivingRight(p, n, NOW)).toBe('Receiving for 2 d · checked in 18 Dec')
    expect(receivingPills(p, n)).toEqual({ state: 'Receiving', gap: 'Gap − 4' })
  })
  it('the frame is on Receiving as soon as one shipment arrived', () => {
    expect(atReceiving(p)).toBe(true)
    expect(atReceiving(plan([shipment('MXP5', away)], { status: 'SHIPPED' }))).toBe(false)
    expect(atReceiving(plan([shipment('MXP5')], { status: 'READY_TO_SHIP' }))).toBe(false)
    expect(sendStep(p).index).toBe(4)
    const rail = sendRail(p, { now: NOW, receiving: { note: receivingAge(p, NOW) } })
    expect([rail[4].state, rail[5].current, rail[5].note]).toEqual(['done', true, 'Amazon · 2 d'])
    expect(sendPill(p, { now: NOW, receiving: 'Receiving' }).words).toBe('Receiving')
  })
  it('all received: no gap', () => {
    const one = plan([shipment('MXP5')])
    const n = receivingNumbers(one, reads(read('MXP5', [['A', 216, 216]])))!
    expect(n.bold + n.after).toBe('216 of 216 received · no gap')
    expect([receivingTitle(one, n), receivingRight(one, n, NOW), receivingPills(one, n).state]).toEqual(['Now · at Amazon · all received', null, 'Received'])
    expect(receivingPills({ ...one, status: 'CLOSED' }, n).state).toBeNull()
  })
  it('one SKU in two shipments is one row; one over never hides one short; nothing before every read is in', () => {
    const two = plan([shipment('MXP5'), shipment('FCO1')])
    const n = receivingNumbers(two, reads(read('MXP5', [['A', 10, 8], ['B', 5, 7]]), read('FCO1', [['A', 10, 9]])))!
    expect(n.rows.map((r) => [r.sku, r.sent, r.received, r.diff])).toEqual([['A', 20, 17, '− 3'], ['B', 5, 7, '+ 2']])
    expect([n.missing, n.all]).toEqual([3, false])
    expect(receivingNumbers(two, reads(MXP))).toBeNull()
  })
})

const claim = (over: Partial<Claim> = {}): Claim => ({
  id: 'c1', planId: 'p1', destinationFc: 'MXP5', reason: 'MISSING_UNITS', lines: [], valueBasis: 'COST', textEdited: false, note: null, deadlineAt: null, deadlineWords: null,
  filedBy: null, resolvedBy: null, resolvedAt: null, reimbursedCents: null, resolution: null, createdBy: 'x', updatedBy: null, createdAt: '', updatedAt: '',
  shipmentId: 'fs-MXP5', shipmentConfirmationId: 'FBA-MXP5', status: 'DRAFT', statusWords: 'Draft', unitsMissing: 4, expectedCents: 28760, currency: 'EUR',
  evidence: [{ key: 'RECEIVING_CLOSED', ok: false, required: true, words: 'Amazon receiving closed? not yet · Amazon may still find them (up to 25 days after check-in)' }],
  missingEvidence: ['x'], proof: [], text: 'Shipment …', caseId: null, filedAt: null, version: 1, actions: { refresh: true, change: true, file: true, resolve: false, reject: false }, ...over,
})

describe('the claim', () => {
  it('its title, pill and proof lines', () => {
    expect(claimTitle(claim(), null)).toBe('Claim draft · 4 units · value €287.60')
    expect(claimTitle(claim({ expectedCents: null, unitsMissing: 1, status: 'FILED' }), 'MXP5')).toBe('Claim · MXP5 · 1 unit · value not known (no cost)')
    expect(claimPill(claim()).words).toBe('Ready when receiving closes')
    expect(claimPill(claim({ evidence: [{ key: 'RECEIVING_CLOSED', ok: true, required: true, words: '' }] })).words).toBe('Proof missing')
    expect(claimPill(claim({ status: 'FILED', statusWords: 'Filed in Seller Central' })).words).toBe('Filed in Seller Central')
    expect(evidenceWords(claim().evidence[0].words)).toEqual({ bold: 'Amazon receiving closed?', rest: ' not yet · Amazon may still find them (up to 25 days after check-in)' })
    expect(evidenceWords('3 photos of box 5')).toEqual({ bold: '3 photos of box 5', rest: '' })
  })
  it('a card for a gap or a claim that still says something, none when nothing is missing', () => {
    const p = plan([shipment('MXP5'), shipment('FCO1')])
    const sum = (status: Claim['status'], unitsMissing: number) => ({ id: 'c', status, unitsMissing, caseId: null, version: 1 })
    const ok = read('FCO1', [['A', 5, 5]])
    expect(claimShipments(p, reads(MXP, ok)).map((r) => r.shipment.destinationFc)).toEqual(['MXP5'])
    expect(claimShipments(p, reads({ ...ok, claim: sum('DRAFT', 0) }))).toEqual([])
    expect(claimShipments(p, reads({ ...ok, claim: sum('RESOLVED', 0) }))).toHaveLength(1)
  })
  it('asks for an update when the count moved or the proof is complete; never once filed', () => {
    expect(claimStale(claim(), 4)).toBe(false)
    expect(claimStale(claim(), 2)).toBe(true)
    expect(claimStale(claim({ missingEvidence: [] }), 4)).toBe(true)
    expect(claimStale(claim({ status: 'FILED', actions: { refresh: false, change: false, file: false, resolve: true, reject: true } }), 2)).toBe(false)
  })
  it('the case id follows the server\'s rule', () => {
    expect(caseIdHeld(' 1234567890 ')).toBeNull()
    expect([caseIdHeld(''), caseIdHeld('12'), caseIdHeld('12 34 5')].every(Boolean)).toBe(true)
    expect(caseWords(claim({ caseId: '1234', filedAt: '2026-12-20T08:00:00Z' }), NOW)).toBe('Case 1234 · filed 20 Dec')
  })
  it('one name a file in the ZIP; a file without an address is left out', () => {
    const f = (kind: string, boxRef: string | null, url: string | null, filename: string | null = null) => ({ id: kind, kind, boxRef, url, filename, productId: null, weightGrams: null, takenAt: null, createdAt: '', uploadedBy: 'x', heldHere: true })
    const files = [f('BOX_PHOTO', '5', 'https://x/a.jpg?s=1'), f('BOX_PHOTO', '5', 'https://x/b.jpg'), f('CARRIER_PROOF', null, 'https://x/c', 'POD 18.pdf'), f('BOX_CONTENT', null, null)]
    expect(zipNames(files).map((x) => x.name)).toEqual(['box-photo-box-5.jpg', 'box-photo-box-5-2.jpg', 'POD-18.pdf'])
  })
  it('a refusal keeps the server\'s sentence', () => {
    expect(() => readClaim(409, { ok: false, error: 'Nothing is missing so far' })).toThrow('Nothing is missing so far')
    expect(() => readReconcile(200, null)).toThrow('The server answered 200')
    expect(readClaim(201, claim()).id).toBe('c1')
  })
})
