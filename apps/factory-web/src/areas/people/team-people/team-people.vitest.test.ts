import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../../../lib/api/errors'
import { LOCALES } from '../../../lib/i18n/locales'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { person } from '../everybody/fixtures'
import { choicesOf, heldOf, NS, picksOf, problemOf, shownChoices, toggled, type TeamPeopleModel } from './model'
import { putBack } from './use-team-people'

/** A team of the people who exist: who is offered, what one press sends, and the way back. */

const noTeam = { team: null, leader: null }
const TARIQ = person('tariq', 'Tariq Leader', noTeam)
const AMIR = person('amir', 'Amir Cutter')
const LIA = person('lia', 'Lia Leads', { isLead: true })
const SANA = person('sana', 'Sana Stitcher', { ...noTeam, employeeId: null, employeeVersion: null })
const LEFT = person('omar', 'Omar Left', { ...noTeam, state: 'LEFT' })
const OFFICE = person('olga', 'Olga Office', { ...noTeam, employeeId: null, floor: null })
const ALL = [AMIR, TARIQ, LIA, SANA, LEFT, OFFICE]
const names = (rows: readonly { readonly name: string }[]) => rows.map((row) => row.name)
const model = (over: Partial<TeamPeopleModel> = {}): TeamPeopleModel => ({ team: null, sites: [{ id: 's', name: 'Seed plant A1' }], siteId: 's', name: '', query: '', choices: choicesOf(ALL, { teamId: null, keepsRecords: true }), chosen: [], leader: null, busy: false, problem: null, ...over })

describe('who is offered', () => {
  it('everybody who exists and still works, who has no team first; a login of the office alone is nobody of the floor', () => {
    expect(names(choicesOf(ALL, { teamId: null, keepsRecords: true }))).toEqual(['Sana Stitcher', 'Tariq Leader', 'Amir Cutter', 'Lia Leads'])
    expect(names(shownChoices(choicesOf(ALL, { teamId: null, keepsRecords: true }), 'tariq'))).toEqual(['Tariq Leader'])
  })
  it('a worker without a staff record is shown with the reason to who keeps none, never left out: nobody makes them twice', () => {
    expect(choicesOf(ALL, { teamId: null, keepsRecords: false }).find((one) => one.name === 'Sana Stitcher')).toMatchObject({ held: 'noRecord' })
    expect(choicesOf(ALL, { teamId: null, keepsRecords: true }).find((one) => one.name === 'Sana Stitcher')).toMatchObject({ held: null })
  })
  it('who is in this team already is not asked again', () => {
    expect(names(choicesOf(ALL, { teamId: 'team-1', keepsRecords: true }))).toEqual(['Sana Stitcher', 'Tariq Leader'])
  })
})

describe('one press', () => {
  it('sends the record where there is one, else the floor sign-in, and one leader', () => {
    expect(picksOf(model().choices!, ['sana', 'tariq'], 'tariq')).toEqual([{ workerId: 'w-sana' }, { employeeId: 'e-tariq', leads: true }])
  })
  it('a tick taken away takes the star away too', () => {
    expect(toggled({ chosen: ['tariq', 'amir'], leader: 'tariq' }, 'tariq')).toEqual({ chosen: ['amir'], leader: null })
  })
  it('waits for the name; a team that stands waits for somebody to come', () => {
    expect(heldOf(model())).toBe('held.name')
    expect(heldOf(model({ name: 'Red team' }))).toBeNull()
    expect(heldOf(model({ team: { id: 't', name: 'Red team', leader: null } }))).toBe('held.people')
    expect(heldOf(model({ siteId: '' }))).toBe('held.site')
  })
  it('the server’s no names the person', () => {
    const error = new ApiError('conflict', 409, 'conflict', 'Sana Stitcher has no staff record yet: who keeps the records makes it first.', null, [{ path: 'refusal/NO_RECORD', message: '' }])
    expect(problemOf(error)).toMatchObject({ key: 'problem.noRecord', words: expect.stringContaining('Sana Stitcher') })
  })
})

describe('the way back', () => {
  const calls: string[] = []
  const api = {
    get: async (path: string) => (calls.push(`GET ${path}`), { team: { id: path.split('/').at(-1), name: 'x', version: 4, lead: null, members: [] } }),
    post: async (path: string, options: { body: unknown }) => (calls.push(`POST ${path} ${JSON.stringify(options.body)}`), {}),
    request: async (method: string, path: string, options: { body: unknown }) => (calls.push(`${method} ${path} ${JSON.stringify(options.body)}`), { team: {} }),
  } as never
  it('puts everybody back, gives the other team its leader again, and a new team goes away', async () => {
    calls.length = 0
    const choices = model().choices!
    const came = choices.filter((one) => ['sana', 'lia'].includes(one.key))
    // Sana’s record was made by the press: only the answer knows it.
    await putBack(api, { team: { id: 'new', name: 'Red team', version: 2, lead: null, members: [{ employeeId: 'e-new', name: 'Sana Stitcher' }, { employeeId: 'e-lia', name: 'Lia Leads' }] }, came: [], recordsMade: 1 }, came, null)
    expect(calls).toEqual([
      'POST /people/teams/moves {"moves":[{"employeeId":"e-new","teamId":null},{"employeeId":"e-lia","teamId":"team-1"}]}',
      'GET /people/teams/team-1',
      'PUT /people/teams/team-1/lead {"version":4,"employeeId":"e-lia"}',
      'GET /people/teams/new',
      'POST /people/teams/new/archive {"version":4}',
    ])
  })
  it('a team that stood keeps standing, with the leader it had', async () => {
    calls.length = 0
    await putBack(api, { team: { id: 't', name: 'Red team', version: 2, lead: null, members: [] }, came: [], recordsMade: 0 }, model().choices!.filter((one) => one.key === 'tariq'), { id: 't', name: 'Red team', leader: 'e-old' })
    expect(calls.at(-1)).toBe('PUT /people/teams/t/lead {"version":4,"employeeId":"e-old"}')
  })
})

describe('its words', () => {
  it('stand in both languages, with the same keys', () => {
    const keys = (value: unknown, at = ''): string[] => (value && typeof value === 'object' ? Object.entries(value).flatMap(([key, one]) => keys(one, `${at}.${key}`)) : [at])
    const [first, ...others] = LOCALES.map((locale) => keys(messagesFor(locale, [NS])[NS]).sort())
    for (const other of others) expect(other).toEqual(first)
    expect(first!.length).toBeGreaterThan(30)
    expect(renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', [NS]) }, 'x'))).toContain('x')
  })
})
