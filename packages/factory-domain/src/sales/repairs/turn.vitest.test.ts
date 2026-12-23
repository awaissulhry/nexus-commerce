import { describe, expect, it } from 'vitest'
import { REPAIR_TURN_RIGHTS, REPAIR_TURNS, repairTurnOf, reworkWaitsFor, turnCalls, type RepairTurnFacts } from './turn'

const turn = (over: Partial<RepairTurnFacts>) => repairTurnOf({ stage: 'RECEIVED', workOrder: null, safety: 'NOT_CHECKED', agreed: false, estimate: null, rework: false, ...over })
const order = (status: string) => ({ workOrder: { status } })

describe('whose turn it is with a repair', () => {
  it('from the garment on the table to the floor: the estimate, the work order, its release, then the floor sews', () => {
    expect([turn({ stage: 'AWAITING_GOODS' }), turn({}), turn({ estimate: 'DRAFT', agreed: true })]).toEqual([null, 'ESTIMATE', 'ESTIMATE'])
    // The floor sews it already, so it is here: somebody says so.
    expect([turn({ stage: 'AWAITING_GOODS', ...order('RELEASED') }), turn({ stage: 'AWAITING_GOODS', ...order('IN_PROGRESS') }), turn({ stage: 'AWAITING_GOODS', ...order('COMPLETED') })]).toEqual([null, 'RECEIVE', 'RECEIVE'])
    // Said on a return, or asked by a fitting: no estimate is waited for.
    expect([turn({ agreed: true }), turn({ stage: 'APPROVED' }), turn({ estimate: 'ACCEPTED' })]).toEqual(['MAKE_ORDER', 'MAKE_ORDER', 'MAKE_ORDER'])
    // The customer has it; they said no.
    expect([turn({ estimate: 'SENT' }), turn({ stage: 'ESTIMATED', estimate: 'SENT' }), turn({ stage: 'ESTIMATED' }), turn({ stage: 'ESTIMATED', estimate: 'DECLINED' }), turn({ stage: 'ESTIMATED', estimate: 'DRAFT' })]).toEqual([null, null, null, 'DECLINED', 'ESTIMATE'])
    expect([turn({ stage: 'APPROVED', ...order('DRAFT') }), turn({ stage: 'APPROVED', ...order('ON_HOLD') }), turn({ agreed: true, ...order('RELEASED') }), turn({ stage: 'IN_REPAIR', ...order('IN_PROGRESS') })]).toEqual(['RELEASE', null, 'START', null])
  })

  it('from the last stitch to the customer: repaired, checked, sent; more work found makes a new order', () => {
    expect(turn({ stage: 'IN_REPAIR', ...order('COMPLETED') })).toBe('FINISH')
    // The floor is done, and nobody completed the work order.
    expect([turn({ stage: 'IN_REPAIR', workOrder: { status: 'IN_PROGRESS', finished: true } }), turn({ stage: 'IN_REPAIR', workOrder: { status: 'IN_PROGRESS', finished: false } }), turn({ stage: 'IN_REPAIR', workOrder: { status: 'ON_HOLD', finished: true } })]).toEqual(['COMPLETE', null, null])
    expect(turn({ stage: 'IN_REPAIR', ...order('COMPLETED'), rework: true })).toBe('MAKE_ORDER')
    expect((['NOT_CHECKED', 'OUTDATED', 'FAILED', 'PASSED', 'NOT_REQUIRED'] as const).map((safety) => turn({ stage: 'REPAIRED', safety }))).toEqual(['CHECK', 'CHECK', 'FAILED', 'SEND', 'SEND'])
    expect([turn({ stage: 'SHIPPED' }), turn({ stage: 'CANCELLED' })]).toEqual([null, null])
  })

  it('a failed garment goes round once more: its new work order, the release, the floor, and then it is repaired', () => {
    const back = new Date('2026-12-20T10:00:00Z')
    const [before, after] = [new Date('2026-12-18T10:00:00Z'), new Date('2026-12-20T11:00:00Z')]
    expect([reworkWaitsFor(true, before, back), reworkWaitsFor(true, null, back), reworkWaitsFor(true, after, back), reworkWaitsFor(false, before, null)]).toEqual([true, true, false, false])
    const round = (status: string, madeAt: Date) => turn({ stage: 'IN_REPAIR', ...order(status), rework: reworkWaitsFor(true, madeAt, back) })
    expect([round('COMPLETED', before), round('DRAFT', after), round('RELEASED', after), round('COMPLETED', after)]).toEqual(['MAKE_ORDER', 'RELEASE', null, 'FINISH'])
  })

  it('a repair that stays behind its work order calls somebody; one that follows in seconds, or whose work order nobody began, does not', () => {
    const now = new Date('2026-12-20T10:10:00Z')
    const since = (status: string, minutes: number) => ({ status, changedAt: new Date(now.getTime() - minutes * 60_000) })
    expect([turnCalls('START', since('RELEASED', 60), now), turnCalls('START', since('IN_PROGRESS', 1), now), turnCalls('START', since('IN_PROGRESS', 5), now), turnCalls('FINISH', since('COMPLETED', 1), now), turnCalls('FINISH', since('CLOSED', 5), now), turnCalls('MAKE_ORDER', null, now)]).toEqual([false, false, true, false, true, true])
  })

  it('every turn has the right of its own act', () => {
    for (const each of REPAIR_TURNS) expect(REPAIR_TURN_RIGHTS[each].length, each).toBeGreaterThan(0)
  })
})
