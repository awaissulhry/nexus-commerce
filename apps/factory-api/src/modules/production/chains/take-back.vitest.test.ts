import { describe, expect, it } from 'vitest'
import { UNDO_WINDOW_MS, type ScanFact, type ScanOperation } from '@nexus/factory-domain/production/scans/rules'
import { officeTakeBackRefusal, type OfficeTakeBackFacts } from './take-back'

/**
 * owr-s5-2 step 4 — the rule of the office's "−12" (./take-back.ts; R6 D1; P/lines.js chainSelBar): only a count THIS office person
 * entered on a chain, right after it, while no later step took the bundle. KEEP: a worker's own count (piece pay) and a team leader's
 * entry are never the office's to take back (written, run at the end: the Owner's rule). Every id is made up.
 */

const ME = '0190a000-0000-7000-8000-0000000000a1'
const SOMEONE_ELSE = '0190a000-0000-7000-8000-0000000000a2'
const WORKER = '0190a000-0000-7000-8000-0000000000a3'
const BUNDLE = '0190a000-0000-7000-8000-0000000000b1'
const TABLET = '0190a000-0000-7000-8000-0000000000d1'
const COUNTED = new Date('2026-11-30T09:00:00.000Z')
const later = (ms: number) => new Date(COUNTED.getTime() + ms)

const op = (id: string, seq: number): ScanOperation => ({ id, seq, code: `OP-${seq}`, name: `Step ${seq}`, scanRequired: true, workCentreKind: 'SEWING', unplanned: false }) as ScanOperation
const OPERATIONS = [op('op-cut', 10), op('op-sew', 20), op('op-qc', 30)]

type OfficeScan = ScanFact & { readonly reason: string | null; readonly subcontractReceiptLineId: string | null }
const scan = (over: Partial<OfficeScan> & { readonly id: string }): OfficeScan => ({
  kind: 'REPORT',
  bundleId: BUNDLE,
  workOrderOperationId: 'op-cut',
  correctsId: null,
  goodQuantity: 5,
  scrapQuantity: 0,
  reworkQuantity: 0,
  workerId: WORKER,
  stationId: null,
  deviceId: null,
  clientScanId: `send-${over.id}`,
  deviceTime: null,
  serverTime: COUNTED,
  reason: 'Entered in the office: counted on the chain',
  subcontractReceiptLineId: null,
  ...over,
})

const target = scan({ id: 'count-1' })
const facts = (over: Partial<OfficeTakeBackFacts> = {}): OfficeTakeBackFacts => ({
  workOrder: { number: 'SEED-WO-0001', status: 'IN_PROGRESS' },
  target,
  operations: OPERATIONS,
  scans: [target],
  enteredById: ME,
  actorId: ME,
  now: later(30_000),
  ...over,
})
const codeOf = (over: Partial<OfficeTakeBackFacts> = {}) => officeTakeBackRefusal(facts(over))?.code ?? null

describe('owr-s5-2 — the office takes back its own count on a chain ("−12")', () => {
  it('its own count, right after it, nothing later on the bundle: taken back', () => {
    expect(codeOf()).toBeNull()
    expect(codeOf({ now: later(UNDO_WINDOW_MS) })).toBeNull()
  })

  it('WALL (KEEP: piece pay): a worker\'s own count on a tablet, or a team leader\'s entry, is never the office\'s', () => {
    const own = scan({ id: 'floor-1', deviceId: TABLET, reason: null })
    expect(codeOf({ target: own, scans: [own], enteredById: null })).toBe('NOT_YOURS')
    const lead = scan({ id: 'lead-1', deviceId: TABLET, reason: 'Entered by the team leader: the badge was missing' })
    expect(codeOf({ target: lead, scans: [lead], enteredById: null })).toBe('NOT_YOURS')
    // An outside operation's report (its subcontract receipt line) is not an office count either.
    const outside = scan({ id: 'out-1', subcontractReceiptLineId: '0190a000-0000-7000-8000-0000000000e1', workerId: null })
    expect(codeOf({ target: outside, scans: [outside] })).toBe('NOT_YOURS')
  })

  it('WALL: another office person\'s count, or one whose entry nobody recorded, is not yours', () => {
    expect(codeOf({ enteredById: SOMEONE_ELSE })).toBe('NOT_YOURS')
    expect(codeOf({ enteredById: null })).toBe('NOT_YOURS')
  })

  it('WALL: after the Undo time it is too late', () => {
    expect(codeOf({ now: later(UNDO_WINDOW_MS + 1) })).toBe('UNDO_TOO_LATE')
  })

  it('a later step that took the bundle holds it; taken back already; not a report; a work order not open; none on record', () => {
    const sewn = scan({ id: 'sew-1', workOrderOperationId: 'op-sew', serverTime: later(10_000) })
    expect(codeOf({ scans: [target, sewn] })).toBe('NEXT_REPORTED')
    const sewnBack = scan({ id: 'sew-undo', kind: 'UNDO', workOrderOperationId: 'op-sew', correctsId: 'sew-1', goodQuantity: 0 })
    expect(codeOf({ scans: [target, sewn, sewnBack] })).toBeNull()
    const undone = scan({ id: 'undo-1', kind: 'UNDO', correctsId: 'count-1', goodQuantity: 0 })
    expect(codeOf({ scans: [target, undone] })).toBe('VOIDED_ALREADY')
    expect(codeOf({ target: undone, scans: [target, undone] })).toBe('NOT_A_REPORT')
    expect(codeOf({ workOrder: { number: 'SEED-WO-0001', status: 'COMPLETED' } })).toBe('WORK_ORDER_NOT_OPEN')
    // owr-s5-ov-c1 (BLOCKS.md C15): the take-back is an UNDO — a work order ON_HOLD lets it pass (a hold stops new work, not mending).
    expect(codeOf({ workOrder: { number: 'SEED-WO-0001', status: 'ON_HOLD' } })).toBeNull()
    expect(codeOf({ target: null })).toBe('UNKNOWN_SCAN')
  })

  it('the words never name a person', () => {
    const words = JSON.stringify([officeTakeBackRefusal(facts({ enteredById: SOMEONE_ELSE })), officeTakeBackRefusal(facts({ now: later(UNDO_WINDOW_MS * 2) }))])
    expect(words).not.toContain(SOMEONE_ELSE)
    expect(words).not.toContain(WORKER)
  })
})
