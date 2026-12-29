import { describe, expect, it } from 'vitest'
import { OVERRIDE_CODE } from '../core/overrides'
import { movedIntoAt, type MoveFact } from './baskets/place'
import { bundleRunningCheck } from './offstandard/rules'
import { CLIENT_SCAN_ID, correctionApprovalRefusal, correctionAskRefusal, notYoursCheck, standingKey, type ScanFact, type ScanOperation, type Viewer } from './scans/rules'
import { otherRunningCheck, placeWords, switchClientId, switchPauseNote } from './terminal/rules'

/**
 * owr-s5-ov-c3 (BLOCKS.md C22, C37, C38; the Owner 12-04: a business stop is a warning a person passes with a reason and an audit; hard
 * stops only for walls, money / integrity, rights and four eyes) — the pure parts:
 *   C22  "B-1 runs: pause it and start this?" (OTHER_RUNNING on a START / RESUME, BUNDLE_RUNNING on an off-standard tile) and the note
 *        and client id of the PAUSE the switch writes
 *   C37  a team leader asks a correction of another person's report (`forOther`): NOT_YOURS is the API's warning, every other check stays
 *   C38  a correction judged by the site's checks (`guarded`): W1's strict caps no longer refuse it; more than the bundle's own garments
 *        still does; a hand move into the report's step is read as of the report's moment (movedIntoAt)
 * Made-up ids, names and times.
 */

const place = { bundleCode: 'B-0001', operation: { seq: 20, name: 'Sew' } }

describe('C22: one bundle at a time is a warning ("pause it and start this?")', () => {
  it('OTHER_RUNNING and BUNDLE_RUNNING are passable warnings in the floor\'s short words; their codes are the kit\'s', () => {
    expect(otherRunningCheck(place, 'WORKER')).toEqual({ code: 'OTHER_RUNNING', words: 'You run bundle B-0001 at Op 20 Sew: pause it and start this?', said: { en: 'You run bundle B-0001 at Op 20 Sew: pause it and start this?', it: 'Hai in corso il pacco B-0001 all’operazione 20 Sew: lo metti in pausa e inizi questo?' }, overridable: true })
    expect(otherRunningCheck(place, 'STATION').words).toBe('This station runs bundle B-0001 at Op 20 Sew: pause it and start this?')
    expect(bundleRunningCheck(placeWords(place))).toEqual({ code: 'BUNDLE_RUNNING', words: 'B-0001 at Op 20 runs: pause it and start this?', said: { en: 'B-0001 at Op 20 runs: pause it and start this?', it: 'B-0001 all’operazione 20 è in corso: lo metti in pausa e inizi questo?' }, overridable: true })
    for (const code of ['OTHER_RUNNING', 'BUNDLE_RUNNING', 'NOT_YOURS']) expect(OVERRIDE_CODE.test(code)).toBe(true)
  })

  it('the switch\'s PAUSE: a note of what it paused for, a client id the scans accept (unique per act)', () => {
    expect(switchPauseNote({ bundleCode: 'B-0002', operation: { seq: 30, name: 'Press' } })).toBe('Paused to start B-0002 at Op 30.')
    expect(switchPauseNote('off-standard time (Cleaning)')).toBe('Paused to start off-standard time (Cleaning).')
    const id = switchClientId('0193b6a2-5f3c-7d4e-9a10-1234567890ab')
    expect(id).toBe('switch:0193b6a2-5f3c-7d4e-9a10-1234567890ab')
    expect(CLIENT_SCAN_ID.test(id)).toBe(true)
  })
})

// A routing of three scanned steps: 10 cut, 20 sew, 30 pack. One bundle of 10 garments.
const op = (id: string, seq: number, kind: ScanOperation['workCentreKind']): ScanOperation => ({ id, seq, code: `OP-${seq}`, name: `Operation ${seq}`, scanRequired: true, workCentreKind: kind })
const OPS = [op('o10', 10, 'CUTTING'), op('o20', 20, 'SEWING'), op('o30', 30, 'PACKING')]
const T0 = new Date('2026-12-04T08:00:00.000Z')
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000)
let next = 0
const scan = (values: Partial<ScanFact> & Pick<ScanFact, 'workOrderOperationId'>): ScanFact => ({
  id: `s${++next}`,
  kind: 'REPORT',
  bundleId: 'B1',
  correctsId: null,
  goodQuantity: 0,
  scrapQuantity: 0,
  reworkQuantity: 0,
  workerId: 'omar',
  stationId: 'sew-01',
  deviceId: 'tab-1',
  clientScanId: `client-${next}`,
  deviceTime: null,
  serverTime: T0,
  ...values,
})
const omar: Viewer = { scanSubject: 'WORKER', workerId: 'omar', stationId: 'sew-01' }
const lead: Viewer = { scanSubject: 'WORKER', workerId: 'tilde', stationId: 'sew-02' }
const bundle = { code: 'BN-OV-C3', quantity: 10 }
const workOrder = { number: 'WO-00777', status: 'IN_PROGRESS' as const }

describe('C37: a team leader asks a correction for the person who took the report', () => {
  const cut = scan({ workOrderOperationId: 'o10', goodQuantity: 8, workerId: 'anna', stationId: 'cut-01' })
  const sewn = scan({ workOrderOperationId: 'o20', goodQuantity: 8 })
  const ask = (overrides: Partial<Parameters<typeof correctionAskRefusal>[0]> = {}) =>
    correctionAskRefusal({ workOrder, bundle, target: sewn, operations: OPS, scans: [cut, sewn], counts: { good: 7, scrap: 0, rework: 0 }, lines: [], targetLines: [], viewer: lead, pending: false, ...overrides })

  it('without the right: NOT_YOURS as before; with it (forOther): not refused here — the API asks NOT_YOURS as a warning', () => {
    expect(ask()).toMatchObject({ code: 'NOT_YOURS' })
    expect(ask({ forOther: true })).toBeNull()
    expect(notYoursCheck(lead)).toMatchObject({ code: 'NOT_YOURS', overridable: true })
    expect(notYoursCheck(lead).words).toContain('another person decides it')
    expect(notYoursCheck({ scanSubject: 'STATION' }).words).toContain("another station's")
    expect(JSON.stringify(notYoursCheck(lead))).not.toContain('omar')
  })

  it('every other check stays: a pending ask, an undone report, the same counts, a work order not open', () => {
    expect(ask({ forOther: true, pending: true })).toMatchObject({ code: 'ASKED_ALREADY' })
    const undone = scan({ workOrderOperationId: 'o20', kind: 'UNDO', correctsId: sewn.id })
    expect(ask({ forOther: true, scans: [cut, sewn, undone] })).toMatchObject({ code: 'VOIDED_ALREADY' })
    expect(ask({ forOther: true, counts: { good: 8, scrap: 0, rework: 0 } })).toMatchObject({ code: 'SAME_COUNTS' })
    expect(ask({ forOther: true, workOrder: { number: 'WO-00777', status: 'COMPLETED' } })).toMatchObject({ code: 'WORK_ORDER_NOT_OPEN' })
    // The worker's own ask needs nothing of this.
    expect(ask({ viewer: omar })).toBeNull()
  })
})

describe('C38 (BUG): a correction judged by the site\'s checks, not W1\'s strict caps', () => {
  const cut = scan({ workOrderOperationId: 'o10', goodQuantity: 8, workerId: 'anna', stationId: 'cut-01' })
  const sewn = scan({ workOrderOperationId: 'o20', goodQuantity: 8 })
  const packed = scan({ workOrderOperationId: 'o30', goodQuantity: 8, workerId: 'luca', stationId: 'pack-01' })
  const ask = (overrides: Partial<Parameters<typeof correctionAskRefusal>[0]> = {}) =>
    correctionAskRefusal({ workOrder, bundle, target: sewn, operations: OPS, scans: [cut, sewn], counts: { good: 9, scrap: 0, rework: 0 }, lines: [], targetLines: [], viewer: omar, pending: false, ...overrides })

  it('more than the step before passed: W1 refused it (MORE_THAN_PASSED); guarded it passes here (the approval asks the site\'s checks)', () => {
    expect(ask()).toMatchObject({ code: 'MORE_THAN_PASSED' })
    expect(ask({ guarded: true })).toBeNull()
  })

  it('the step before not reported: W1 refused it (PREVIOUS_NOT_REPORTED); guarded it passes here', () => {
    expect(ask({ scans: [sewn] })).toMatchObject({ code: 'PREVIOUS_NOT_REPORTED' })
    expect(ask({ scans: [sewn], guarded: true })).toBeNull()
  })

  it('fewer good than the next step took: W1 refused it (LESS_THAN_TAKEN); guarded it passes here — the approval decides', () => {
    expect(ask({ scans: [cut, sewn, packed], counts: { good: 7, scrap: 0, rework: 0 } })).toMatchObject({ code: 'LESS_THAN_TAKEN' })
    expect(ask({ scans: [cut, sewn, packed], counts: { good: 7, scrap: 0, rework: 0 }, guarded: true })).toBeNull()
    expect(
      correctionApprovalRefusal({ workOrder, bundle, target: sewn, operations: OPS, scans: [cut, sewn, packed], counts: { good: 7, scrap: 0, rework: 0 }, lines: [], targetLines: [], status: 'PENDING', approverInvolved: false, guarded: true }),
    ).toBeNull()
  })

  it('KEEP: more than the bundle\'s own garments, no count, the same counts — refused guarded too; four eyes stay', () => {
    expect(ask({ guarded: true, counts: { good: 11, scrap: 0, rework: 0 } })).toMatchObject({ code: 'MORE_THAN_PASSED' })
    expect(ask({ guarded: true, scans: [sewn], counts: { good: 11, scrap: 0, rework: 0 } })).toMatchObject({ code: 'MORE_THAN_BUNDLE' })
    expect(ask({ guarded: true, counts: { good: 0, scrap: 0, rework: 0 } })).toMatchObject({ code: 'NO_COUNT' })
    expect(ask({ guarded: true, counts: { good: 8, scrap: 0, rework: 0 } })).toMatchObject({ code: 'SAME_COUNTS' })
    expect(
      correctionApprovalRefusal({ workOrder, bundle, target: sewn, operations: OPS, scans: [cut, sewn], counts: { good: 9, scrap: 0, rework: 0 }, lines: [], targetLines: [], status: 'PENDING', approverInvolved: true, guarded: true }),
    ).toMatchObject({ code: 'SELF_APPROVAL' })
  })
})

describe('C38: a hand move into the report\'s step, read as of the report\'s moment (movedIntoAt)', () => {
  const route = OPS.map((entry) => ({ id: entry.id, seq: entry.seq, scanRequired: true }))
  const move = (id: string, toOperationId: string | null, minute: number, extra: Partial<MoveFact> = {}): MoveFact => ({ id, kind: 'FORWARD', fromOperationId: 'o10', toOperationId, undoesId: null, serverTime: at(minute), ...extra })
  const standingOf = (...scans: ScanFact[]) => new Map(scans.map((entry) => [standingKey(entry.bundleId, entry.workOrderOperationId), entry]))

  it('moved by hand into Pack before Pack reported: moved in; a report with no move before it: not', () => {
    const cut = scan({ workOrderOperationId: 'o10', goodQuantity: 8, serverTime: at(0) })
    const packed = scan({ workOrderOperationId: 'o30', goodQuantity: 8, serverTime: at(10) })
    expect(movedIntoAt(route, standingOf(cut, packed), 'B1', [move('m1', 'o30', 5)], packed)).toBe(true)
    expect(movedIntoAt(route, standingOf(cut, packed), 'B1', [], packed)).toBe(false)
  })

  it('a move after the report, a move undone before it, or a move into another step: not moved in', () => {
    const cut = scan({ workOrderOperationId: 'o10', goodQuantity: 8, serverTime: at(0) })
    const sewn = scan({ workOrderOperationId: 'o20', goodQuantity: 8, serverTime: at(10) })
    expect(movedIntoAt(route, standingOf(cut, sewn), 'B1', [move('m1', 'o20', 15)], sewn)).toBe(false)
    expect(movedIntoAt(route, standingOf(cut, sewn), 'B1', [move('m1', 'o20', 3), move('u1', null, 4, { kind: 'UNDO', undoesId: 'm1' })], sewn)).toBe(false)
    expect(movedIntoAt(route, standingOf(cut, sewn), 'B1', [move('m1', 'o30', 3)], sewn)).toBe(false)
    expect(movedIntoAt(route, standingOf(cut, sewn), 'B1', [move('m1', 'o20', 3)], sewn)).toBe(true)
  })
})
