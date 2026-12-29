import { afterEach, describe, expect, it, vi } from 'vitest'
import { dayAtPlant, setPlants } from '../../lib/i18n/clock'
import { bookFrom, bookHeld, judgementHeld, moveHeld, newJudgementDraft, newMoveDraft, personChosen } from './health/model'
import { filingDraftOf, filingHeld } from './calendar/model'

/** One plant is a day ahead of the other: a window offers, and takes, the day of the plant of the person or the paper in it. */
const [WEST, EAST] = ['2026-12-29', '2026-12-30']
const at = (siteId: string) => ({ id: siteId, employee: { id: `p-${siteId}`, siteId }, status: 'DUE', dueOn: WEST, booked: null }) as never
const both = () => {
  vi.stubGlobal('window', {})
  vi.useFakeTimers({ now: new Date('2026-12-29T14:00:00Z') })
  setPlants([{ id: 'west', timeZone: 'Etc/GMT+12' }, { id: 'east', timeZone: 'Pacific/Kiritimati' }])
}
afterEach(() => {
  setPlants([])
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('a window with the day of its own plant', () => {
  it('knows the clock of each plant, and says the list’s day of any other', () => {
    both()
    expect([dayAtPlant('west', 'x'), dayAtPlant('east', 'x'), dayAtPlant('far', 'x'), dayAtPlant(null, 'x')]).toEqual([WEST, EAST, 'x', 'x'])
  })

  it('a visit is done, and booked, on the day it is there', () => {
    both()
    expect([newMoveDraft('done', WEST, at('west')).day, newMoveDraft('done', WEST, at('east')).day]).toEqual([WEST, EAST])
    const done = { kind: 'done', day: EAST, place: '', reason: null } as const
    expect([moveHeld(at('east'), done, WEST), moveHeld(at('west'), done, WEST)?.key]).toEqual([null, 'held.done.future'])
    expect([bookFrom([at('west')], WEST), bookFrom([at('west'), at('east')], WEST)]).toEqual([WEST, EAST])
    expect(bookHeld([at('west'), at('east')], { on: WEST, place: '' }, WEST)?.key).toBe('refusal.BOOKED_IN_PAST')
  })

  it('a judgement: the day follows the person who is chosen, unless somebody typed another', () => {
    both()
    const empty = newJudgementDraft(WEST)
    const chosen = personChosen(empty, { employeeId: 'p', visitId: null, siteId: 'east' }, WEST)
    expect([empty.judgedOn, chosen.judgedOn, newJudgementDraft(WEST, at('east')).judgedOn]).toEqual([WEST, EAST, EAST])
    expect(personChosen({ ...empty, judgedOn: '2026-12-01' }, { employeeId: 'p', visitId: null, siteId: 'east' }, WEST).judgedOn).toBe('2026-12-01')
    const fit = { ...chosen, outcome: 'FIT' } as const
    expect([judgementHeld(fit, WEST)?.key, judgementHeld({ ...fit, siteId: 'west' }, WEST)?.key]).toEqual([undefined, 'held.judgement.future'])
  })

  it('a notice is filed up to the day at the plant of the appointment', () => {
    both()
    const notice = (siteId: string | null) => ({ dueOn: WEST, siteId, status: 'PENDING', appointedFrom: '2026-12-01', canManage: true }) as never
    expect(filingDraftOf(notice('east'), WEST).filedOn).toBe(EAST)
    const filed = { filedOn: EAST, reference: 'made-up', dueOn: WEST, cancelReason: '' }
    expect([filingHeld(filed, notice('east'), WEST), filingHeld(filed, notice('west'), WEST), filingHeld(filed, notice(null), WEST)]).toEqual([null, 'refusal.FILED_IN_FUTURE', 'refusal.FILED_IN_FUTURE'])
  })
})
