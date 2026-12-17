import { describe, expect, it } from 'vitest'
import { handActRefusal, handReasonText, isOnBehalfEntry, type HandActFacts } from '../onbehalf/rules'
import { BASKET_OTHER_TEAM, givenBasketsOf, givenToOf, HAND_REFUSALS, isRefusal, orderSteps, ownTeamOf, PERSON_OTHER_TEAM, personDay, rowGives, rowOpens, withdrawPlan, type GiveRow, type PlacedBasket } from './hand'

// S5 N25 + N27: the team leader manages the team by hand (hand.ts's head).

describe('ownTeamOf (G8)', () => {
  const basket = (bundleId: string, teams: string[], restricted = false, givenToCaller = false) => ({ bundleId, teams, restricted, givenToCaller })
  const mine = { inTeam: true, inOtherTeam: false }
  const theirs = { inTeam: false, inOtherTeam: true }

  it('the leader’s own team’s baskets and person: nothing to pass', () => {
    expect(ownTeamOf({ leaderTeamId: 't1', baskets: [basket('b1', ['t1']), basket('b2', ['t1', 't2'])], person: mine })).toEqual({ refusal: null, checks: [] })
  })

  it('another team’s basket (a leader of no team: any team’s): a warning passed with a reason', () => {
    for (const facts of [
      { leaderTeamId: 't1', baskets: [basket('b1', ['t2'])], person: null },
      { leaderTeamId: null, baskets: [basket('b1', ['t1'])], person: null },
    ]) {
      const outcome = ownTeamOf(facts)
      expect(outcome.refusal).toBeNull()
      expect(outcome.checks.map((check) => [check.code, check.overridable])).toEqual([[BASKET_OTHER_TEAM, true]])
    }
  })

  it('a basket or a person of no team is nobody else’s: no warning, no stop', () => {
    expect(ownTeamOf({ leaderTeamId: 't1', baskets: [basket('b1', [])], person: { inTeam: false, inOtherTeam: false } })).toEqual({ refusal: null, checks: [] })
    expect(ownTeamOf({ leaderTeamId: null, baskets: [basket('b1', [])], person: { inTeam: false, inOtherTeam: false } })).toEqual({ refusal: null, checks: [] })
    expect(ownTeamOf({ leaderTeamId: 't1', baskets: [basket('b1', [], true)], person: null })).toEqual({ refusal: null, checks: [] })
    // Lent to this team while still in their own: in the leader's team.
    expect(ownTeamOf({ leaderTeamId: 't1', baskets: [], person: { inTeam: true, inOtherTeam: true } }).checks).toEqual([])
  })

  it('a person of another team: its own warning; both together: both', () => {
    expect(ownTeamOf({ leaderTeamId: 't1', baskets: [basket('b1', ['t1'])], person: theirs }).checks.map((check) => check.code)).toEqual([PERSON_OTHER_TEAM])
    expect(ownTeamOf({ leaderTeamId: 't1', baskets: [basket('b1', ['t2']), basket('b2', ['t3'])], person: theirs }).checks.map((check) => check.code)).toEqual([BASKET_OTHER_TEAM, PERSON_OTHER_TEAM])
  })

  it('another team’s RESTRICTED order: refused, never passed — unless the leader was given it today', () => {
    expect(ownTeamOf({ leaderTeamId: 't1', baskets: [basket('b1', ['t1']), basket('b2', ['t2'], true)], person: mine })).toEqual({ refusal: HAND_REFUSALS.RESTRICTED_OTHER_TEAM, checks: [] })
    expect(ownTeamOf({ leaderTeamId: 't1', baskets: [basket('b2', ['t2'], true, true)], person: null }).refusal).toBeNull()
    // Its own team's restricted order is the leader's need to know.
    expect(ownTeamOf({ leaderTeamId: 't2', baskets: [basket('b2', ['t2'], true)], person: null })).toEqual({ refusal: null, checks: [] })
  })

  it('the words name no person and no customer', () => {
    const words = ownTeamOf({ leaderTeamId: 't1', baskets: [basket('b1', ['t2']), basket('b2', ['t2'])], person: theirs }).checks.map((check) => check.words).join(' ')
    expect(words).toContain('2 of these baskets')
    expect(words).not.toMatch(/b1|b2|t1|t2/)
  })
})

describe('today’s gives (G1)', () => {
  const rows: GiveRow[] = [
    { id: 'r1', workerId: 'omar', workOrderId: 'wo1', workOrderOperationId: 'op1', bundleIds: ['b1'] },
    { id: 'r2', workerId: 'petra', workOrderId: 'wo1', workOrderOperationId: 'op2', bundleIds: [] },
    { id: 'r3', workerId: null, workOrderId: 'wo1', workOrderOperationId: 'op1', bundleIds: ['b3'] },
  ]
  const baskets: PlacedBasket[] = [
    { bundleId: 'b1', workOrderId: 'wo1', operationId: 'op1' },
    { bundleId: 'b2', workOrderId: 'wo1', operationId: 'op2' },
    { bundleId: 'b3', workOrderId: 'wo1', operationId: 'op1' },
    { bundleId: 'b4', workOrderId: 'wo1', operationId: null },
    { bundleId: 'b5', workOrderId: 'wo2', operationId: 'op2' },
  ]

  it('a row naming baskets hands those; a whole-step row every basket at that step of its work order; a station queue nobody', () => {
    expect([...givenBasketsOf(rows, 'omar', baskets)]).toEqual(['b1'])
    expect([...givenBasketsOf(rows, 'petra', baskets)]).toEqual(['b2'])
    expect(rowGives(rows[2]!, baskets[2]!)).toBe(false)
  })

  it('a basket that moved on from the step of its give is not given any more; ready to ship never', () => {
    expect(givenBasketsOf(rows, 'omar', [{ bundleId: 'b1', workOrderId: 'wo1', operationId: 'op2' }]).size).toBe(0)
    expect(givenBasketsOf([{ id: 'r', workerId: 'omar', workOrderId: 'wo1', workOrderOperationId: 'op1', bundleIds: ['b4'] }], 'omar', baskets).size).toBe(0)
  })

  it('need to know: a row naming a basket opens it all day, also past its step; a whole-step row only while it stands there', () => {
    const moved = { bundleId: 'b1', workOrderId: 'wo1', operationId: 'op2' }
    expect(rowOpens(rows[0]!, moved)).toBe(true)
    expect(rowOpens(rows[0]!, { ...moved, operationId: null })).toBe(true)
    expect(rowOpens(rows[1]!, baskets[1]!)).toBe(true)
    expect(rowOpens(rows[1]!, { ...baskets[1]!, operationId: 'op1' })).toBe(false)
    expect(rowOpens(rows[2]!, baskets[2]!)).toBe(false)
  })

  it('who each basket is given to: a row naming it before a whole-step row', () => {
    const both: GiveRow[] = [...rows, { id: 'r4', workerId: 'sam', workOrderId: 'wo1', workOrderOperationId: 'op2', bundleIds: ['b2'] }]
    expect(Object.fromEntries(givenToOf(both, baskets))).toEqual({ b1: 'omar', b2: 'sam' })
  })
})

describe('orderSteps (G6: a whole order at once)', () => {
  it('groups by the step each basket stands at; ready to ship and the person’s own are left out', () => {
    const out = orderSteps(
      [
        { bundleId: 'b1', workOrderId: 'wo1', operationId: 'op1' },
        { bundleId: 'b2', workOrderId: 'wo1', operationId: 'op2' },
        { bundleId: 'b3', workOrderId: 'wo1', operationId: 'op1' },
        { bundleId: 'b4', workOrderId: 'wo1', operationId: null },
        { bundleId: 'b5', workOrderId: 'wo2', operationId: 'op9' },
      ],
      new Set(['b5']),
    )
    expect(Object.fromEntries(out.steps)).toEqual({ op1: ['b1', 'b3'], op2: ['b2'] })
    expect(out.ready).toEqual(['b4'])
    expect(out.theirs).toEqual(['b5'])
  })
})

describe('personDay (G7: Who has what)', () => {
  const baskets = [
    { bundleId: 'b1', code: 'B-1', holderId: 'omar', givenTo: 'omar' },
    { bundleId: 'b2', code: 'B-2', holderId: null, givenTo: 'omar' },
    { bundleId: 'b3', code: 'B-3', holderId: 'petra', givenTo: 'omar' },
    { bundleId: 'b4', code: 'B-4', holderId: null, givenTo: null },
  ]

  it('codes of the baskets worked and given (a given one being worked is in working only); never a number', () => {
    const day = personDay('omar', baskets, true)
    expect(day).toEqual({ working: ['B-1'], given: ['B-2', 'B-3'], signedIn: true })
    expect(Object.values(day).some((value) => typeof value === 'number')).toBe(false)
    expect(personDay('nobody', baskets, false)).toEqual({ working: [], given: [], signedIn: false })
  })
})

describe('withdrawPlan (G2: take back any time)', () => {
  it('none named: the whole row goes; some named: they leave, the rest stays; all named: the row goes', () => {
    expect(withdrawPlan(['b1', 'b2'], undefined)).toEqual({ taken: ['b1', 'b2'], kept: null })
    expect(withdrawPlan(['b1', 'b2'], ['b2'])).toEqual({ taken: ['b2'], kept: ['b1'] })
    expect(withdrawPlan(['b1', 'b2'], ['b1', 'b2'])).toEqual({ taken: ['b1', 'b2'], kept: null })
  })

  it('a whole-step row is taken back whole; a basket the row does not name is refused', () => {
    const whole = withdrawPlan([], ['b1'])
    expect(isRefusal(whole) && whole.code).toBe('WHOLE_STEP_ROW')
    const other = withdrawPlan(['b1'], ['b9'])
    expect(isRefusal(other) && other.code).toBe('NOT_GIVEN')
    expect(withdrawPlan([], undefined)).toEqual({ taken: [], kept: null })
  })
})

describe('handReasonText (who entered it)', () => {
  it('starts with the team leader’s mark on the floor, the office’s in the office', () => {
    expect(handReasonText('LEAD', 'FORGOT_TO_SCAN', null)).toBe('Entered by the team leader: Forgot to scan')
    expect(handReasonText('OFFICE', 'OTHER', 'phone broke')).toBe('Entered in the office: Other (say why) (phone broke)')
    expect(isOnBehalfEntry(handReasonText('LEAD', 'TABLET_DOWN', null))).toBe(true)
    expect(isOnBehalfEntry(handReasonText('OFFICE', 'TABLET_DOWN', null))).toBe(false)
  })
})

describe('handActRefusal (Done for / Start for)', () => {
  const facts: HandActFacts = { scanSubject: 'WORKER', leadId: 'lead', workerId: 'omar', personHere: true, acknowledged: true, station: 'HERE', reasonCode: 'FORGOT_TO_SCAN', note: null }

  it('a phone with no station at a site that names workers: fine; at a site of stations: refused', () => {
    expect(handActRefusal({ ...facts, station: 'NONE' })).toBeNull()
    expect(handActRefusal({ ...facts, scanSubject: 'STATION', workerId: null, station: 'NONE' })?.code).toBe('BEHALF_STATION_UNKNOWN')
    expect(handActRefusal({ ...facts, station: 'UNKNOWN' })?.code).toBe('BEHALF_STATION_UNKNOWN')
  })

  it('the same person rules as the report on behalf: the notice, never the leader self, Other needs words', () => {
    expect(handActRefusal({ ...facts, acknowledged: false })?.code).toBe('BEHALF_NO_NOTICE')
    expect(handActRefusal({ ...facts, workerId: 'lead' })?.code).toBe('BEHALF_SELF')
    expect(handActRefusal({ ...facts, personHere: false })?.code).toBe('BEHALF_PERSON_UNKNOWN')
    expect(handActRefusal({ ...facts, reasonCode: 'OTHER' })?.code).toBe('BEHALF_NOTE_MISSING')
    expect(handActRefusal({ ...facts, reasonCode: 'OTHER', note: 'phone broke' })).toBeNull()
  })
})
