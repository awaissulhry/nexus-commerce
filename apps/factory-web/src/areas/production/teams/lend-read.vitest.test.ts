import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LOCALES } from '../../../lib/i18n/locales'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'

/**
 * "Lend {name}" from the person's own page, with "All sites" on top: the teams are read for the person's OWN site, and what could not be read is
 * said, never "There is no other team" or "Home team: none". The living hook in a bare "DOM", made-up people and teams.
 */
const h = vi.hoisted(() => {
  const doc = { nodeType: 9, nodeName: '#document', activeElement: null, defaultView: null as unknown, addEventListener() {}, removeEventListener() {} }
  const win = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} }
  doc.defaultView = win
  Object.assign(globalThis, { window: win, document: doc, IS_REACT_ACT_ENVIRONMENT: true })
  return {
    container: () => ({ nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, addEventListener() {}, removeEventListener() {} }),
    hook: null as unknown,
    board: vi.fn(),
    loans: vi.fn(),
    teams: vi.fn(),
  }
})
vi.mock('./api', async (original) => ({ ...(await original<object>()), getTeamsBoard: h.board }))
vi.mock('../../people/_shared/api', async (original) => ({ ...(await original<object>()), listLoans: h.loans, listTeams: h.teams }))
vi.mock('@nexus/ui/components', async (original) => ({ ...(await original<object>()), Modal: (props: { open: boolean; children?: unknown }) => (props.open ? createElement('div', null, props.children as never) : null) }))

const { useLendWindow } = await import('./use-lend')
const { LendWindow } = await import('./view/LendWindow')
type Hook = ReturnType<typeof useLendWindow>

const TEAMS = [{ id: 'team-1', name: 'Team Uno', picture: null }, { id: 'team-2', name: 'Team Due', picture: null }]
const Probe = ({ siteId, ...held }: { siteId?: string | null; board?: unknown; teams?: unknown }) => {
  h.hook = useLendWindow({} as never, { ...(siteId === undefined ? {} : { siteId }), ...(held as object), locale: 'en', onDone: () => undefined })
  return null
}
const hook = () => h.hook as Hook
const drawn = (locale: (typeof LOCALES)[number] = 'en') => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'teams-board', 'window-shell']) }, createElement(LendWindow, { model: hook().model, actions: hook().actions })))
let root: Root
const show = (siteId?: string | null, held: { board?: unknown; teams?: unknown } = {}) => act(async () => root.render(createElement(Probe, { ...(siteId === undefined ? {} : { siteId }), ...held })))
const open = (own?: string | null) => act(async () => hook().open({ employeeId: 'e-1', name: 'Ada Prova' }, 'team-1', own))

beforeEach(() => {
  h.board.mockReset().mockResolvedValue({ teams: TEAMS, columns: [] })
  h.loans.mockReset().mockResolvedValue({ loans: [] })
  h.teams.mockReset().mockResolvedValue({ teams: [] })
  root = createRoot(h.container() as unknown as Element)
})
afterEach(() => act(async () => root.unmount()))

it('all sites on top: the teams of the person’s own site', async () => {
  await show(null)
  await open('site-b')
  expect(h.board.mock.calls.map((call) => call[1])).toEqual(['site-b'])
  expect(h.teams.mock.calls.map((call) => call[1])).toEqual(['site-b'])
  expect(drawn()).toContain('Home team: Team Uno')
  expect(drawn()).toContain('Team Due')
  // The next person works at another site: the board is that one's.
  await open('site-c')
  expect(h.board.mock.calls.map((call) => call[1])).toEqual(['site-b', 'site-c'])
})

it.each(['board', 'loans', 'teams'] as const)('the %s not read: said in both languages, and read again', async (what) => {
  h[what].mockRejectedValue(new Error('no answer'))
  await show('site-a')
  await open()
  for (const locale of LOCALES) expect(drawn(locale)).toMatch(locale === 'it' ? /Non è stato possibile leggere le squadre/ : /could not be read\. Try again/)
  expect(drawn()).not.toContain('There is no other team')
  expect(drawn()).not.toContain('Home team: none')
  h[what].mockResolvedValue(what === 'board' ? { teams: TEAMS, columns: [] } : what === 'loans' ? { loans: [] } : { teams: [] })
  await act(async () => hook().actions.onRetry!())
  expect(drawn()).not.toContain('could not be read')
  expect(drawn()).toContain('Team Due')
})

it('no site is known: nobody is asked, and it is not "no other team"', async () => {
  await show(null)
  await open(null)
  expect(h.board).not.toHaveBeenCalled()
  expect(drawn()).toContain('could not be read')
})

it('a site with one team only: there really is no other', async () => {
  h.board.mockResolvedValue({ teams: [TEAMS[0]], columns: [] })
  await show('site-a')
  await open()
  expect(drawn()).toContain('There is no other team')
})

const LENT = { loans: [{ id: 'loan-1', version: 3, state: 'RUNNING', toTeam: { name: 'Team Due' }, toLine: { name: 'Line 2' }, startsAt: '2026-12-28T08:00:00.000Z', endsAt: '2027-01-04T22:59:00.000Z' }] }
const PAGE = { board: { teams: TEAMS, columns: [] }, teams: [] }

it.each([['with its site', 'site-a'], ['without a site', undefined]] as const)('the Teams page gives its own board and teams (%s): the loan that runs is asked all the same, and "Back" is there', async (_how, siteId) => {
  h.loans.mockResolvedValue(LENT)
  await show(siteId, PAGE)
  await open()
  expect(h.loans).toHaveBeenCalledTimes(1)
  expect([h.board.mock.calls, h.teams.mock.calls]).toEqual([[], []])
  expect(hook().model).toMatchObject({ unread: false, reading: false, running: { to: 'Team Due' } })
  expect(drawn()).toContain('on loan to Team Due until')
})

it('opened before the page has its teams: they are read here, and "Reading…" ends', async () => {
  await show('site-a', { board: PAGE.board, teams: null })
  await open()
  expect(h.teams.mock.calls.map((call) => call[1])).toEqual(['site-a'])
  expect(hook().model.reading).toBe(false)
})
