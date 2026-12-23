import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { namedWarnings, shareOutRequest, stoppedBasketsOf } from '../../../lib/team-hand/give-many'
import { ApiError } from '../../../lib/api/errors'
import { BOARD, NOOR, PEOPLE } from './fixtures'
import { boardModelOf, teamsRightsOf } from './model'
import { teamsNowSchema, type PersonNow, type TeamsNow, type Waiting } from './now-api'
import { choicesOf, freePeople, givesOf, personOf, shareRowsOf, waitingFor, whenWords, withBasket, withStopped } from './now-model'
import { GivePersonWindow, PickTeamWindow, ShareOutWindow } from './view/NowWindows'
import { TeamsBoardView, type TeamsBoardViewModel } from './view/TeamsBoardView'

// The windows draw in the page's body: here in place, so their words can be read.
vi.mock('react-dom', async (orig) => ({ ...(await orig<typeof import('react-dom')>()), createPortal: (node: unknown) => node }))
vi.mock('@nexus/ui/components/useHydrated', () => ({ useHydrated: () => true }))
vi.stubGlobal('document', { body: null, activeElement: null })

/** Production › Teams, who has what now: a basket for one person, share out, a team for one order. Made-up people and baskets. */

const person = (workerId: string, name: string, extra: Partial<PersonNow> = {}): PersonNow => ({ workerId, employeeId: `emp-${workerId}`, name, teamIds: [NOOR.id], departmentIds: ['sew'], works: [], given: [], elsewhere: false, free: true, ...extra })
const basket = (ref: string, extra: Partial<Waiting> = {}): Waiting => ({ bundleId: `b-${ref}`, code: `BN-SD-${ref}-1`, size: '50', label: 'Race jacket', number: 'SO-0101', departmentId: 'sew', since: '2027-03-09T08:00:00.000Z', due: '2027-03-11', late: null, first: false, teams: [], ...extra })

const OMAR = person('omar', 'Omar Ortis')
const NOOR_NADIR = person('noor', 'Noor Nadir', { free: false, works: [{ bundleId: 'b-1', name: 'B-0388', since: '2027-03-10T07:20:00.000Z', paused: false }] })
const NOW: TeamsNow = {
  named: true,
  asOf: '2027-03-10T09:00:00.000Z',
  people: [NOOR_NADIR, OMAR, person('ann', 'Ann Arm', { departmentIds: ['cut'] })],
  waiting: [basket('0402', { late: { why: 'DAY_OVER', days: 4 } }), basket('0420', { teams: [{ id: 'team-x', name: 'Team X' }] }), basket('0403'), basket('0500', { departmentId: 'cut' })],
}
const MANAGER = teamsRightsOf(['workorders.view', 'production.teams.assign', 'people.view', 'people.loans.manage'])
const page = (over: Partial<TeamsBoardViewModel> = {}): TeamsBoardViewModel => ({ prefix: '/w/demo', rights: MANAGER, state: 'ready', problem: null, board: boardModelOf(BOARD, PEOPLE), sites: [], notice: null, hands: true, gives: true, asksTeam: true, now: NOW, ...over })
const drawn = (over: Partial<TeamsBoardViewModel> = {}, locale: 'en' | 'it' = 'en') => textOf(render(createElement(TeamsBoardView, { model: page(over) }), locale))
const nothing = () => undefined

describe('the page', () => {
  it('each person with what they have now and since when; who has nothing has "Give…"; how many on top, with "Share out…"', () => {
    const text = drawn()
    expect(text).toContain('B-0388 · since 08:20')
    expect(text).toMatch(/Omar Ortis\s*has no basket\s*Give…/)
    expect(text).toContain('2 people have no basket now.')
    expect(text).toContain('Share out…')
    // Lent away: no basket is offered to them here.
    expect(text).toMatch(/Petra Pane\s*on loan/)
  })

  it('a factory that shows no names sees the teams only, and is told so; a reader without the right to give presses nothing', () => {
    const none = drawn({ now: { named: false, asOf: NOW.asOf, people: [], waiting: [] } })
    expect(none).toContain('Who holds which basket stays on the phones of the floor here.')
    expect(none).not.toContain('Give…')
    expect(none).not.toContain('Share out…')
    expect(drawn({ gives: false })).not.toContain('Give…')
  })

  it('who may not make a team asks for one', () => {
    expect(drawn()).toContain('Ask for a new team…')
    expect(drawn({ rights: teamsRightsOf(['people.structure.manage', 'production.teams.assign']), asksTeam: false })).toContain('New team…')
  })

  it('reads in Italian, the same keys', () => {
    expect(drawn({}, 'it')).toContain('non ha cesti')
    expect(Object.keys(CATALOGUE.it['teams-now']!).sort()).toEqual(Object.keys(CATALOGUE.en['teams-now']!).sort())
  })
})

describe('a basket for one person', () => {
  it('their department first, late first as the server sorts it, another team’s after; the rest behind one press', () => {
    const { here, rest } = waitingFor(NOW, OMAR)
    expect(here.map((one) => one.bundleId)).toEqual(['b-0402', 'b-0403', 'b-0420'])
    expect(rest.map((one) => one.bundleId)).toEqual(['b-0500'])
    const text = textOf(render(createElement(GivePersonWindow, { person: OMAR, now: NOW, departments: new Map(), busy: false, problem: null, onGive: nothing, onClose: nothing })))
    expect(text).toContain('Give Omar Ortis a basket')
    expect(text).toContain('4 days late')
    expect(text).toContain('of Team X')
    expect(text).toContain('Show 1 at another department')
  })

  it('today is a time, another day is the day', () => {
    expect(whenWords('2027-03-10T07:20:00.000Z', NOW.asOf, 'en')).toBe('08:20')
    expect(whenWords('2027-03-09T07:20:00.000Z', NOW.asOf, 'en')).toBe('09/03')
  })
})

describe('share out', () => {
  it('everybody with nothing in hand gets a proposal; one basket never stands in two rows', () => {
    expect(freePeople(NOW).map((one) => one.name)).toEqual(['Ann Arm', 'Omar Ortis'])
    const rows = shareRowsOf(NOW)
    expect(rows.map((row) => [row.person.workerId, row.bundleId])).toEqual([['ann', 'b-0500'], ['omar', 'b-0402']])
    const moved = withBasket(rows, 'ann', 'b-0402')
    expect(moved.map((row) => row.bundleId)).toEqual(['b-0402', null])
    expect(givesOf(moved)).toEqual([{ workerId: 'ann', bundleIds: ['b-0402'] }])
    expect(choicesOf(NOW, moved[0]!).map((one) => one.bundleId)).toEqual(['b-0500', 'b-0402'])
  })

  it('a press that was stopped marks the row and says why; nothing was given', () => {
    const error = new ApiError('conflict', 409, 'conflict', 'Somebody has B-0402 now.', null, [{ path: 'basket/TAKEN/b-0402', message: 'Somebody has B-0402 now.', label: 'B-0402', words: { en: 'Somebody has B-0402 now.', it: 'Adesso B-0402 ce l’ha qualcuno.' } }])
    const stopped = stoppedBasketsOf(error)!
    expect(stopped).toHaveLength(1)
    const rows = withStopped(shareRowsOf(NOW), stopped)
    expect(rows.map((row) => row.stopped?.stop ?? null)).toEqual([null, 'TAKEN'])
    const text = textOf(render(createElement(ShareOutWindow, { rows, now: NOW, busy: false, problem: null, onRow: nothing, onShare: nothing, onClose: nothing })))
    expect(text).toContain('Somebody has B-0402 now.')
    expect(text).toContain('Give 2 baskets')
  })

  it('the request is the one command; the warnings of several people each name theirs', () => {
    expect(shareOutRequest([{ workerId: 'w', bundleIds: ['b'] }])).toMatchObject({ path: '/production/dispatch/give', body: { gives: [{ workerId: 'w', bundleIds: ['b'] }] } })
    const error = new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'override/NOT_QUALIFIED', message: 'x', label: 'Omar Ortis' }])
    expect(namedWarnings(error, [{ code: 'NOT_QUALIFIED', words: 'Not set up.' }])).toEqual([{ code: 'NOT_QUALIFIED', words: 'Omar Ortis: Not set up.' }])
  })
})

it('a team for one order: one press on a team; the one that has it is not pressed; several teams open the whole window', () => {
  const text = textOf(render(createElement(PickTeamWindow, { title: 'SO-0105', teams: [{ team: NOOR, load: '3 of 8 baskets', takesNewOrders: true, has: false }], busy: false, problem: null, onPick: nothing, onShare: nothing, onClose: nothing })))
  expect(text).toContain('A team for SO-0105')
  expect(text).toContain('3 of 8 baskets')
  expect(text).toContain('Share it between teams…')
})

it('the answer is read as the server gives it; an amount in it is not kept', () => {
  expect(personOf(teamsNowSchema.parse({ ...NOW, people: [{ ...OMAR, amountMinor: 5 }] }), 'emp-omar')).toEqual(OMAR)
  expect(personOf({ ...NOW, named: false }, 'emp-omar')).toBeNull()
})
