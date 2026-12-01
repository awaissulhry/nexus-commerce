import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { OFFICE_CHANNELS } from '@nexus/factory-domain/quality/complaints/rules'
import { CATALOGUE } from '../../../../../lib/i18n/messages'
import { CLAIM_NS } from '../../../../../lib/order-claim/words'
import type { ReturnableLine } from '../../../returns/api'
import { claimHeldOf, claimMissingOf, claimPieceOf, claimPiecesOf, claimRefusalOf, claimStartOf, complaintBodyOf, pieceWordsOf, reasonWordsOf, returnBodyOf, type OfficeClaimState } from './model'

/**
 * owr-s2-33 (W-14f; prototype ship.js:188-193 `claimModal`, ship.js:125 `claimAdd`) — the office order's "Log a complaint or a return":
 * the ONE window (lib/order-claim) saved through the EXISTING commands — POST /quality/complaints (with the complaint's required
 * channel, no default) and POST /sales/returns (one line of this order, one piece, the reason from the factory's list). Nothing new
 * stored, no new write path. Made-up data only (Seed Racing, SEED-SO-0101).
 */

const ORDER = { id: 'so-101', companyId: 'co-1', partyId: 'party-seed-racing' }
const BOTH = { complaintsLog: true, returnsManage: true }

const line = (over: Partial<ReturnableLine> = {}): ReturnableLine => ({
  kind: 'SHIPPED',
  invoiceLineId: null,
  salesOrderLineId: 'sol-1',
  size: '52',
  description: 'Race suit',
  order: { id: ORDER.id, number: 'SEED-SO-0101', lineSeq: 1 },
  invoice: null,
  style: null,
  colourway: null,
  ppe: false,
  sold: 2,
  taken: 0,
  shippedLeft: 2,
  left: 2,
  currency: 'EUR',
  deliveredOn: '2026-11-20',
  batchNumbers: [],
  siteId: 'site-1',
  warning: null,
  ...over,
})
const state = (over: Partial<OfficeClaimState> = {}): OfficeClaimState => ({ ...claimStartOf(BOTH), ...over })
const ready = (lines: ReturnableLine[]) => ({ state: 'ready' as const, lines })

describe('the window opens on the kind the reader may save (the design\'s first card: a complaint)', () => {
  it('a complaint for who may log one; a return when only a return is theirs; nothing picked, nothing typed', () => {
    expect(claimStartOf(BOTH)).toMatchObject({ kind: 'COMPLAINT', channel: '', pieceKey: '', reasonCode: '', text: '', busy: false, failed: null })
    expect(claimStartOf({ returnsManage: true }).kind).toBe('RETURN')
    expect(claimStartOf({ complaintsLog: true }).kind).toBe('COMPLAINT')
    expect(claimStartOf(BOTH).returnable).toEqual({ state: 'idle', lines: null })
  })
})

describe('Save waits only for a right, the pieces\' read or a return with nothing left; the rest is said on the press', () => {
  it('the right of the kind (each command\'s own)', () => {
    expect(claimHeldOf(state(), { returnsManage: true }, ORDER.id)).toBe('office.held.mayComplaint')
    expect(claimHeldOf(state({ kind: 'RETURN' }), { complaintsLog: true }, ORDER.id)).toBe('office.held.mayReturn')
    expect(claimHeldOf(state(), BOTH, ORDER.id)).toBeNull()
  })

  it('a return: reading, then nothing of this order left to come back', () => {
    expect(claimHeldOf(state({ kind: 'RETURN', returnable: { state: 'loading', lines: null } }), BOTH, ORDER.id)).toBe('reading')
    expect(claimHeldOf(state({ kind: 'RETURN', returnable: ready([line({ left: 0 })]) }), BOTH, ORDER.id)).toBe('office.held.nothing')
    expect(claimHeldOf(state({ kind: 'RETURN', returnable: ready([line()]) }), BOTH, ORDER.id)).toBeNull()
  })

  it('a complaint: how it came in first (never a default), then the words', () => {
    expect(claimMissingOf(state({ text: 'The left sleeve of suit 2 is too short' }), ORDER.id)).toBe('office.held.channel')
    expect(claimMissingOf(state({ channel: 'PHONE' }), ORDER.id)).toBe('office.held.text')
    expect(claimMissingOf(state({ channel: 'PHONE', text: '   ' }), ORDER.id)).toBe('office.held.text')
    expect(claimMissingOf(state({ channel: 'PHONE', text: 'Too short' }), ORDER.id)).toBeNull()
  })

  it('a return: the piece (when more than one), the reason, the words', () => {
    const two = ready([line(), line({ salesOrderLineId: 'sol-2', description: 'Gloves', size: 'M' })])
    expect(claimMissingOf(state({ kind: 'RETURN', returnable: two, text: 'x' }), ORDER.id)).toBe('office.held.piece')
    expect(claimMissingOf(state({ kind: 'RETURN', returnable: ready([line()]), text: 'x' }), ORDER.id)).toBe('office.held.reason')
    expect(claimMissingOf(state({ kind: 'RETURN', returnable: ready([line()]), reasonCode: 'FIT' }), ORDER.id)).toBe('office.held.text')
    expect(claimMissingOf(state({ kind: 'RETURN', returnable: two, pieceKey: 'sol-2|M', reasonCode: 'FIT', text: 'x' }), ORDER.id)).toBeNull()
  })
})

describe('the pieces: this order\'s, still to come back; one piece needs no pick', () => {
  it('only this order\'s lines with something left; the only one is chosen by itself', () => {
    const rows = claimPiecesOf([line(), line({ salesOrderLineId: 'sol-9', order: { id: 'so-other', number: 'SEED-SO-0102', lineSeq: 1 } }), line({ salesOrderLineId: 'sol-3', left: 0 })], ORDER.id)
    expect(rows.map((row) => row.salesOrderLineId)).toEqual(['sol-1'])
    expect(claimPieceOf(state({ returnable: ready([line()]) }), ORDER.id)?.salesOrderLineId).toBe('sol-1')
    expect(claimPieceOf(state({ returnable: ready([line(), line({ salesOrderLineId: 'sol-2' })]) }), ORDER.id)).toBeNull()
    expect(pieceWordsOf(line(), (size) => `size ${size}`)).toBe('Race suit · size 52')
    expect(pieceWordsOf(line({ size: null }), (size) => `size ${size}`)).toBe('Race suit')
    expect(reasonWordsOf({ labelIt: 'Non veste', labelEn: 'Does not fit' }, 'it')).toBe('Non veste')
  })
})

describe('both saves go through the EXISTING commands, with only what they take', () => {
  it('POST /quality/complaints: this order\'s company and customer, the channel, the line, the order (+ the row\'s shipment)', () => {
    const body = complaintBodyOf(ORDER, { channel: 'EMAIL', text: '  The left sleeve of suit 2 is too short ' }, null)
    expect(body).toEqual({ companyId: 'co-1', partyId: 'party-seed-racing', channel: 'EMAIL', description: 'The left sleeve of suit 2 is too short', salesOrderId: 'so-101' })
    expect(complaintBodyOf(ORDER, { channel: 'VISIT', text: 'x' }, 'sh-12')).toMatchObject({ shipmentId: 'sh-12', channel: 'VISIT' })
    expect([...OFFICE_CHANNELS]).toEqual(['PHONE', 'EMAIL', 'RETURN', 'VISIT'])
  })

  it('POST /sales/returns: ONE line of this order (the order line and size, or the invoice line), one piece, the reason and its note', () => {
    expect(returnBodyOf(ORDER, line(), { reasonCode: 'FIT', text: ' Too short ' })).toEqual({
      companyId: 'co-1',
      partyId: 'party-seed-racing',
      salesOrderId: 'so-101',
      lines: [{ salesOrderLineId: 'sol-1', size: '52', quantity: 1, reasonCode: 'FIT', reasonNote: 'Too short' }],
    })
    expect(returnBodyOf(ORDER, line({ kind: 'INVOICED', invoiceLineId: 'il-7' }), { reasonCode: 'DEFECT', text: 'x' }).lines).toEqual([{ invoiceLineId: 'il-7', quantity: 1, reasonCode: 'DEFECT', reasonNote: 'x' }])
  })

  it('the container writes through logComplaint / createReturn only (one Idempotency-Key per body); it reads this order\'s returnable lines', () => {
    const door = readFileSync(new URL('./OfficeClaimDoor.tsx', import.meta.url), 'utf8')
    expect(door).toContain('written = logComplaint(api, body, keyFor(body))')
    expect(door).toContain('written = createReturn(api, body, keyFor(body))')
    expect(door).toContain('listReturnable(api, { companyId: order.companyId, partyId: order.partyId, salesOrderId: order.id, ...(shipmentId ? { shipmentId } : {}) })')
    expect(door).toContain("from '../../../../../lib/order-claim/view/ClaimWindow'")
    expect(door).not.toMatch(/api\.(post|put|patch|request)\(/)
    expect(door).toContain("channel: state.kind === 'COMPLAINT' ? { codes: OFFICE_CHANNELS, value: state.channel } : null")
  })

  it('a refusal in our words: the command said no, or did not answer', () => {
    expect(claimRefusalOf(new Error('offline'))).toBe('office.failed')
  })
})

describe('every word of the office door in en AND it', () => {
  it('office.held.*, office.refused, office.failed, reading', () => {
    const keys = ['office.held.mayComplaint', 'office.held.mayReturn', 'office.held.nothing', 'office.held.channel', 'office.held.piece', 'office.held.reason', 'office.held.text', 'office.refused', 'office.failed', 'reading', 'size']
    for (const locale of ['en', 'it'] as const) for (const key of keys) expect(CATALOGUE[locale][CLAIM_NS]?.[key], `${locale} ${key}`).toBeTruthy()
    expect(CATALOGUE.en[CLAIM_NS]?.['office.held.channel']).toBe('Choose how it came in first.')
  })
})

describe('the order page\'s door: ONE "Log a complaint or a return…" replaces the two doors to the big forms (P/ship.js:168)', () => {
  const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
  it('the Shipments acts mount the ONE window (the row\'s shipment, or the order); the two big-form doors are gone', () => {
    const acts = source('../use-shipments-acts.ts')
    // owr-s2-36 step 2 (pins moved, look round 6 "No-subject"): the door gets the subject and composes "<number> · <subject>", else "· New order".
    expect(acts).toContain('return createElement(OfficeClaimDoor, { key, order, subject: input.subject, shipmentId: after.shipmentId, can: input.can, onDone: done, onClose: close })')
    expect(source('./OfficeClaimDoor.tsx')).toContain("title: orderTitleWith(order.number, subject, f('owr.band.newOrder')),")
    expect(acts).not.toMatch(/NewReturnDoor|LogComplaintDoor/)
    for (const gone of ['../../../returns/NewReturnDoor.tsx', '../../../../quality/complaints/LogComplaintDoor.tsx']) expect(existsSync(new URL(gone, import.meta.url)), gone).toBe(false)
    expect(source('../OrderRecord.tsx')).toContain('claimSubject.current = flow.model?.subject ?? null')
  })

  it('the head\'s button wears the design\'s alert icon; its words in en AND it; the old words are gone', () => {
    expect(source('../shipments/view/AfterSalesSection.tsx')).toContain('<AlertTriangle size={14} aria-hidden /> {say(door.label)}')
    expect(CATALOGUE.en['order-shipments']?.['after.act.case']).toBe('Log a complaint or a return…')
    expect(CATALOGUE.it['order-shipments']?.['after.act.case']).toBe('Registra un reclamo o un reso…')
    for (const key of ['after.act.return', 'after.act.complaint', 'after.held.return', 'ships.act.return', 'ships.act.complaint', 'after.done.complaintPhotos_one']) expect(CATALOGUE.en['order-shipments']?.[key], key).toBeUndefined()
  })
})
