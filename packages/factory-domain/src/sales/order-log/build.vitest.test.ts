import { describe, expect, it } from 'vitest'
import { BASKET_MOVE_ACTION, basketMoveValues, buildOrderLog, decodeLogCursor, encodeLogCursor, valuesOf, type LogAuditRow, type LogContext } from './build' // owr-s2-32 step 2: + basket moves
import { DESIGNERS_SHARE_ACTION, DESIGNERS_STOP_ACTION, PICTURE_SET_ACTION, SENT_LINE_PUT_BACK_ACTION, SENT_PEOPLE_CHANGED_ACTION } from './faces'

/** owb- (order workflow, b3.1): the ONE log's builder — three faces, the allow-list, typed values only. Made-up names only. */
const ALPHA = 'party-brand-alpha'
const ORDER = '0195f5d0-0000-7000-8000-0000000000a1'
const LINE = '0195f5d0-0000-7000-8000-0000000000a2'
const FILE_SHARED = '0195f5d0-0000-7000-8000-0000000000f1'
const FILE_OFFICE = '0195f5d0-0000-7000-8000-0000000000f2'
const row = (over: Partial<LogAuditRow> & Pick<LogAuditRow, 'id' | 'at' | 'action'>): LogAuditRow => ({ audience: 'OFFICE', actorId: 'user-sam', recordType: 'SalesOrder', recordId: ORDER, before: null, after: null, reason: null, ...over })

const ROWS: LogAuditRow[] = [
  row({ id: '0195f5d0-0000-7000-8000-000000000001', at: '2026-11-20T09:00:00.000Z', action: 'portalOrdering.send', recordType: 'PortalOrderRequest', audience: 'PARTNER', actorId: 'user-bianca', before: { status: 'DRAFT' }, after: { status: 'SENT' } }),
  row({ id: '0195f5d0-0000-7000-8000-000000000002', at: '2026-11-21T09:00:00.000Z', action: 'orders.changePromise', after: { previous: '2026-12-01', promiseDate: '2026-12-08' }, reason: 'Made-up office note: the supplier of the lining is late' }),
  row({ id: '0195f5d0-0000-7000-8000-000000000003', at: '2026-11-22T09:00:00.000Z', action: 'orders.priority', after: { priorityLevel: 'URGENT', urgentReason: 'Made-up rush for a race' } }),
  row({ id: '0195f5d0-0000-7000-8000-000000000004', at: '2026-11-23T09:00:00.000Z', action: 'production.baskets.move', audience: 'FLOOR', actorId: 'worker-pia', recordType: 'SalesOrderLine', recordId: LINE }),
  row({ id: '0195f5d0-0000-7000-8000-000000000005', at: '2026-11-24T09:00:00.000Z', action: 'portalOrdering.takePrices', recordType: 'PortalOrderRequest', audience: 'PARTNER', actorId: 'user-bianca', after: { prices: [{ lineId: LINE, unitPrice: { minor: 48000, currency: 'EUR' } }] } }),
  row({ id: '0195f5d0-0000-7000-8000-000000000006', at: '2026-11-25T09:00:00.000Z', action: PICTURE_SET_ACTION, before: { pictureFileId: FILE_OFFICE }, after: { pictureFileId: FILE_SHARED } }),
  row({ id: '0195f5d0-0000-7000-8000-000000000007', at: '2026-11-26T09:00:00.000Z', action: 'files.completeUpload', recordType: 'StoredFile', recordId: FILE_OFFICE }),
  row({ id: '0195f5d0-0000-7000-8000-000000000008', at: '2026-11-27T09:00:00.000Z', action: 'orders.markReady', before: { status: 'IN_PRODUCTION' }, after: { status: 'READY' } }),
]
const base: Omit<LogContext, 'door' | 'gate'> = {
  names: new Map([['user-sam', 'Sam Sales'], ['user-bianca', 'Bianca Buyer'], ['worker-pia', 'Pia Stitcher']]),
  actorParties: new Map([['user-bianca', ALPHA]]),
  departments: new Map([['0195f5d0-0000-7000-8000-000000000004', 4]]),
  labels: new Map([[ORDER, 'SO-2026-0042'], [LINE, 'Line 1'], [FILE_OFFICE, 'made-up price list.pdf']]),
}

describe('buildOrderLog: one log, three faces', () => {
  it('office: every row, newest first, names (a worker behind a closed gate: the department), the reason, typed values', () => {
    const rows = buildOrderLog(ROWS, { ...base, door: 'office', gate: { workerNamesOpen: true }, hiddenWorkerRows: new Set(['0195f5d0-0000-7000-8000-000000000004']) })
    expect(rows.map((entry) => entry.id.slice(-1))).toEqual(['8', '7', '6', '5', '4', '3', '2', '1'])
    expect(rows.find((entry) => entry.action === 'PROMISE_MOVED')).toMatchObject({ who: { face: 'PERSON', name: 'Sam Sales' }, from: { kind: 'DATE', date: '2026-12-01' }, to: { kind: 'DATE', date: '2026-12-08' }, reason: 'Made-up office note: the supplier of the lining is late' })
    expect(rows.find((entry) => entry.id.endsWith('4'))?.who).toEqual({ face: 'DEPARTMENT', name: null, departmentNo: 4 })
    expect(rows.find((entry) => entry.action === 'READY')).toMatchObject({ from: { kind: 'LIFE', life: 'IN_PRODUCTION' }, to: { kind: 'LIFE', life: 'READY_TO_SHIP' }, icon: 'package-check', subject: { kind: 'ORDER', label: 'SO-2026-0042' } })
  })

  it('portal: the ALLOW-list only; "The factory" for every factory person; no reason, no office note, no worker, no price; a file only when shared', () => {
    const rows = buildOrderLog(ROWS, { ...base, door: 'portal', gate: { workerNamesOpen: false, viewerPartyId: ALPHA }, visibleFileIds: new Set([FILE_SHARED]) })
    expect(rows.map((entry) => entry.action)).toEqual(['READY', 'PICTURE_SET', 'PROMISE_MOVED', 'SENT'])
    for (const entry of rows) expect(entry.reason).toBeNull()
    expect(rows.find((entry) => entry.action === 'PROMISE_MOVED')?.who).toEqual({ face: 'THE_FACTORY', name: null, departmentNo: null })
    expect(rows.find((entry) => entry.action === 'SENT')?.who).toEqual({ face: 'PERSON', name: 'Bianca Buyer', departmentNo: null })
    // The picture's former file is office only: the customer reads "no picture", never its id.
    expect(rows.find((entry) => entry.action === 'PICTURE_SET')).toMatchObject({ from: { kind: 'PICTURE', fileId: null }, to: { kind: 'PICTURE', fileId: FILE_SHARED } })
    const said = JSON.stringify(rows)
    for (const secret of ['Pia', 'Sam', 'office note', 'rush', 'URGENT', '48000', 'EUR', 'price list', FILE_OFFICE]) expect(said, secret).not.toContain(secret)
  })

  it('a sent order answered with a quote says "Offer made" at both doors, and no status; made an order, it says "Confirmed"', () => {
    const answered = (as: 'ORDER' | 'QUOTE', action = 'portalOrdering.accept') => row({ id: '0195f5d0-0000-7000-8000-000000000011', at: '2026-11-21T10:00:00.000Z', action, recordType: 'PortalOrderRequest', before: { status: 'SENT' }, after: { status: 'ACCEPTED', as } })
    for (const door of ['office', 'portal'] as const) {
      const said = (one: LogAuditRow) => buildOrderLog([one], { ...base, door, gate: { workerNamesOpen: false, viewerPartyId: ALPHA } }).map(({ action, from, to }) => ({ action, from, to }))
      for (const action of ['portalOrdering.accept', 'portalOrdering.confirm']) expect(said(answered('QUOTE', action)), `${door} ${action}`).toEqual([{ action: 'OFFER_MADE', from: null, to: null }])
      expect(said(answered('ORDER')), door).toEqual([{ action: 'CONFIRMED', from: { kind: 'LIFE', life: 'SENT' }, to: { kind: 'LIFE', life: 'CONFIRMED' } }])
    }
  })

  it('our no says its own word at both doors, never that the order was withdrawn', () => {
    const no = row({ id: '0195f5d0-0000-7000-8000-000000000012', at: '2026-11-21T11:00:00.000Z', action: 'portalOrdering.refuse', recordType: 'PortalOrderRequest', before: { status: 'SENT' }, after: { status: 'REFUSED' }, reason: 'Made-up reason' })
    const theirs = row({ id: '0195f5d0-0000-7000-8000-000000000013', at: '2026-11-21T12:00:00.000Z', action: 'portalOrdering.withdraw', recordType: 'PortalOrderRequest', before: { status: 'SENT' }, after: { status: 'WITHDRAWN' } })
    for (const door of ['office', 'portal'] as const) {
      const said = (one: LogAuditRow) => buildOrderLog([one], { ...base, door, gate: { workerNamesOpen: false, viewerPartyId: ALPHA } }).map(({ action, from, to }) => ({ action, from, to }))
      expect(said(no), door).toEqual([{ action: 'REFUSED', from: null, to: null }])
      expect(said(theirs), door).toEqual([{ action: 'WITHDRAWN', from: { kind: 'LIFE', life: 'SENT' }, to: { kind: 'LIFE', life: 'WITHDRAWN' } }])
    }
  })

  it('portal: an order that was Ready and has a piece to mend says neither the step back nor Ready once more; the office reads both', () => {
    const status = (id: string, at: string, action: string, from: string, to: string) => row({ id: `0195f5d0-0000-7000-8000-0000000000${id}`, at: `2026-11-${at}T09:00:00.000Z`, action, before: { status: from }, after: { status: to } })
    const rows = [status('21', '20', 'orders.markReady', 'IN_PRODUCTION', 'READY'), status('22', '21', 'orders.markReady', 'READY', 'IN_PRODUCTION'), status('23', '22', 'orders.markReady', 'IN_PRODUCTION', 'READY'), status('24', '23', 'orders.markReady', 'READY', 'PARTLY_SHIPPED')]
    const seen = (door: 'portal' | 'office') => buildOrderLog(rows, { ...base, door, gate: { workerNamesOpen: false, viewerPartyId: ALPHA } }).map((entry) => entry.id.slice(-2))
    expect(seen('portal')).toEqual(['24', '21'])
    expect(seen('office')).toEqual(['24', '23', '22', '21'])
  })

  it('floor: "You" / "Office" / the department, never a name, never a reason', () => {
    const rows = buildOrderLog(ROWS, { ...base, door: 'floor', gate: { workerNamesOpen: true, viewerWorkerId: 'worker-ola' } })
    expect(new Set(rows.map((entry) => entry.who.face))).toEqual(new Set(['OFFICE', 'DEPARTMENT']))
    expect(rows.every((entry) => entry.who.name === null && entry.reason === null)).toBe(true)
    const mine = buildOrderLog(ROWS.filter((entry) => entry.audience === 'FLOOR'), { ...base, door: 'floor', gate: { workerNamesOpen: true, viewerWorkerId: 'worker-pia' } })
    expect(mine.map((entry) => entry.who)).toEqual([{ face: 'YOU', name: null, departmentNo: null }])
  })

  it('a price never becomes a log value, whatever the reader (no money kind exists)', () => {
    expect(valuesOf({ action: 'portalOrdering.takePrices', recordType: 'PortalOrderRequest', before: null, after: { prices: [{ unitPrice: { minor: 48000, currency: 'EUR' } }] } })).toEqual({ from: null, to: null })
    expect(valuesOf({ action: 'brandPrices.fromRequest', recordType: 'SalesOrder', before: { netAmount: 1 }, after: { netAmount: 2 } })).toEqual({ from: null, to: null })
    expect(valuesOf({ action: 'portalOrdering.addLines', recordType: 'PortalOrderRequest', before: null, after: { lines: [{}, {}] } })).toEqual({ from: null, to: { kind: 'COUNT', n: 2 } })
    expect(valuesOf({ action: 'orders.cancel', recordType: 'SalesOrder', before: { status: 'CONFIRMED' }, after: { status: 'CANCELLED' } })).toEqual({ from: { kind: 'LIFE', life: 'CONFIRMED' }, to: { kind: 'LIFE', life: 'WITHDRAWN' } })
  })
})

describe('a to-do made on the order', () => {
  it('the office reads that one was made, once for the people it went to, and never its words; no other door reads it', () => {
    const task = (id: string, at: string) => row({ id: `0195f5d0-0000-7000-8000-0000000000${id}`, at, action: 'tasks.create', after: { taskId: id, title: 'Made-up: ask about the bill' } })
    const rows = [task('a1', '2026-11-22T10:00:00.100Z'), task('a2', '2026-11-22T10:00:00.140Z'), task('a3', '2026-11-22T11:30:00.000Z')]
    const office = buildOrderLog(rows, { ...base, door: 'office', gate: { workerNamesOpen: true, viewerPartyId: ALPHA } })
    expect(office.map((entry) => [entry.action, entry.from, entry.to])).toEqual([['TASK_MADE', null, null], ['TASK_MADE', null, null]])
    expect(JSON.stringify(office)).not.toContain('bill')
    for (const door of ['portal', 'floor'] as const) expect(buildOrderLog(rows, { ...base, door, gate: { workerNamesOpen: true, viewerPartyId: ALPHA } })).toEqual([])
  })
})

describe('who sees an order on the floor', () => {
  it('"Restrict" says it before and after, for an order and for a request; without the fact it says nothing', () => {
    for (const recordType of ['SalesOrder', 'PortalOrderRequest'])
      expect(valuesOf({ action: 'orders.restrict', recordType, before: { floorRestricted: false }, after: { floorRestricted: true } })).toEqual({ from: { kind: 'FLOOR', who: 'DEPARTMENT' }, to: { kind: 'FLOOR', who: 'NAMED' } })
    expect(valuesOf({ action: 'orders.restrict', recordType: 'SalesOrder', before: null, after: {} })).toEqual({ from: null, to: null })
  })
})

describe('the page cursor', () => {
  it('round-trips a row\'s time and id; a cursor that is not ours is null', () => {
    const cursor = encodeLogCursor({ at: '2026-11-20T09:00:00.000Z', id: '0195f5d0-0000-7000-8000-000000000001' })
    expect(decodeLogCursor(cursor)).toEqual({ at: new Date('2026-11-20T09:00:00.000Z'), id: '0195f5d0-0000-7000-8000-000000000001' })
    for (const wrong of ['', 'x', '123', '12_not-an-id', undefined, null]) expect(decodeLogCursor(wrong as string | undefined)).toBeNull()
  })
})

// ---- owr-s2-32 step 2 (Today › Last changes; prototype office.js:51 "Basket B-0408" · "6 Packing → Ready to ship") ----------------------
describe('owr-s2-32 step 2 — a basket\'s code and its departments, ONLY for a reader that asks (rowLabels / stepDepartments)', () => {
  const STEP = { packing: 'step-packing', stitching: 'step-stitching' }
  const move = row({ id: '0195f5d0-0000-7000-8000-0000000000b1', at: '2026-11-30T09:00:00.000Z', action: BASKET_MOVE_ACTION, audience: 'FLOOR', actorId: 'worker-1', after: { bundleId: 'b1', code: 'B-0408', kind: 'FORWARD', from: STEP.packing, to: null } })
  const back = row({ id: '0195f5d0-0000-7000-8000-0000000000b2', at: '2026-11-30T09:01:00.000Z', action: BASKET_MOVE_ACTION, audience: 'FLOOR', actorId: 'worker-1', after: { bundleId: 'b1', code: 'B-0408', kind: 'BACK', from: STEP.packing, to: STEP.stitching } })
  const other = row({ id: '0195f5d0-0000-7000-8000-0000000000b3', at: '2026-11-30T09:02:00.000Z', action: 'orders.changePromise', after: { promiseDate: '2026-12-10', previous: '2026-12-01' } })
  const departments = new Map([[STEP.packing, 6], [STEP.stitching, 4]])
  const office = { ...base, door: 'office' as const, gate: { workerNamesOpen: false } }

  it('the move\'s from → to as the steps\' departments; to Ready to ship: that life; a step the map does not name: nothing', () => {
    expect(basketMoveValues(move, departments)).toEqual({ from: { kind: 'DEPT', no: 6 }, to: { kind: 'LIFE', life: 'READY_TO_SHIP' } })
    expect(basketMoveValues(back, departments)).toEqual({ from: { kind: 'DEPT', no: 6 }, to: { kind: 'DEPT', no: 4 } })
    expect(basketMoveValues(back, new Map())).toEqual({ from: null, to: null })
    expect(basketMoveValues(row({ id: 'x', at: '2026-11-30T09:00:00.000Z', action: BASKET_MOVE_ACTION, after: null }), departments)).toEqual({ from: null, to: null })
  })

  it('asked: the row\'s own label before the record\'s, the departments on the move — every other row as before', () => {
    const rows = buildOrderLog([move, back, other], { ...office, rowLabels: new Map([[move.id, 'B-0408'], [back.id, 'B-0408']]), stepDepartments: departments, labels: new Map([[ORDER, 'not this']]) })
    const byId = new Map(rows.map((entry) => [entry.id, entry]))
    expect(byId.get(move.id)).toMatchObject({ action: 'CHANGED_ON_FLOOR', subject: { kind: 'ORDER', label: 'B-0408' }, from: { kind: 'DEPT', no: 6 }, to: { kind: 'LIFE', life: 'READY_TO_SHIP' } })
    expect(byId.get(back.id)).toMatchObject({ from: { kind: 'DEPT', no: 6 }, to: { kind: 'DEPT', no: 4 } })
    expect(byId.get(other.id)).toMatchObject({ subject: { kind: 'ORDER', label: 'not this' }, from: { kind: 'DATE', date: '2026-12-01' }, to: { kind: 'DATE', date: '2026-12-10' } })
  })

  it('sent back to be worked again: its own word, with the reason, for the office only; moved back by mistake is a move', () => {
    const sentBack = row({ id: '0195f5d0-0000-7000-8000-0000000000b4', at: '2026-11-30T09:03:00.000Z', action: BASKET_MOVE_ACTION, audience: 'FLOOR', actorId: 'worker-1', reason: 'Zips', after: { bundleId: 'b1', code: 'B-0408', kind: 'BACK', reason: 'REDO', by: 'QUALITY', from: STEP.packing, to: STEP.stitching } })
    const mistake = row({ id: '0195f5d0-0000-7000-8000-0000000000b5', at: '2026-11-30T09:04:00.000Z', action: BASKET_MOVE_ACTION, audience: 'FLOOR', actorId: 'worker-1', after: { bundleId: 'b1', code: 'B-0408', kind: 'BACK', reason: 'MISTAKE', from: STEP.packing, to: STEP.stitching } })
    const said = new Map(buildOrderLog([sentBack, mistake], office).map((entry) => [entry.id, entry]))
    expect(said.get(sentBack.id)).toMatchObject({ action: 'SENT_BACK_ON_FLOOR', icon: 'factory', reason: 'Zips' })
    expect(said.get(mistake.id)).toMatchObject({ action: 'CHANGED_ON_FLOOR' })
    // The customer reads neither row, nor a word of it.
    expect(buildOrderLog([sentBack, mistake], { ...base, door: 'portal' as const, gate: { workerNamesOpen: false } })).toEqual([])
  })

  it('NOT asked (the order\'s own log, the portal, every other reader): the very same answer as before — no label, no from → to', () => {
    const before = buildOrderLog([move, back, other], office)
    for (const entry of before.filter((item) => item.action === 'CHANGED_ON_FLOOR')) expect([entry.subject.label, entry.from, entry.to]).toEqual(['SO-2026-0042', null, null]) // the record's label, as before
    expect(valuesOf(move)).toEqual({ from: null, to: null }) // valuesOf itself is unchanged
  })
})

describe('N16: the step shown, set by hand', () => {
  const shown = row({ id: '0195f5d0-0000-7000-8000-0000000000a1', at: '2026-12-16T09:10:00.000Z', action: 'orders.setStep', before: { step: 'READY', byHand: false }, after: { step: 'SHIPPED', byHand: true, facts: 'READY', shown: true, groupId: null }, reason: 'Made-up: the courier took it, the system is down' })
  const hidden = row({ id: '0195f5d0-0000-7000-8000-0000000000a2', at: '2026-12-16T10:10:00.000Z', action: 'orders.setStep', before: { step: 'SHIPPED', byHand: true }, after: { step: 'DELIVERED', byHand: true, facts: 'READY', shown: false, groupId: null }, reason: 'Made-up: office only' })
  const undone = row({ id: '0195f5d0-0000-7000-8000-0000000000a3', at: '2026-12-16T11:10:00.000Z', action: 'orders.undoStep', before: { step: 'DELIVERED', byHand: true }, after: { step: 'READY', byHand: false, shown: false } })

  it('the office reads every row: by hand, from → to by `step`, the reason', () => {
    const rows = buildOrderLog([shown, hidden, undone], { ...base, door: 'office', gate: { workerNamesOpen: true } })
    expect(rows.map((entry) => entry.action)).toEqual(['STEP_BY_HAND_UNDONE', 'STEP_BY_HAND', 'STEP_BY_HAND'])
    expect(rows[2]).toMatchObject({ from: { kind: 'LIFE', life: 'READY_TO_SHIP' }, to: { kind: 'LIFE', life: 'SHIPPED' }, reason: 'Made-up: the courier took it, the system is down' })
  })

  it('the customer reads only a step shown to it, as a plain Status → its word: never by hand, the step before or why', () => {
    const rows = buildOrderLog([shown, hidden, undone], { ...base, door: 'portal', gate: { workerNamesOpen: false, viewerPartyId: ALPHA } })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ action: 'STEP_SHOWN', from: null, to: { kind: 'LIFE', life: 'SHIPPED' }, reason: null })
  })
})

// N22 (owner round 2026-12-17, session 6)
it('what the designers see is said by its name only: shared → the thing, stopped ← the thing; another value says nothing', () => {
  expect(valuesOf({ action: DESIGNERS_SHARE_ACTION, recordType: 'SalesOrder', before: null, after: { what: 'ADDRESS', shareId: 'x' } })).toEqual({ from: null, to: { kind: 'PRIVATE', what: 'ADDRESS' } })
  expect(valuesOf({ action: DESIGNERS_STOP_ACTION, recordType: 'SalesOrder', before: { what: 'PRICE' }, after: { what: 'PRICE' } })).toEqual({ from: { kind: 'PRIVATE', what: 'PRICE' }, to: null })
  expect(valuesOf({ action: DESIGNERS_SHARE_ACTION, recordType: 'SalesOrder', before: null, after: { what: 'PHONE' } })).toEqual({ from: null, to: null })
})

describe('s2-sent-lines: the office puts a line back, or changes the number of people, on a SENT order', () => {
  const back = row({ id: '0195f5d0-0000-7000-8000-0000000000c1', at: '2026-12-17T09:10:00.000Z', action: SENT_LINE_PUT_BACK_ACTION, recordType: 'PortalOrderRequest', before: { lineId: LINE, seq: 2, takenOut: true }, after: { lineId: LINE, seq: 2, putBack: true, line: 'JK-100 Made-up race jacket', afterSend: true } })
  const people = row({ id: '0195f5d0-0000-7000-8000-0000000000c2', at: '2026-12-17T09:11:00.000Z', action: SENT_PEOPLE_CHANGED_ACTION, recordType: 'PortalOrderRequest', before: { lineId: LINE, seq: 3, people: 2 }, after: { lineId: LINE, seq: 3, people: 5, afterSend: true } })

  it('the customer reads each by "The factory", naming its line, what came back and how many people from → to', () => {
    const rows = buildOrderLog([back, people], { ...base, door: 'portal', gate: { workerNamesOpen: false, viewerPartyId: ALPHA } })
    expect(rows.map((entry) => entry.who)).toEqual([{ face: 'THE_FACTORY', name: null, departmentNo: null }, { face: 'THE_FACTORY', name: null, departmentNo: null }])
    expect(rows[0]).toMatchObject({ action: 'PEOPLE_CHANGED', subject: { kind: 'LINE', label: '3' }, from: { kind: 'COUNT', n: 2 }, to: { kind: 'COUNT', n: 5 } })
    expect(rows[1]).toMatchObject({ action: 'LINE_PUT_BACK', subject: { kind: 'LINE', label: '2' }, from: null, to: { kind: 'TEXT', text: 'JK-100 Made-up race jacket' } })
  })

  it('the office reads the same, by the name of who did it', () => {
    const rows = buildOrderLog([back, people], { ...base, door: 'office', gate: { workerNamesOpen: true } })
    expect(rows.map((entry) => entry.who.name)).toEqual(['Sam Sales', 'Sam Sales'])
    expect(rows[0]).toMatchObject({ from: { kind: 'COUNT', n: 2 }, to: { kind: 'COUNT', n: 5 } })
  })

  it('a row that says no number or no words has none (never a raw value)', () => {
    expect(valuesOf({ ...people, before: { people: 'Anna' }, after: {} })).toEqual({ from: null, to: null })
    expect(valuesOf({ ...back, after: { seq: 2, line: null } })).toEqual({ from: null, to: null })
  })
})

describe('the office changes a confirmed order: the history says what, with the numbers, never "A change"', () => {
  const amend = (changes: readonly object[], extra: object = {}) =>
    row({ id: '0195f5d0-0000-7000-8000-0000000000d1', at: '2026-12-22T09:10:00.000Z', action: 'orders.amend', before: { netAmount: 90_000, lines: 2 }, after: { revision: 2, changes, netAmount: 150_000, ...extra } })
  const change = (kind: string, seq: number, piecesBefore: number, piecesAfter: number) => ({ change: kind, lineId: LINE, seq, piecesBefore, piecesAfter })
  const office = { ...base, door: 'office' as const, gate: { workerNamesOpen: true } }
  const said = (entry: LogAuditRow) => {
    const [out] = buildOrderLog([entry], office)
    return [out!.action, out!.subject.kind, out!.subject.label, out!.from, out!.to]
  }

  it('one line: its pieces from → to, on its own line', () => {
    expect(said(amend([change('CHANGED', 1, 3, 5)]))).toEqual(['PIECES_CHANGED', 'LINE', '1', { kind: 'COUNT', n: 3 }, { kind: 'COUNT', n: 5 }])
    expect(said(amend([change('ADDED', 3, 0, 4)]))).toEqual(['LINES_ADDED', 'LINE', '3', null, { kind: 'TEXT', text: '× 4' }])
    expect(said(amend([change('REMOVED', 2, 6, 0)]))).toEqual(['LINE_TAKEN_OUT', 'LINE', '2', { kind: 'TEXT', text: '× 6' }, null])
    // Closed short after some left: its pieces went down, the line stays.
    expect(said(amend([change('REMOVED', 2, 6, 2)]))).toEqual(['PIECES_CHANGED', 'LINE', '2', { kind: 'COUNT', n: 6 }, { kind: 'COUNT', n: 2 }])
  })

  it('many lines: the order\'s pieces when the row says them; without them (an older row) or with the same sum, the word alone', () => {
    const two = [change('CHANGED', 1, 3, 5), change('CHANGED', 2, 9, 10)]
    expect(said(amend(two, { pieces: { before: 20, after: 23 } })).slice(0, 2)).toEqual(['PIECES_CHANGED', 'ORDER'])
    expect(said(amend(two, { pieces: { before: 20, after: 23 } })).slice(3)).toEqual([{ kind: 'COUNT', n: 20 }, { kind: 'COUNT', n: 23 }])
    expect(said(amend(two)).filter((_, at) => at !== 2)).toEqual(['LINE_CHANGED', 'ORDER', null, null])
    expect(said(amend([change('CHANGED', 1, 3, 5), change('CHANGED', 2, 9, 7)], { pieces: { before: 20, after: 20 } }))[0]).toBe('LINE_CHANGED')
    expect(said(amend([change('ADDED', 3, 0, 4), change('ADDED', 4, 0, 1)])).slice(3)).toEqual([null, { kind: 'COUNT', n: 2 }])
  })

  it('a new price alone says "Line changed" and nothing of the money; no line at all: the order\'s own details', () => {
    const priced = amend([change('CHANGED', 1, 3, 3)])
    expect(said(priced)).toEqual(['LINE_CHANGED', 'LINE', '1', null, null])
    expect(JSON.stringify(buildOrderLog([priced], office))).not.toMatch(/90_?000|150_?000|price|amount/i)
    expect(said(amend([]))[0]).toBe('ORDER_CHANGED')
  })

  it('the rest of lines closed says how many pieces; a charge says its words, never its amount', () => {
    const closed = row({ id: '0195f5d0-0000-7000-8000-0000000000d2', at: '2026-12-22T09:11:00.000Z', action: 'orders.closeLines', before: { status: 'PARTLY_SHIPPED' }, after: { status: 'PARTLY_SHIPPED', lines: [{ lineId: LINE, seq: 1, closedShortQuantity: 2 }, { lineId: LINE, seq: 2, closedShortQuantity: 3 }] } })
    expect(said(closed).filter((_, at) => at !== 2)).toEqual(['LINES_CLOSED', 'ORDER', null, { kind: 'COUNT', n: 5 }])
    const charge = row({ id: '0195f5d0-0000-7000-8000-0000000000d3', at: '2026-12-22T09:12:00.000Z', action: 'orders.addCharge', before: null, after: { label: 'Express', amount: '45.00' } })
    expect(said(charge).filter((_, at) => at !== 2)).toEqual(['CHARGE_ADDED', 'ORDER', null, { kind: 'TEXT', text: 'Express' }])
    expect(JSON.stringify(buildOrderLog([charge], office))).not.toContain('45.00')
  })

  it('the customer reads none of these rows: they stay the office\'s', () => {
    expect(buildOrderLog([amend([change('CHANGED', 1, 3, 5)])], { ...base, door: 'portal', gate: { workerNamesOpen: false, viewerPartyId: ALPHA } })).toEqual([])
  })
})

describe('what a print went past', () => {
  const said = { en: 'No page of the approved drawing prints for line 2 · Gloves.', it: 'Nessuna pagina del disegno approvato si stampa per riga 2 · Gloves.' }
  const print = row({ id: '0195f5d0-0000-7000-8000-0000000000e1', at: '2026-12-24T09:00:00.000Z', action: 'production.printAndStart', after: { passed: [{ code: 'NO_PAGE', said }, { code: 'PAGE_BEFORE', said: { en: 'b', it: 'c' } }, { code: 'X' }, null] } })
  it('the office reads which product, in both languages; a print with nothing to say says nothing', () => {
    const office = { ...base, door: 'office' as const, gate: { workerNamesOpen: false } }
    expect(buildOrderLog([print], office)[0]!.said).toEqual({ en: `${said.en} b`, it: `${said.it} c` })
    expect(buildOrderLog([{ ...print, after: {} }], office)[0]).not.toHaveProperty('said')
    expect(buildOrderLog([{ ...print, action: 'orders.changePromise' }], office)[0]).not.toHaveProperty('said')
  })
  it('the pages of the drawing: which page went to which product', () => {
    const office = { ...base, door: 'office' as const, gate: { workerNamesOpen: false } }
    const pages = { en: 'Line 20 · Gloves: page 2.', it: 'Riga 20 · Gloves: pagina 2.' }
    expect(buildOrderLog([{ ...print, action: 'production.drawingPages', after: { said: pages } }], office)[0]).toMatchObject({ action: 'PAGES_CHOSEN', icon: 'image', said: pages })
    expect(buildOrderLog([{ ...print, action: 'production.drawingPages', audience: 'PARTNER', after: { said: pages } }], { ...base, door: 'portal', gate: { workerNamesOpen: false, viewerPartyId: ALPHA } })).toEqual([])
  })
  it('the customer and the floor never do', () => {
    for (const door of ['portal', 'floor'] as const) expect(JSON.stringify(buildOrderLog([{ ...print, audience: 'PARTNER' }], { ...base, door, gate: { workerNamesOpen: true, viewerPartyId: ALPHA, viewerWorkerId: 'worker-ola' } })), door).not.toContain('Gloves')
  })
})
