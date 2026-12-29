import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FloorWordsProvider } from '../../lib/floor-words/provider'
import { LOCALES, type FloorLocale } from '../../lib/i18n/locales'
import { CATALOGUE, messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import type { BasketRow, BasketTeam } from '../basket/api'
import { basketHome, FRAME, PACKING, PATCH, QUALITY, STITCHING } from '../basket/fixtures'
import { DepartmentPickWindow, type DepartmentPickModel } from '../basket/home/view/DepartmentPick'
import { deptOf } from '../basket/model'
import { signedInFrame } from '../frame/fixtures'
import { phoneHead } from '../frame/phone-head'
import { phoneNavOf } from '../frame/phone-nav'
import { FloorFrameView } from '../frame/view/FloorFrameView'
import { basketsOf, groupLate, groupsOf, inDepartment, numbersOf, rowLookOf, teamBasketsOf, teamNumbersOf } from './model'
import { LeaderHomeView, type LeaderHomeViewModel } from './view/LeaderHomeView'

/**
 * N27 (the Owner, 2026-12-17: "the team leader's Baskets tab does not change when a department is picked; add All departments too") —
 * the Baskets part shows the department picked in the phone's head: its list, its four numbers, its count and its empty sentence, at once
 * (a view over the team read's own rows: a pick never adds a row). A team leader's department window starts with All departments; a
 * worker's never has it. All departments sends nothing (the session keeps its department and station) and stays until sign-out.
 */

vi.mock('../basket/help', () => ({ HELP_READY: false, ProblemTile: () => null, AskTile: () => null, PhotoTile: () => null, NotesTile: () => null, AskWindow: () => null, ProblemCard: () => null, AskCard: () => null }))
// The DS Modal opens only in a browser: here it draws in place, so the window's words are read (as look-owr-s5-42).
vi.mock('../../lib/i18n/ds-parts', async (original) => {
  const actual = await original<typeof import('../../lib/i18n/ds-parts')>()
  const { createElement: h } = await import('react')
  const Modal = ({ open, title, children }: { open: boolean; title?: unknown; children?: unknown }) => (open ? h('section', { role: 'dialog' }, h('h2', null, title as never), children as never) : null)
  return { ...actual, Modal }
})

const src = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const drawIn = (locale: FloorLocale, namespaces: readonly string[], node: ReactElement): string =>
  renderToString(createElement(FloorWordsProvider, { locale, children: createElement(I18nProvider, { locale: locale === 'ur' ? 'en' : locale, messages: messagesFor(locale, [...namespaces]), children: node }) }))

const here = basketHome().here // four baskets in Stitching (one working, one with a problem)
const coming = basketHome().comingNext // two in Patch & print
const outside: BasketRow = { ...coming[1]!, bundleId: 'bnd-B-0499', code: 'B-0499', step: { operationId: null, department: null } }
const TEAM: BasketTeam = {
  team: { id: 'team-1', name: 'Team Noor', picture: null },
  numbers: { working: 2, waiting: 5, late: 0, problem: 1 },
  forYou: basketHome().forYou,
  orders: [
    { salesOrderId: 'so-1', customerCode: 'SEED-C1', picture: null, baskets: [...here, coming[0]!] },
    { salesOrderId: 'so-2', customerCode: 'SEED-C2', picture: null, baskets: [coming[1]!, outside] },
  ],
  people: [{ key: 'w-1', name: 'Ada Demo', holds: null }],
  missing: 0,
  missingSet: false,
  ask: null,
  doneToday: 3,
  handover: null,
}
const ALL_ROWS = TEAM.orders.flatMap((order) => order.baskets.map((row) => row.bundleId))

describe('N27 — the leader\'s Baskets part follows the department picked', () => {
  it('a department keeps only its baskets; an order left empty goes; the order itself stays whole (Change all sends every basket)', () => {
    const groups = groupsOf(TEAM, null, PATCH.id)
    expect(groups.flatMap((group) => group.rows.map((row) => row.code))).toEqual(['B-0440', 'B-0433'])
    expect(groups.find((group) => group.key === 'so-1')!.order.baskets).toHaveLength(5)
    expect(groupsOf(TEAM, null, QUALITY.id)).toEqual([])
    // Stitching: only so-1 has baskets there
    expect(groupsOf(TEAM, null, STITCHING.id).map((group) => group.key)).toEqual(['so-1'])
  })

  it('All departments (null) keeps every basket, as before; a basket outside every department only there', () => {
    expect(groupsOf(TEAM, null, null).flatMap((group) => group.rows.map((row) => row.bundleId)).sort()).toEqual([...ALL_ROWS].sort())
    expect(groupsOf(TEAM, null)).toEqual(groupsOf(TEAM, null, null))
    expect(inDepartment(outside, null)).toBe(true)
    for (const look of [STITCHING, PATCH, QUALITY, PACKING]) expect(inDepartment(outside, look.id)).toBe(false)
  })

  it('the wall: a pick never adds a row (every department\'s rows are rows of the team read)', () => {
    for (const look of [STITCHING, PATCH, QUALITY, PACKING]) {
      for (const filter of [null, 'working', 'given', 'waiting', 'late', 'problem'] as const) {
        for (const row of groupsOf(TEAM, filter, look.id).flatMap((group) => group.rows)) expect(ALL_ROWS).toContain(row.bundleId)
      }
    }
  })

  it('the five numbers and the count follow: All = the server\'s; a department = the same rules over its rows', () => {
    expect(numbersOf(TEAM, null)).toEqual(teamNumbersOf(TEAM))
    expect(numbersOf(TEAM, STITCHING.id)).toEqual({ working: 1, given: 0, waiting: 3, late: 0, problem: 1 })
    expect(numbersOf(TEAM, PATCH.id)).toEqual({ working: 1, given: 0, waiting: 1, late: 0, problem: 0 })
    expect(numbersOf(TEAM, QUALITY.id)).toEqual({ working: 0, given: 0, waiting: 0, late: 0, problem: 0 })
    expect(basketsOf(TEAM, null)).toBe(teamBasketsOf(TEAM))
    expect(basketsOf(TEAM, STITCHING.id)).toBe(4)
    expect(basketsOf(TEAM, QUALITY.id)).toBe(0)
  })
})

describe('N27 — the empty sentence and its All departments button', () => {
  const draw = (model: LeaderHomeViewModel, locale: FloorLocale = 'en') => drawIn(locale, ['floor', 'floor-basket', 'floor-board', 'floor-lineview'], createElement(LeaderHomeView, { model, onAction: () => undefined }))
  const model = (department: string | null, departmentId: string | null): LeaderHomeViewModel => ({
    frame: FRAME,
    pick: { current: null, open: false, departments: [], stations: null, problem: null, busy: false },
    part: 'baskets',
    state: 'ready',
    team: TEAM,
    numbers: numbersOf(TEAM, departmentId),
    filter: null,
    forYou: [],
    groups: groupsOf(TEAM, null, departmentId).map((group) => ({ group, late: groupLate(group), rows: group.rows.map((row) => rowLookOf(row, 'en')) })),
    total: basketsOf(TEAM, departmentId),
    department,
    readAt: 0,
    people: [],
    load: { orders: 2, baskets: 7 },
    asks: 0,
    chain: null,
    canHandover: false,
    locale: 'en',
  })

  it('a department with no basket of the team: "No basket of your team in Quality now." and the All departments button', () => {
    const html = draw(model('Quality check', QUALITY.id))
    expect(html).toContain('No basket of your team in Quality check now.')
    expect(html).toContain('>All departments<')
    expect(html).not.toContain(CATALOGUE.en['floor-board']!['leader.empty']!)
  })

  it('All departments: the list, and no department sentence', () => {
    const html = draw(model(null, null))
    expect(html).not.toContain('No basket of your team in')
    expect(html.match(/fw-ld-row-step/g)?.length).toBe(7)
  })

  for (const locale of LOCALES) {
    it(`the words in ${locale}: All departments and the empty sentence, no key left`, () => {
      expect(CATALOGUE[locale]['floor-basket']!['dept.all']).toBeTruthy()
      expect(CATALOGUE[locale]['floor-board']!['leader.emptyDept']).toContain('{dept}')
      const html = draw(model('X', QUALITY.id), locale as FloorLocale)
      expect(html).not.toMatch(/(?:^|[\s>"])(?:leader|dept)\.[a-zA-Z]+/)
    })
  }
})

describe('N27 — the department window: All departments for a team leader only', () => {
  const departments = [STITCHING, PATCH, QUALITY].map((look) => deptOf(look, 'en')!)
  const windowOf = (pick: Partial<DepartmentPickModel>, locale: FloorLocale = 'en'): string =>
    drawIn(locale, ['floor-basket'], createElement(DepartmentPickWindow, { model: { current: departments[0]!, open: true, departments, stations: null, problem: null, busy: false, ...pick }, onAction: () => undefined }))

  it('a leader\'s window: All departments FIRST, ringed when on', () => {
    const off = windowOf({ leader: true, all: false })
    expect(off.indexOf('fw-dpick-all')).toBeGreaterThan(-1)
    expect(off.indexOf('fw-dpick-all')).toBeLessThan(off.indexOf('Stitching'))
    expect(off).toMatch(/aria-pressed="false"[^>]*aria-label="All departments"|aria-label="All departments"[^>]*aria-pressed="false"/)
    const on = windowOf({ leader: true, all: true, current: null })
    expect(on).toMatch(/aria-pressed="true"[^>]*aria-label="All departments"|aria-label="All departments"[^>]*aria-pressed="true"/)
  })

  it('a worker\'s window never has it (need to know)', () => {
    expect(windowOf({})).not.toContain('fw-dpick-all')
    expect(windowOf({ leader: false })).not.toContain('All departments')
  })

  it('All departments sends nothing (no POST: works with no network) and is offered only to a leader', () => {
    const hook = src('../frame/phone-head.ts')
    const block = hook.slice(hook.indexOf("case 'pickAll':"), hook.indexOf('return setPick(CLOSED)', hook.indexOf("case 'pickAll':")))
    // Who leads no team has no such view.
    expect(hook).toContain('const views = leader && !head.noTeam')
    expect(block).toContain('if (!views || !person) return')
    expect(block).toContain('phoneHead.noteAll(person, true)')
    expect(block).not.toContain('pickDepartment')
    expect(block).not.toContain('choose(')
    expect(hook).toContain('...(views ? { all: allOn } : {}),')
  })
})

describe('N27 — the phone head keeps All departments until a department is picked or the session ends', () => {
  afterEach(() => phoneHead.reset())
  const STITCH = { id: STITCHING.id, number: STITCHING.number, name: STITCHING.name, shortName: STITCHING.shortName, tone: STITCHING.tone, icon: STITCHING.icon }

  it('noteAll sets it; a department read keeps it; a department PICK clears it; another person starts without it', () => {
    phoneHead.noteDepartment('w-1', STITCH)
    phoneHead.noteAll('w-1', true)
    expect(phoneHead.get().allDepartments).toBe(true)
    phoneHead.noteDepartment('w-1', STITCH) // a read
    expect(phoneHead.get().allDepartments).toBe(true)
    phoneHead.noteDepartment('w-1', STITCH, true) // a pick
    expect(phoneHead.get().allDepartments).toBe(false)
    phoneHead.noteAll('w-1', true)
    phoneHead.noteTeam('w-2', null)
    expect(phoneHead.get()).toMatchObject({ person: 'w-2', allDepartments: false })
  })

  it('the pill says All departments (no department colour on the bar)', () => {
    phoneHead.noteDepartment('w-1', STITCH)
    phoneHead.noteAll('w-1', true)
    const frame = { ...signedInFrame('tile.baskets'), phone: { nav: phoneNavOf({ leader: true, onChain: false, path: '/floor', from: null }), person: 'w-1' } }
    const html = drawIn('en', ['floor', 'floor-basket'], createElement(FloorFrameView, { frame }, 'job'))
    expect(html).toContain('>All departments<')
    expect(html).not.toContain('fw-dept-tone-cyan')
    expect(html).not.toContain('class="fw-fhead-dn"')
  })

  it('kept for the session on this device (sessionStorage by session), read back once, forgotten at sign-out', () => {
    expect(src('../frame/PhoneHeadHost.tsx')).toContain('if (allDepartmentsKept(sessionKey)) phoneHead.noteAll(person, true)')
    expect(src('../frame/PhoneHeadHost.tsx')).toContain('keepAllDepartments(sessionKey, head.allDepartments)')
    const app = src('../FloorApp.tsx')
    expect(app).toContain("leader={Boolean(me?.permissions.includes('floor.lead'))} sessionKey={sessionKey} />")
    expect(app).toContain('forgetAllDepartments() // N27')
    expect(src('../frame/all-departments.ts')).toContain('window.sessionStorage')
  })
})

describe('N27 — the pages read the pick', () => {
  it('the leader\'s home reads again after a pick and filters by the head\'s department (All: none)', () => {
    const home = src('./LeaderHome.tsx')
    expect(home).toContain('}, [read, person, online, undone, head.picks, queueSnapshot.lastSentAt])')
    // Moved with the leader's day: its first screen, and every basket opened from it, are the whole team's until a department is picked again.
    expect(home).toContain('const dayOpen = Boolean(team?.day) && (!allOpen || wholeTeam === head.picks)')
    expect(home).toContain('const department = dayOpen || head.allDepartments || !head.look ? null : head.look.id')
    expect(home).toContain('groupsOf(team, filter, department)')
    expect(home).toContain('numbers: team ? numbersOf(team, department) : null,')
    expect(home).toContain('total: team ? basketsOf(team, department) : 0,')
  })

  it('the floor Board\'s chip follows a pick in the head', () => {
    const board = src('../board/Board.tsx')
    expect(board).toContain('if (!head.allDepartments) setChip(firstChip(chipsOf(board), head.look?.id ?? null))')
    expect(board).toContain('}, [head.picks, head.look, head.allDepartments, board])')
  })
})
