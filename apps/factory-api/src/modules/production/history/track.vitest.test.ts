import { describe, expect, it } from 'vitest'
import { giveActs, rowActs } from '../dispatch/assignments'
import { moveActs } from '../dispatch/moves'
import type { AssignmentRow } from '../dispatch/store'
import { endedRowOf, teamActs, trackKeysOf, type OpenTrackRow, type TrackAct } from './track'

// S5 N26: the pure parts of the history's write (track.ts) and of its callers (which act each hand act writes).

const SITE = '00000000-0000-7000-8000-00000000a001'
const WO = '00000000-0000-7000-8000-00000000b001'
const OP = '00000000-0000-7000-8000-00000000c001'
const ORDER = '00000000-0000-7000-8000-00000000d001'

const row = (id: string, workerId: string | null, bundleIds: string[], extra: Partial<AssignmentRow> = {}): AssignmentRow =>
  ({ id, siteId: SITE, workOrderId: WO, workOrderOperationId: OP, workerId, bundleIds, stationId: null, lineId: null, ...extra }) as AssignmentRow

const open = (entry: Partial<OpenTrackRow> & Pick<OpenTrackRow, 'id' | 'act'>): OpenTrackRow => ({
  siteId: SITE,
  workOrderId: WO,
  bundleId: 'b1',
  operationId: OP,
  salesOrderId: ORDER,
  teamId: null,
  workerId: 'w1',
  sourceId: 'src',
  at: new Date('2026-12-18T10:00:00Z'),
  ...entry,
})

describe('giveActs — a give', () => {
  it('each basket: GIVEN, or PASSED_ON from who held it today; the row that holds it now', () => {
    const acts = giveActs({ siteId: SITE, operation: { id: OP, workOrderId: WO }, workerId: 'w2', given: ['b1', 'b2'], holders: new Map([['b1', 'w1']]), rowOf: (bundleId) => (bundleId === 'b1' ? 'row-old' : 'row-new') })
    expect(acts.map(({ act, bundleId, fromWorkerId, toWorkerId, source }) => ({ act, bundleId, fromWorkerId, toWorkerId, source: source.id }))).toEqual([
      { act: 'PASSED_ON', bundleId: 'b1', fromWorkerId: 'w1', toWorkerId: 'w2', source: 'row-old' },
      { act: 'GIVEN', bundleId: 'b2', fromWorkerId: null, toWorkerId: 'w2', source: 'row-new' },
    ])
  })

  it('a station queue held it: GIVEN; no basket named: the whole step; a station alone: nothing', () => {
    expect(giveActs({ siteId: SITE, operation: { id: OP, workOrderId: WO }, workerId: 'w2', given: ['b1'], holders: new Map([['b1', null]]), rowOf: () => 'r' })[0]!.act).toBe('GIVEN')
    expect(giveActs({ siteId: SITE, operation: { id: OP, workOrderId: WO }, workerId: 'w2', given: [], holders: new Map(), rowOf: () => 'r' })).toMatchObject([{ act: 'GIVEN', bundleId: null }])
    expect(giveActs({ siteId: SITE, operation: null, workerId: 'w2', given: [], holders: new Map(), rowOf: () => 'r' })).toEqual([])
  })
})

describe('rowActs — a reassign, a remove, a take back', () => {
  it('a reassign passes each basket on from who had it (GIVEN when nobody had it)', () => {
    expect(rowActs(row('r1', 'w1', ['b1', 'b2']), 'PASSED_ON', 'w2').map((act) => [act.act, act.bundleId, act.fromWorkerId, act.toWorkerId])).toEqual([
      ['PASSED_ON', 'b1', 'w1', 'w2'],
      ['PASSED_ON', 'b2', 'w1', 'w2'],
    ])
    expect(rowActs(row('r1', null, ['b1']), 'PASSED_ON', 'w2')[0]!.act).toBe('GIVEN')
  })

  it('a remove and a take back name who had it; a station queue or a station alone write nothing', () => {
    expect(rowActs(row('r1', 'w1', []), 'REMOVED', null)).toMatchObject([{ act: 'REMOVED', bundleId: null, fromWorkerId: 'w1', toWorkerId: null }])
    expect(rowActs(row('r1', 'w1', ['b1']), 'TAKEN_BACK', null, { by: { workerId: 'lead', deviceId: 'dev' } })).toMatchObject([{ act: 'TAKEN_BACK', by: { workerId: 'lead', deviceId: 'dev' } }])
    expect(rowActs(row('r1', null, ['b1']), 'REMOVED', null)).toEqual([])
    expect(rowActs(row('r1', 'w1', [], { workOrderId: null, workOrderOperationId: null }), 'REMOVED', null)).toEqual([])
  })
})

describe('moveActs — the office board’s drag', () => {
  it('a whole card split: only the basket that went is passed on, naming the row that holds it now', () => {
    const before = [row('r1', 'w1', [])]
    const after = [row('r1', 'w1', ['b2']), row('r2', 'w2', ['b1'])]
    expect(moveActs(SITE, { id: OP, workOrderId: WO }, before, after, ['b1', 'b2']).map((act) => [act.act, act.bundleId, act.fromWorkerId, act.toWorkerId, act.source.id])).toEqual([['PASSED_ON', 'b1', 'w1', 'w2', 'r2']])
  })

  it('to Not assigned: removed, naming the row it left', () => {
    expect(moveActs(SITE, { id: OP, workOrderId: WO }, [row('r1', 'w1', ['b1'])], [], ['b1']).map((act) => [act.act, act.source.id])).toEqual([['REMOVED', 'r1']])
  })
})

describe('teamActs — an order’s teams', () => {
  it('a team new on the order: given; one gone: taken off; one that stays (a new share): nothing', () => {
    const before = [
      { id: 'ot1', teamId: 't1', siteId: SITE },
      { id: 'ot2', teamId: 't2', siteId: SITE },
    ]
    const after = [
      { id: 'ot3', teamId: 't2', siteId: SITE },
      { id: 'ot4', teamId: 't3', siteId: SITE },
    ]
    expect(teamActs({ salesOrderId: ORDER, before, after, reason: 'why' }).map((act) => [act.act, act.teamId, act.source.id, act.reason])).toEqual([
      ['TEAM_TAKEN_OFF', 't1', 'ot1', 'why'],
      ['TEAM_GIVEN', 't3', 'ot4', 'why'],
    ])
  })
})

describe('endedRowOf — the row an act ends', () => {
  const take = (extra: Partial<TrackAct>): TrackAct => ({ act: 'TAKEN_BACK', siteId: SITE, workOrderId: WO, bundleId: 'b1', operationId: OP, fromWorkerId: 'w1', source: { type: 'DispatchAssignment', id: 'x' }, ...extra })
  const facts = { workOrderId: WO, salesOrderId: ORDER, teamId: 't1' }

  it("a take back ends the person's latest open give of the basket at that step", () => {
    const rows = [open({ id: 'g1', act: 'GIVEN' }), open({ id: 'g2', act: 'PASSED_ON', at: new Date('2026-12-18T11:00:00Z') }), open({ id: 'g3', act: 'GIVEN', workerId: 'w9' })]
    expect(endedRowOf(take({}), facts, rows, new Set())).toBe('g2')
    expect(endedRowOf(take({}), facts, rows, new Set(['g2']))).toBe('g1')
    expect(endedRowOf(take({ operationId: 'other-step' }), facts, rows, new Set())).toBeNull()
    expect(endedRowOf(take({ bundleId: 'b2' }), facts, rows, new Set())).toBeNull()
  })

  it('S5 N25: a Start for undone ends only the row of that start — a give to the same person, before it or after it, stays open', () => {
    const before = open({ id: 'g1', act: 'GIVEN', sourceId: 'give-1' })
    const start = open({ id: 's1', act: 'STARTED_FOR', sourceId: 'scan-1', at: new Date('2026-12-18T10:30:00Z') })
    const after = open({ id: 'g2', act: 'GIVEN', sourceId: 'give-2', at: new Date('2026-12-18T11:00:00Z') })
    const undo = take({ endsSourceId: 'scan-1', source: { type: 'OperationScan', id: 'scan-2' } })
    expect(endedRowOf(undo, facts, [before, start], new Set())).toBe('s1')
    expect(endedRowOf(undo, facts, [start, after], new Set())).toBe('s1')
    // The start's row is ended already, or is older than the history: nothing ends, never the give.
    expect(endedRowOf(undo, facts, [before, after], new Set())).toBeNull()
  })

  it("S5 N25: a give taken back ends the give's own row — a Start for of the same person, before it or after it, is not ended", () => {
    const give = open({ id: 'g1', act: 'GIVEN', sourceId: 'give-1' })
    const early = open({ id: 's0', act: 'STARTED_FOR', sourceId: 'scan-0', at: new Date('2026-12-18T09:30:00Z') })
    const late = open({ id: 's1', act: 'STARTED_FOR', sourceId: 'scan-1', at: new Date('2026-12-18T10:30:00Z') })
    const withdraw = (giveId: string) => take({ endsSourceId: giveId, source: { type: 'DispatchAssignment', id: giveId } })
    expect(endedRowOf(withdraw('give-1'), facts, [early, give, late], new Set())).toBe('g1')
    // The office's board split the row (the same person, no history row): the basket's give, never the start.
    expect(endedRowOf(withdraw('give-split'), facts, [early, give, late], new Set())).toBe('g1')
    expect(endedRowOf(withdraw('give-1'), facts, [early, late], new Set())).toBeNull()
  })

  it('S5 N25: passed on, removed or taken back ends the give, also when a Start for came after it; the start only where no give is open', () => {
    const give = open({ id: 'g1', act: 'GIVEN', sourceId: 'give-1' })
    const late = open({ id: 's1', act: 'STARTED_FOR', sourceId: 'scan-1', at: new Date('2026-12-18T10:30:00Z') })
    for (const act of ['PASSED_ON', 'REMOVED', 'TAKEN_BACK'] as const) {
      expect(endedRowOf(take({ act }), facts, [give, late], new Set()), act).toBe('g1')
      expect(endedRowOf(take({ act }), facts, [late], new Set()), act).toBe('s1')
    }
    // Taken over by a scan: the latest row, as before.
    expect(endedRowOf(take({ act: 'TAKEN_OVER', source: { type: 'OperationScan', id: 'scan-2' } }), facts, [give, late], new Set())).toBe('s1')
  })

  it('an undo ends its move; a team taken off ends its team given; a give ends nothing', () => {
    expect(endedRowOf(take({ act: 'MOVE_UNDONE', endsSourceId: 'move-1' }), facts, [open({ id: 'm1', act: 'MOVED', sourceId: 'move-1' })], new Set())).toBe('m1')
    expect(endedRowOf({ act: 'TEAM_TAKEN_OFF', siteId: SITE, salesOrderId: ORDER, teamId: 't1', source: { type: 'OrderTeam', id: 'ot' } }, { workOrderId: null, salesOrderId: ORDER, teamId: 't1' }, [open({ id: 'tg', act: 'TEAM_GIVEN', teamId: 't1', workOrderId: null, bundleId: null })], new Set())).toBe('tg')
    expect(endedRowOf(take({ act: 'GIVEN' }), facts, [open({ id: 'g1', act: 'GIVEN' })], new Set())).toBeNull()
  })
})

describe('trackKeysOf', () => {
  it('the work orders, baskets, undone moves and team orders of the acts', () => {
    expect(
      trackKeysOf([
        { act: 'GIVEN', siteId: SITE, workOrderId: WO, bundleId: 'b1', source: { type: 'DispatchAssignment', id: 'r' } },
        { act: 'MOVE_UNDONE', siteId: SITE, workOrderId: WO, bundleId: 'b2', endsSourceId: 'm1', source: { type: 'BasketMove', id: 'u' } },
        { act: 'TEAM_GIVEN', siteId: SITE, salesOrderId: ORDER, teamId: 't', source: { type: 'OrderTeam', id: 'ot' } },
      ]),
    ).toEqual({ workOrderIds: [WO], bundleIds: ['b1', 'b2'], sourceIds: ['m1'], salesOrderIds: [ORDER] })
  })
})
