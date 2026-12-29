import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import type { Department } from '../../../lib/department/model'
import { LOCALES } from '../../../lib/i18n/locales'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { pictureOf, toneOfName } from '../../../lib/people-picture/model'
import { sourceOfPicture, type ApiPicture } from '../../../lib/people-picture/schema'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { chipClassesOf, chipsOf, inOrder } from '../../_shared/record-frame/band-testing'
import type { ApiClient } from '../../../lib/api/client'
import { getEmployeeCanWorkIn, getEmployeeFacts, type EmployeeFacts, type PersonRow } from './api'
import { designScreen, LIA_RECORD, PEOPLE, UNITS } from './fixtures'
import { designScreen as windowsScreen } from './windows/fixtures'
import {
  addDraftOf,
  addHeldOf,
  bossOf,
  chainOf,
  closeBlockersOf,
  dragOf,
  dragText,
  fitZoomOf,
  hitsOf,
  isAsk,
  keepMerge,
  leaderChanged,
  leftRowOf,
  levelsOf,
  listRowsOf,
  maxBasketsOf,
  mergeBodyOf,
  mergeCandidatesOf,
  mergeDraftOf,
  mergeHeldOf,
  mergeLeadersOf,
  mergeMovesOf,
  moveAskOf,
  moveChoicesOf,
  moveTargetsOf,
  newUnitDraftOf,
  newUnitParentOf,
  offeredTonesOf,
  openOrdersOf,
  personBodyOf,
  personDraftOf,
  personFlagsOf,
  personHeldOf,
  pickColour,
  pickIcon,
  pickLetters,
  pictureDraftOf,
  structureHref,
  structureRightsOf,
  subtreeIds,
  tabOf,
  personTabsOf,
  unitTabsOf,
  termsOf,
  tickMerge,
  toggleWorksFor,
  treeOf,
  unitBodyOf,
  unitDraftOf,
  unitHeldOf,
  UNIT_TABS,
  viewOf,
  withLeader,
  zoomBy,
  ownFactChangesOf,
  ownFactsHeldOf,
  ownFactsOf,
  takeOutHeldOf,
  roleShown,
} from './model'
import { PersonProfileView } from './view/PersonProfileView'
import { StructureView } from './view/StructureView'
import { UnitProfileView } from './view/UnitProfileView'

/**
 * owb-ss8 (S3 web B; design plan § 5zb, § 5zd) — People › Factory structure (8.1) and its profiles and windows (8.2). Written, not run
 * (Owner rule: checks at the end). Made-up data (fixtures.ts).
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const tree = treeOf(UNITS, PEOPLE)
const node = (id: string) => tree.byId.get(id)!
// owr-s3-fin1: two made-up departments, as every department chip reads one
const CUTTING = { no: 2, tone: 'orange' as const, icon: 'scissors', name: 'Cutting', shortName: 'Cutting', id: 'd-cut' }
const STITCHING = { no: 4, tone: 'cyan' as const, icon: 'shirt', name: 'Stitching', shortName: 'Stitching', id: 'd-stitch' }

describe('8.1 the tree from the flat read', () => {
  it('owb-ss-lm3a: the levels (the top counted), the zoom steps and Fit (50 % … 100 %, steps of 5)', () => {
    expect(levelsOf(tree)).toBe(3)
    expect(levelsOf(treeOf([], []))).toBe(0)
    expect(zoomBy(100, 10)).toBe(110)
    expect(zoomBy(120, 10)).toBe(120)
    expect(zoomBy(50, -10)).toBe(50)
    expect(fitZoomOf(1028, 1000)).toBe(100)
    expect(fitZoomOf(828, 1000)).toBe(80)
    expect(fitZoomOf(200, 1000)).toBe(50)
    expect(fitZoomOf(0, 1000)).toBe(100)
  })

  it('open units only, a unit under its parent, the API order kept; people at home, the leader first; totals count the units under', () => {
    expect(tree.roots.map((root) => root.unit.id)).toEqual(['u-top'])
    expect(node('u-top').children.map((kid) => kid.unit.id)).toEqual(['u-floor', 'u-quality'])
    expect(tree.byId.has('u-old')).toBe(false)
    expect(node('t-noor').here[0]!.name).toBe('Noor Nadir')
    expect(node('t-noor').total).toBe(6)
    expect(node('u-floor').total).toBe(1 + 6 + 2 + 1)
    expect(node('u-top').total).toBe(13)
    expect(tree.loose.map((row) => row.name)).toEqual(['Pavel Pattern'])
    expect(tree.order.map((each) => each.unit.id)).toEqual(['u-top', 'u-floor', 't-noor', 't-kian', 't-lia', 'u-quality'])
  })

  it('a unit whose parent is unknown or closed is a root; a loop in the data places each unit once', () => {
    const odd = treeOf([...UNITS, { ...UNITS[1]!, id: 'u-lost', parentId: 'u-gone', name: 'Lost' }, { ...UNITS[1]!, id: 'u-a', parentId: 'u-b', name: 'A' }, { ...UNITS[1]!, id: 'u-b', parentId: 'u-a', name: 'B' }], PEOPLE)
    expect(odd.roots.map((root) => root.unit.id)).toEqual(expect.arrayContaining(['u-top', 'u-lost']))
    expect(odd.order.filter((each) => each.unit.id === 'u-a')).toHaveLength(1)
    expect(odd.order.filter((each) => each.unit.id === 'u-b')).toHaveLength(1)
  })

  it('the line up to the top, whom a person answers to', () => {
    expect(chainOf(tree, 't-noor').map((unit) => unit.id)).toEqual(['u-floor', 'u-top'])
    expect(bossOf(tree, PEOPLE.find((row) => row.employeeId === 'e-omar')!)).toEqual({ employeeId: 'e-noor', name: 'Noor Nadir' })
    expect(bossOf(tree, PEOPLE.find((row) => row.employeeId === 'e-noor')!)).toEqual({ employeeId: 'e-sven', name: 'Sven Supervisor' })
    expect(bossOf(tree, PEOPLE.find((row) => row.employeeId === 'e-lia')!)).toEqual({ employeeId: 'e-sven', name: 'Sven Supervisor' })
    expect(bossOf(tree, PEOPLE.find((row) => row.employeeId === 'e-otto')!)).toBeNull()
  })

  it('find: a unit by its name or kind, a person by name or role (letter case and accents aside); nothing typed marks nothing', () => {
    expect([...hitsOf(tree, 'QUALITY')]).toEqual(['u-quality'])
    expect([...hitsOf(tree, 'omar')]).toEqual(['t-noor'])
    expect([...hitsOf(tree, 'worker petra')]).toEqual(['t-noor'])
    expect([...hitsOf(tree, 'wörker')].sort()).toEqual(['t-kian', 't-lia', 't-noor'])
    expect(hitsOf(tree, '  ').size).toBe(0)
  })

  it('list ↔ chart: the list is the tree as rows; a shut unit hides its units; finding opens them; a phone starts with the list', () => {
    expect(listRowsOf(tree, new Set(), false).map((row) => row.depth)).toEqual([0, 1, 2, 2, 2, 1])
    expect(listRowsOf(tree, new Set(['u-floor']), false).map((row) => row.unit.id)).toEqual(['u-top', 'u-floor', 'u-quality'])
    expect(listRowsOf(tree, new Set(['u-floor']), true)).toHaveLength(6)
    expect(viewOf(null, true)).toBe('list')
    expect(viewOf(null, false)).toBe('chart')
    expect(viewOf('chart', true)).toBe('chart')
    expect(viewOf('nonsense', false)).toBe('chart')
  })
})

describe('8.1 drag → the Move window asks first and says what moves', () => {
  it('the drag text round trip; anything else reads as nothing', () => {
    expect(dragOf(dragText({ kind: 'unit', id: 't-noor' }))).toEqual({ kind: 'unit', id: 't-noor' })
    expect(dragOf(dragText({ kind: 'person', id: 'e-omar' }))).toEqual({ kind: 'person', id: 'e-omar' })
    expect(dragOf('file:///x')).toBeNull()
    expect(dragOf(null)).toBeNull()
  })

  it('a unit under another unit: the move body and the people that go with it', () => {
    const ask = moveAskOf(tree, { kind: 'unit', id: 't-noor' }, 'u-quality')
    expect(isAsk(ask) && ask).toEqual({ kind: 'unit', unitId: 't-noor', parentId: 'u-quality', from: 'Floor A', to: 'Quality', people: 6 })
    expect(moveAskOf(tree, { kind: 'unit', id: 'u-quality' }, null)).toMatchObject({ kind: 'unit', parentId: null, to: null })
  })

  it('refused in words: under a team, under itself or a unit under it, where it is already', () => {
    expect(moveAskOf(tree, { kind: 'unit', id: 'u-quality' }, 't-kian')).toEqual({ key: 'move.refused.team' })
    expect(moveAskOf(tree, { kind: 'unit', id: 'u-floor' }, 't-noor')).toEqual({ key: 'move.refused.self' })
    expect(moveAskOf(tree, { kind: 'unit', id: 'u-floor' }, 'u-floor')).toEqual({ key: 'move.refused.self' })
    expect(moveAskOf(tree, { kind: 'unit', id: 't-kian' }, 'u-floor')).toEqual({ key: 'move.refused.same' })
    expect(moveAskOf(tree, { kind: 'unit', id: 'u-nothing' }, 'u-floor')).toEqual({ key: 'move.refused.gone' })
  })

  it('a person to a unit (a team takes people); a leader who moves leaves the unit without a leader; a person in no unit can be put in one', () => {
    expect(moveAskOf(tree, { kind: 'person', id: 'e-omar' }, 't-kian')).toEqual({ kind: 'person', employeeId: 'e-omar', unitId: 't-kian', from: 'Team Noor', to: 'Team Kian', leaves: false })
    expect(moveAskOf(tree, { kind: 'person', id: 'e-noor' }, 't-kian')).toMatchObject({ leaves: true })
    expect(moveAskOf(tree, { kind: 'person', id: 'e-omar' }, 't-noor')).toEqual({ key: 'move.refused.same' })
    expect(moveAskOf(tree, { kind: 'person', id: 'e-pavel' }, 'u-quality')).toMatchObject({ kind: 'person', from: null, to: 'Quality' })
  })

  it('Move… (the keyboard twin): a unit may go to the top or under a unit that is not a team, not itself, not its own parent', () => {
    const targets = moveTargetsOf(tree, { kind: 'unit', id: 't-noor' })
    expect(targets.top).toBe(true)
    expect(targets.units.map((each) => each.unit.id)).toEqual(['u-top', 'u-quality'])
    expect(moveTargetsOf(tree, { kind: 'unit', id: 'u-top' }).top).toBe(false)
    expect(moveTargetsOf(tree, { kind: 'person', id: 'e-omar' }).units.map((each) => each.unit.id)).not.toContain('t-noor')
    expect(subtreeIds(node('u-floor'))).toEqual(['u-floor', 't-noor', 't-kian', 't-lia'])
  })
})

describe('8.2 the windows — merge, close, the picture, the profile, the person', () => {
  it('merge: the same kind only, tick ≥ 1, which profile stays (its name and leader follow), the body, what moves', () => {
    expect(mergeCandidatesOf(tree, 't-noor').map((each) => each.unit.id)).toEqual(['t-kian', 't-lia'])
    expect(mergeCandidatesOf(tree, 'u-quality').map((each) => each.unit.id)).toEqual(['u-floor'])
    let draft = mergeDraftOf(tree, 't-noor')
    expect(mergeHeldOf(draft)).toEqual({ key: 'merge.held.pick' })
    draft = tickMerge(tickMerge(draft, 't-kian'), 't-lia')
    expect(mergeHeldOf(draft)).toBeNull()
    draft = { ...draft, step: 'confirm' }
    draft = keepMerge(tree, draft, 't-kian')
    expect(draft).toMatchObject({ keepId: 't-kian', name: 'Team Kian', leaderId: 'e-kian' })
    expect(mergeLeadersOf(tree, draft).map((leader) => leader.name)).toEqual(['Noor Nadir', 'Kian Kole'])
    // owr-s3-26 (P org.js:238): the people of EVERY unit of the merger, the one that stays too
    expect(mergeMovesOf(tree, draft)).toEqual({ people: 7 + tree.byId.get('t-kian')!.total, units: 2 })
    expect(mergeBodyOf({ ...draft, name: ' Team Noor and Kian ' })).toEqual({ keepId: 't-kian', mergeIds: ['t-noor', 't-lia'], name: 'Team Noor and Kian', leaderEmployeeId: 'e-kian' })
    expect(mergeHeldOf({ ...draft, name: '  ' })).toEqual({ key: 'merge.held.name' })
    expect(tickMerge(draft, 't-lia').picked).toEqual(['t-kian'])
  })

  it('close: the words say what to move first (units under it, its people, its open orders); the top never closes', () => {
    expect(closeBlockersOf(node('u-floor'), 0)).toEqual([
      { key: 'close.units', params: { count: 3 } },
      { key: 'close.people', params: { count: 1 } },
    ])
    expect(closeBlockersOf(node('t-lia'), openOrdersOf(LIA_RECORD))).toEqual([
      { key: 'close.people', params: { count: 1 } },
      { key: 'close.orders', params: { count: 1 } },
    ])
    expect(closeBlockersOf(node('u-top'), 0)[0]).toEqual({ key: 'close.top' })
    expect(closeBlockersOf({ ...node('t-lia'), here: [] }, 0)).toEqual([])
  })

  it('the picture: letters · 12 icons · 10 colours; an unknown icon or colour changes nothing; no photo', () => {
    const picture = pictureDraftOf(UNITS[0]!.picture, UNITS[0]!.name) // owr-s3-17: the unit's NAME, no fixed fallback tone any more
    expect(picture).toEqual({ kind: 'ICON', icon: 'factory', colour: 'emerald' })
    expect(pickLetters(picture)).toEqual({ kind: 'LETTERS', icon: null, colour: 'emerald' })
    expect(pickIcon(picture, 'scissors')).toEqual({ kind: 'ICON', icon: 'scissors', colour: 'emerald' })
    expect(pickIcon(picture, 'camera')).toBe(picture)
    expect(pickColour(picture, 'cyan').colour).toBe('cyan')
    expect(pickColour(picture, 'gold')).toBe(picture)
    expect(source('./view/PicturePicker.tsx')).not.toMatch(/type="file"|<img/)
  })

  it('Edit the profile: held words (name, a name taken, the basket limit), the body (a team has no kind word), the leader through today\'s PUT', () => {
    const draft = unitDraftOf(LIA_RECORD)
    expect(draft).toMatchObject({ id: 't-lia', version: 4, takesOrders: true, maxBaskets: '8', takesNewOrders: false })
    expect(unitHeldOf({ ...draft, name: ' ' }, [])).toEqual({ key: 'unit.held.name' })
    expect(unitHeldOf({ ...draft, name: 'team kián' }, ['Team Kian'])).toEqual({ key: 'unit.held.taken' })
    expect(unitHeldOf({ ...draft, maxBaskets: '0' }, [])).toEqual({ key: 'unit.held.max' })
    expect(unitHeldOf({ ...draft, maxBaskets: 'ten' }, [])).toEqual({ key: 'unit.held.max' })
    expect(unitHeldOf(draft, ['Team Kian'])).toBeNull()
    expect(maxBasketsOf('')).toBeNull()
    expect(maxBasketsOf('12')).toBe(12)
    expect(unitBodyOf({ ...draft, kindWord: 'Group', standInUntil: '2026-12-01' })).toMatchObject({ kindWord: null, maxBaskets: 8, takesNewOrders: false, standInEmployeeId: null, standInUntil: null, worksForPartyIds: [] })
    const lead = withLeader({ ...draft, standInId: 'e-lia' }, 'e-lia')
    expect(lead).toMatchObject({ leaderId: 'e-lia', standInId: null })
    expect(leaderChanged(lead, LIA_RECORD)).toBe(true)
    expect(leaderChanged(draft, LIA_RECORD)).toBe(false)
    expect(toggleWorksFor(toggleWorksFor(draft, 'party-a'), 'party-b').worksFor).toEqual(['party-a', 'party-b'])
    expect(toggleWorksFor(draft, null).worksFor).toEqual([])
  })

  it('A new unit: a team or another unit, under its parent, a colour of its own; a unit\'s body keeps its own kind word', () => {
    const draft = newUnitDraftOf({ siteId: 'site-a1', parentId: 'u-floor', takesOrders: false, count: 7 })
    // owr-s3-16 (D10): this pin MOVED with the list — the 8th of the design's ten is its amber, the DS yellow (org.js:27, :185)
    expect(draft).toMatchObject({ id: null, parentId: 'u-floor', picture: { kind: 'LETTERS', colour: 'yellow' } })
    expect(unitBodyOf({ ...draft, name: 'Floor C', kindWord: 'Group' })).toMatchObject({ name: 'Floor C', kindWord: 'Group', takesOrders: false, maxBaskets: null })
  })

  it('Edit the person: the phone only with the personal right; with us since is a date; reads and speaks is one language', () => {
    const draft = personDraftOf({ id: 'e-omar', version: 2, jobRole: 'Worker', phone: '+39 000 000', locale: 'ur', startDate: '2024-03-01T00:00:00.000Z' })
    expect(draft).toEqual({ employeeId: 'e-omar', version: 2, role: 'Worker', phone: '+39 000 000', locale: 'ur', since: '2024-03-01' })
    expect(personBodyOf(draft, false)).toEqual({ version: 2, jobRole: 'Worker', locale: 'ur', startDate: '2024-03-01' })
    expect(personBodyOf({ ...draft, phone: ' ' }, true)).toEqual({ version: 2, jobRole: 'Worker', locale: 'ur', startDate: '2024-03-01', phone: null })
    expect(personHeldOf({ ...draft, since: '' })).toEqual({ key: 'person.held.since' })
    expect(personHeldOf({ ...draft, locale: 'EN-gb' })).toEqual({ key: 'person.held.speaks' })
    expect(personHeldOf(draft)).toBeNull()
  })

  it('Add a person: both names, a unit, a start day', () => {
    const draft = addDraftOf('t-kian', '2026-11-28')
    expect(addHeldOf(draft)).toEqual({ key: 'add.held.name' })
    expect(addHeldOf({ ...draft, firstName: 'Dora', lastName: 'Dune', unitId: null })).toEqual({ key: 'add.held.unit' })
    expect(addHeldOf({ ...draft, firstName: 'Dora', lastName: 'Dune' })).toBeNull()
  })

  it('the address: one profile at a time, the tab (overview is the default), the view; rights from the session and the read', () => {
    expect(structureHref('/w/demo/people/structure', { unit: 't-noor', tab: 'overview' })).toBe('/w/demo/people/structure?unit=t-noor')
    expect(structureHref('/w/demo/people/structure', { unit: 't-noor', person: 'e-omar', tab: 'people' })).toBe('/w/demo/people/structure?unit=t-noor&tab=people')
    expect(structureHref('/w/demo/people/structure', { view: 'list' })).toBe('/w/demo/people/structure?view=list')
    expect(termsOf(new URLSearchParams('unit=t-noor&edit=1')).edit).toBe(true)
    expect(termsOf(new URLSearchParams('edit=1')).edit).toBe(false)
    const terms = termsOf(new URLSearchParams('person=e-omar&tab=history&new=team'))
    expect(terms).toEqual({ view: null, unit: null, person: 'e-omar', tab: 'history', newTeam: true, edit: false, made: false })
    expect(tabOf('work', UNIT_TABS)).toBe('work')
    expect(tabOf('money', UNIT_TABS)).toBe('overview')
    // owr-b-47: Employee.phone exists — the personal right shows the phone field again.
    expect(structureRightsOf(['people.structure.manage', 'people.employees.manage', 'fields.personal.view'], true)).toEqual({ manage: true, phone: true, editPerson: true })
    expect(structureRightsOf(['people.structure.manage'], false)).toEqual({ manage: false, phone: false, editPerson: false })
  })
})

describe('8.1 what a reader sees', () => {
  const html = (id: string, locale: 'en' | 'it' = 'en') => render(createElement(StructureView, { model: designScreen.cases.find((item) => item.id === id)!.model }), locale)

  it('the chart: the cards, the leader, the people count, the person in no unit yet; the closed unit is not drawn', () => {
    const text = textOf(html('chart'))
    expect(text).toContain('Seed Factory A')
    // owb-ss-lm3a (look match): the leader is a row of its own on the card — the face, the name, "leads" (prototype pLead).
    expect(text).toMatch(/Noor Nadir\s+leads/)
    expect(text).toContain('In no unit yet')
    expect(text).not.toContain('Old floor')
    expect(html('chart')).toContain('draggable="true"')
    expect(html('chart')).toContain('/w/demo/people/structure?unit=t-noor')
  })

  it('read only: no drag, no buttons, "You read this page"', () => {
    const page = html('read-only')
    expect(page).not.toContain('draggable="true"')
    expect(textOf(page)).toContain('You read this page')
    expect(textOf(page)).not.toContain('New unit…')
  })

  it('owb-ss-lm3a look match: the answer line with its levels, the drag note for the owner, Chart · List, Fit and zoom, the card count', () => {
    const text = textOf(html('chart'))
    expect(text).toMatch(/\d+ units? · \d+ teams? · \d+ people · \d+ levels?/)
    expect(text).toContain('Drag a unit onto another unit: it moves under it.')
    expect(text).toContain('Fit')
    expect(text).toContain('100%')
    expect(html('chart')).toContain('aria-pressed="true"')
    expect(text).not.toContain('Noor Nadir leads it')
    expect(textOf(html('read-only'))).not.toContain('Drag a unit onto another unit')
    expect(textOf(html('list'))).not.toContain('Fit')
  })

  it('every case draws in Italian with no key left on screen', () => {
    for (const item of designScreen.cases) expect(textOf(html(item.id, 'it')), item.id).not.toMatch(/\b(head|tools|unit|person|profile|loose|notice|error|common)\.[A-Za-z]/)
  })
})

describe('owb-ss-lm3b look match: the profiles', () => {
  const unitPage = (tab: 'overview' | 'people') =>
    textOf(
      render(
        createElement(UnitProfileView, {
          model: { path: '/w/demo/people/structure', prefix: '/w/demo', tab, state: 'ready', problem: null, node: node('t-lia'), record: LIA_RECORD, chain: chainOf(tree, 't-lia'), history: { rows: [], problem: null }, manage: true, people: true, addPerson: true, notice: null },
        }),
      ),
    )

  it('a unit: the band (back to the unit above, the acts), Who leads it with the line up, At a glance, People, Work now', () => {
    const text = unitPage('overview')
    expect(text).toContain('Floor A')
    expect(text).toContain('Edit the profile…')
    expect(text).toContain('Merge…')
    expect(text).toContain('Nobody leads it yet.')
    expect(text).toContain('this unit')
    expect(text).toContain('At a glance')
    expect(text).toContain('All people')
    expect(text).toContain('Work now')
    expect(text).toMatch(/1 order\s*\./)
    expect(text).toContain('No other figure: the team has fewer than 3 people')
  })

  it('a unit\'s People tab: the answer line, "In this unit" with Person · Role', () => {
    const text = unitPage('people')
    expect(text).toContain('In this unit')
    expect(text).toContain('Person')
    expect(text).toContain('Lia Lunde')
  })

  it('a person: Where this person works (role in unit, answers to), Role, Picture with letters only, Facts', () => {
    const row = PEOPLE.find((each) => each.employeeId === 'e-omar')!
    const text = textOf(
      render(
        createElement(PersonProfileView, {
          model: { path: '/w/demo/people/structure', tab: 'overview', state: 'ready', problem: null, row, line: [node('t-noor').unit, ...chainOf(tree, 't-noor')], boss: { employeeId: 'e-noor', name: 'Noor Nadir' }, facts: null, factsProblem: null, phone: false, history: { rows: [], problem: null }, edit: true, move: true, notice: null },
          actions: { onRetry: () => undefined, onEdit: () => undefined, onMove: () => undefined, onMakeLeader: () => undefined, onDismissNotice: () => undefined },
        }),
      ),
    )
    expect(text).toMatch(/Worker\s+in\s+Team Noor\s*\.\s*Answers to\s+Noor Nadir/)
    expect(text).toContain('Make leader of Team Noor')
    expect(text).toContain('No photo: the letters of the name are shown.')
    expect(text).not.toContain('Choose a photo')
  })
})

describe('owb-ss-lm3d: the History tab only with people.view (sales opens the structure with people.structure.view alone)', () => {
  const lia = (historyTab: boolean) =>
    render(
      createElement(UnitProfileView, {
        model: { path: '/w/demo/people/structure', prefix: '/w/demo', tab: 'overview', state: 'ready', problem: null, node: node('t-lia'), record: LIA_RECORD, chain: chainOf(tree, 't-lia'), history: { rows: null, problem: null }, manage: false, people: false, addPerson: false, notice: null, historyTab },
      }),
    )
  const omar = (historyTab: boolean) =>
    render(
      createElement(PersonProfileView, {
        model: { path: '/w/demo/people/structure', tab: 'overview', state: 'ready', problem: null, row: PEOPLE.find((each) => each.employeeId === 'e-omar')!, line: [node('t-noor').unit], boss: null, facts: null, factsProblem: null, phone: false, history: { rows: null, problem: null }, edit: false, move: false, notice: null, historyTab },
      }),
    )

  it('no people.view: no History tab and no link to it on the unit and the person profile; the address ?tab=history falls back to Overview', () => {
    expect(unitTabsOf(false)).toEqual(['overview', 'people', 'work'])
    expect(personTabsOf(false)).toEqual(['overview'])
    expect(tabOf('history', unitTabsOf(false))).toBe('overview')
    expect(tabOf('history', personTabsOf(false))).toBe('overview')
    expect(lia(false)).not.toContain('tab=history')
    expect(textOf(lia(false))).not.toContain('History')
    expect(omar(false)).not.toContain('tab=history')
    expect(lia(true)).toContain('tab=history')
    expect(omar(true)).toContain('tab=history')
    expect(source('./StructurePage.tsx')).toContain("terms.tab === 'history' && historyRight")
  })
})

describe('owb-ss-lm3e look match: section marks, window tiles, the person band, the windows in the design index', () => {
  const omarRow = PEOPLE.find((each) => each.employeeId === 'e-omar')!
  const omar = (over: Record<string, unknown> = {}) =>
    render(
      createElement(PersonProfileView, {
        model: { path: '/w/demo/people/structure', tab: 'overview', state: 'ready', problem: null, row: omarRow, line: [node('t-noor').unit], boss: null, facts: null, factsProblem: null, phone: false, history: { rows: null, problem: null }, edit: false, move: false, notice: null, ...over },
      }),
    )

  it('every profile section carries its mark (the kit\'s icon tile; the count where the prototype shows one)', () => {
    const unit = render(createElement(UnitProfileView, { model: { path: '/w/demo/people/structure', prefix: '/w/demo', tab: 'overview', state: 'ready', problem: null, node: node('t-lia'), record: LIA_RECORD, chain: chainOf(tree, 't-lia'), history: { rows: [], problem: null }, manage: false, people: false, addPerson: false, notice: null } }))
    expect((unit.match(/fw-sec-tile/g) ?? []).length).toBeGreaterThanOrEqual(4)
    expect((omar().match(/fw-sec-tile/g) ?? []).length).toBeGreaterThanOrEqual(4)
    expect(source('../../production/teams/view/OrderTeamPartView.tsx')).toContain('icon={<Users size={16} aria-hidden />}')
  })

  it('every S3 window has its head tile (WindowShell icon + tone); Give keeps a lone × at the row\'s right', () => {
    const windows = source('./view/StructureWindows.tsx')
    for (const tile of ['icon={isNew ? Plus : Pencil}', 'icon={ArrowRightLeft}', 'icon={Layers}', 'icon={Lock}', 'icon={Pencil} tone="blue"', 'icon={UserCheck} tone="emerald"', 'icon={X} tone="red"']) expect(windows, tile).toContain(tile)
    expect(source('../../production/teams/view/GiveTeamsWindow.tsx')).toContain('icon={Users}')
    expect(source('../../production/teams/view/LendWindow.tsx')).toMatch(/icon=\{Info\}\s+tone="slate"/) // owr-s3-fin2: its props one a line
    expect(source('../../production/teams/view/GiveTeamsWindow.tsx')).toContain("' is-wide'")
    expect(source('../../production/teams/teams.css')).toContain('.fw-tm-row.is-wide .fw-tm-row-acts')
  })

  it('the person band: Lend… and Take the person out… only when allowed; Can work in = DEPARTMENTS only (never a level)', () => {
    expect(textOf(omar())).not.toContain('Lend…')
    expect(textOf(omar())).not.toContain('Take the person out…')
    expect(textOf(omar())).not.toContain('Can work in')
    const all = textOf(omar({ lend: true, takeOut: true, canWorkIn: [CUTTING, STITCHING] }))
    expect(all).toContain('Lend…')
    expect(all).toContain('Take the person out…')
    expect(all).toContain('Can work in')
    expect(all).toContain('Stitching')
    const api = source('./api.ts')
    expect(api).toContain('.then((answer) => answer.departments)')
    expect(api).not.toMatch(/level\.level|assessed|level\.skill/)
    // owr-s3-5 step 4 (R6 B7): Take out starts today's leaver steps (people.leavers.manage only), never a bare team move.
    const page = source('./StructurePage.tsx')
    expect(page).toContain('startLeaving(api, employeeId, { lastWorkingDay: takeOut.lastDay })')
    expect(page).toContain('session.permissions.includes(LEAVERS_RIGHT)')
    expect(page).not.toContain('applyMoves(api, [{ employeeId, teamId: null }]')
  })

  it('owr-s3-5: the Take out window says the design\'s words; the day is asked (the leaver steps need it)', () => {
    for (const locale of ['en', 'it'] as const) {
      const words = CATALOGUE[locale]['factory-structure'] ?? {}
      expect(words['takeOut.body'], locale).toBeTruthy()
      expect(words['takeOut.lastDay'], locale).toBeTruthy()
      expect(words['takeOut.why'], locale).toBeUndefined()
    }
    expect(CATALOGUE.en['factory-structure']?.['takeOut.body']).toBe('The person leaves the factory. The history stays: who did what is never erased. A unit that this person leads has no leader then.')
    expect(takeOutHeldOf('2026-11-30')).toBeNull()
    expect(takeOutHeldOf('')).toEqual({ key: 'takeOut.held.day' })
  })

  it('owr-s3-5 (R6 B8): a person\'s own facts — the Facts rows from the server read (never a figure); the TEXT ones typed in Edit the profile, written at their version', () => {
    const field = (code: string, type: string, sortOrder: number, status = 'ACTIVE') => ({ id: `f-${code}`, companyId: null, code, columnId: `c-${code}`, type, labelIt: `IT ${code}`, labelEn: `EN ${code}`, section: 'main', sortOrder, required: false, unit: null, audience: 'OFFICE', grain: null, shownInPortal: false, status, version: 1, picklist: null, linkTo: null, linkRecordType: null, partyId: null })
    const value = (code: string, stored: unknown, version: number) => ({ code, value: stored, wordsIt: null, wordsEn: null, version, changedAt: '2026-11-01T09:00:00.000Z', changedById: 'u-1' })
    const read = { fields: [field('locker', 'TEXT', 2), field('shoe', 'TEXT', 1), field('old', 'TEXT', 3, 'ARCHIVED'), field('speed', 'NUMBER', 4)], values: [value('shoe', '43', 4), value('speed', 12, 1)] } as unknown as Parameters<typeof ownFactsOf>[0]
    const facts = ownFactsOf(read, 'en')
    // a NUMBER field never: no figure about one person's work
    expect(facts).toEqual([
      { code: 'shoe', label: 'EN shoe', value: '43', version: 4 },
      { code: 'locker', label: 'EN locker', value: '', version: null },
    ])
    expect(ownFactsOf(read, 'it')[0]!.label).toBe('IT shoe')
    expect(ownFactChangesOf(facts, { shoe: ' 44 ', locker: 'B-12' })).toEqual([
      { code: 'shoe', value: '44', version: 4 },
      { code: 'locker', value: 'B-12', version: null },
    ])
    expect(ownFactChangesOf(facts, { shoe: '43' })).toEqual([])
    expect(ownFactChangesOf(facts, { shoe: '' })).toEqual([{ code: 'shoe', value: null, version: 4 }])
    expect(ownFactsHeldOf({ shoe: 'x'.repeat(201) })).toEqual({ key: 'held.long', params: { count: 200 } })
    expect(ownFactsOf(null, 'en')).toEqual([])
    const page = source('./StructurePage.tsx')
    expect(page).toContain('getOwnFacts(api, terms.person)')
    expect(source('./api.ts')).toContain('/facts`')
  })

  it('the structure windows are design cases (W1–W8 and Take out), each a window', () => {
    expect(windowsScreen.cases.map((item) => item.id)).toEqual(['edit', 'new', 'move', 'move-ask', 'merge', 'merge-confirm', 'close', 'ready', 'add', 'person', 'take-out'])
    expect(windowsScreen.cases.find((item) => item.id === 'move-ask')!.model).toMatchObject({ kind: 'move', model: { ask: { kind: 'unit' } } })
  })
})

describe('owb-ss-lm3h look match: People table columns, Move every unit, New orders buttons, Ready-made, Close, Merge, the person windows', () => {
  it('Move… lists every unit; the ones it may not go to carry the reason (itself and under it, a team, where it is already)', () => {
    const choices = moveChoicesOf(tree, { kind: 'unit', id: 't-kian' })
    expect(choices.map((choice) => choice.node.unit.id)).toEqual(tree.order.map((node) => node.unit.id))
    expect(choices.find((choice) => choice.node.unit.id === 'u-quality')!.refusal).toBeNull()
    expect(choices.find((choice) => choice.node.unit.id === 't-noor')!.refusal).toEqual({ key: 'move.refused.team' })
    expect(choices.find((choice) => choice.node.unit.id === 'u-floor')!.refusal).toEqual({ key: 'move.refused.same' })
    expect(choices.find((choice) => choice.node.unit.id === 't-kian')!.refusal).toEqual({ key: 'move.refused.self' })
  })

  it('the People tab: Can work in (owr-s3-fin1: department chips, org.js:143) and Loan (to which team, until) per person; "—" when not known', () => {
    const html = (canWorkIn: ReadonlyMap<string, readonly Department[]> | null, loans: ReadonlyMap<string, { to: string; until: string }> | null) =>
      render(createElement(UnitProfileView, { model: { path: '/w/demo/people/structure', prefix: '/w/demo', tab: 'people', state: 'ready', problem: null, node: node('t-lia'), record: LIA_RECORD, chain: chainOf(tree, 't-lia'), history: { rows: [], problem: null }, manage: false, people: false, addPerson: false, notice: null, canWorkIn, loans } }))
    const page = (canWorkIn: Parameters<typeof html>[0], loans: Parameters<typeof html>[1]) => textOf(html(canWorkIn, loans))
    const known = page(new Map([['e-lia', [CUTTING, STITCHING]]]), new Map([['e-lia', { to: 'Team Noor', until: '2026-12-01' }]]))
    expect(known).toContain('Can work in')
    expect(known).toContain('Loan')
    expect(known).toContain('Stitching')
    expect(known).toContain('on loan to Team Noor until')
    expect(html(new Map([['e-lia', [CUTTING, STITCHING]]]), null).match(/class="fw-dept-chip fw-dept-tone-[a-z]+"/g)).toEqual(['class="fw-dept-chip fw-dept-tone-orange"', 'class="fw-dept-chip fw-dept-tone-cyan"'])
    expect(page(null, null)).toContain('—')
  })

  it('the windows follow the prototype: New orders two buttons, Ready-made icon tiles + "in use", Close lists what to do as rows with Merge… as its act, Merge lists every unit', () => {
    const windows = source('./view/StructureWindows.tsx')
    expect(windows).not.toContain('<Toggle')
    expect(windows).toContain("t('unit.takesNoNew')")
    expect(windows).toContain('READY_ICONS[kind]')
    expect(windows).toContain("t('ready.inUse')")
    expect(windows).toContain('className="fw-fs-blocker"')
    expect(windows).toContain("{ words: t('profile.merge'), onAct: onMerge")
    expect(windows).toContain("model.tree ? model.tree.order : model.candidates")
    expect(windows).toContain("t('add.ownRole')")
    // owr-s3-fin3 (finish audit row 8): "A new role…" is the profile's Role section (org.js:175), no more Edit the profile's
    expect(windows).not.toContain("t('person.newRole')")
    expect(source('./view/PersonProfileView.tsx')).toContain("t('person.newRole')")
    expect(source('./StructurePage.tsx')).toContain('previewReadyMade(api, kind, readyAt).then((answer) => ({ kind, same: answer.rows.length === 0 }))')
    expect(windowsScreen.cases.find((item) => item.id === 'ready')!.model).toMatchObject({ kind: 'ready', model: { inUse: 'SUPERVISORS' } })
  })
})

describe('walls and seams', () => {
  it('no figure about one person: the reads carry no speed, count, rank or pay per person; the phone is optional (the personal right)', () => {
    const api = source('./api.ts')
    expect(api).not.toMatch(/\b(speed|rank|output|piecesDone|pay)\b\s*:/)
    expect(api).toContain('phone: z.string().nullable().optional()')
    expect(source('./view/PersonProfileView.tsx')).toContain('model.phone && facts.phone')
  })

  it('no new route: the profiles are addresses of the same page; the base\'s page stub is replaced', () => {
    expect(source('../../../app/(office)/w/[company]/people/structure/page.tsx')).toContain('<StructurePage />')
    expect(source('./StructurePage.tsx')).toContain('termsOf(params)')
  })

  it('the team window of Employees › Teams opens the shared profile; the Teams page\'s New team opens A new unit as a team', () => {
    expect(source('../employees/teams/view/TeamWindow.tsx')).toContain('<OpenProfileLink prefix={prefix} unitId={team.id}')
    // owr-s3-fin3 (finish audit row 19; teams.js:154): over the Teams page itself, through the SAME hook as this page (no ?new=team link)
    expect(source('../../production/teams/TeamsPage.tsx')).toContain('openNew(tree?.roots[0]?.unit.id ?? null, true)')
    expect(source('../../production/teams/TeamsPage.tsx')).not.toContain('/people/structure?new=team')
    expect(source('./StructurePage.tsx')).toContain('const unitWindow = useUnitWindow(api, {')
  })

  it('the words: factory-structure has the same keys in en and it', () => {
    const en = Object.keys(CATALOGUE.en['factory-structure'] ?? {}).sort()
    expect(en.length).toBeGreaterThan(200)
    expect(Object.keys(CATALOGUE.it['factory-structure'] ?? {}).sort()).toEqual(en)
  })
})

describe('owb-ss-lm4h a profile is the kit\'s `pt` room (lead 88 + S2 after #2241)', () => {
  it('the unit and person profiles carry fw-fs-page, a `pt` inline-size container, so their head buttons come under the title on a phone; the chart page does not', () => {
    for (const view of ['./view/UnitProfileView.tsx', './view/PersonProfileView.tsx']) expect(source(view), view).toContain('<div className="fw-fs fw-fs-page">')
    expect(source('./view/StructureView.tsx')).not.toContain('fw-fs-page')
    expect(source('./structure.css')).toMatch(/\.fw-fs-page \{ container: pt \/ inline-size; \}/)
    expect(source('../../../lib/record-sections/record-sections.css')).toContain('@container pt (max-width: 619px)')
  })
})

// ---- owr-s3-10 (S3 look round W2; owr-b-13 13.2): the structure's notes are the design's note (lib/note), not the DS Banner ----
describe('owr-s3-10: the drag note, the closed unit and the ready-made answer wear the design\'s note', () => {
  it('org.js:115 the drag note: the hand, the bold first sentence, the rest', () => {
    const view = source('./view/StructureView.tsx')
    expect(view).toContain("import { Note } from '../../../../lib/note/Note'")
    expect(view).toContain("<Note tone=\"info\" icon={<Hand aria-hidden />} lead={t('head.dragTitle')}>")
    expect(view).not.toContain("<Banner tone=\"info\" icon={<Hand")
  })

  it('org.js:158 the closed unit: the lock, "This unit is closed." in bold, then "Its history stays." (en + it)', () => {
    expect(source('./view/UnitProfileView.tsx')).toContain("<Note tone=\"info\" icon={<Lock aria-hidden />} lead={t('profile.closedLead')}>")
    for (const locale of LOCALES) {
      const words = CATALOGUE[locale]['factory-structure'] ?? {}
      expect(words['profile.closedLead'], locale).toBeTruthy()
      expect(words['profile.closedMore'], locale).toBeTruthy()
      expect(words['profile.closedNote'], locale).toBeUndefined()
    }
    expect(CATALOGUE.en['factory-structure']?.['profile.closedLead']).toBe('This unit is closed.')
  })

  it('org.js:266 Ready-made: "Nothing changes" is an info note with its check; the units that change a warn note with the alert', () => {
    const windows = source('./view/StructureWindows.tsx')
    expect(windows).toContain("<Note tone=\"info\" icon={<Check aria-hidden />}>")
    expect(windows).toContain("<Note tone=\"warn\" icon={<AlertTriangle aria-hidden />} lead={t('ready.changes', { count: changes.length })}>")
    expect(windows).not.toContain("<Banner tone=\"success\" icon={<Check")
  })
})

describe('owr-s3-10 (W2-8, W2-9): Take out, the Facts card and Edit the profile as the design', () => {
  const windows = source('./view/StructureWindows.tsx')
  const css = source('./structure.css')

  it('org.js:262 Take out: its sentence at the body\'s size in the text colour (the last working day + the leaver steps stay: law)', () => {
    expect(windows).toContain("<p className=\"fw-fs-say\">{t('takeOut.body')}</p>")
    expect(css).toMatch(/\.fw-fs-say \{\s*margin: 0;\s*color: var\(--nds-text\);/)
  })

  it('org.js person sec info: Where, Role and Facts carry the design\'s ⓘ (en + it)', () => {
    const view = source('./view/PersonProfileView.tsx')
    expect(view).toContain("info={t('person.whereInfo')")
    expect(view).toContain("info={t('person.roleInfo')}")
    expect(view.match(/info=\{t\('person\.factsInfo'\)\}/g)).toHaveLength(2)
    for (const locale of LOCALES) for (const key of ['whereInfo', 'roleInfo', 'factsInfo', 'ownFactsNone', 'addOwnFact', 'phoneOptional', 'sinceOptional']) expect(CATALOGUE[locale]['factory-structure']?.[`person.${key}`], `${locale} ${key}`).toBeTruthy()
    expect(CATALOGUE.en['factory-structure']?.['person.factsInfo']).toBe('Phone, language, and your own facts about this person.')
    expect(CATALOGUE.en['factory-structure']?.['person.phoneOptional']).toBe('Phone (not needed)')
  })

  it('org.js pedit: "Your own facts" is always there; with no field it says where a fact is made and "Add your own fact" opens Admin › Fields', () => {
    expect(windows).toContain('{model.ownFacts ? (')
    expect(windows).toContain("{model.ownFacts.length === 0 ? <p className=\"fw-fs-quiet\">{t('person.ownFactsNone')}</p> : null}")
    expect(windows).toContain("{t('person.addOwnFact')}")
    expect(source('./StructurePage.tsx')).toContain("factsHref: session.permissions.includes('fields.manage') ? `${prefix}/admin/fields` : null")
  })

  it('v2.css:854 the languages are 34-high pills (chosen = the primary\'s soft ground and line); the phone field is 40 high', () => {
    expect(windows).toContain('className="fw-fs-pchip" aria-pressed={draft.locale === code}')
    expect(css).toMatch(/\.fw-fs-acts \.fw-fs-pchip\.nds-btn \{\s*height: 34px;\s*padding: 0 13px;[\s\S]*?border-radius: 17px;/)
    expect(css).toMatch(/\.nds-field\.fw-fs-inp \{\s*height: 40px;/)
  })
})

// ---- owr-s3-10b (R-78b, the lead 2026-11-30: New unit as the design — prototype org.js oe, v2.css:1102-1103) ----
describe('owr-s3-10b: New unit — the kind choice, the solid colours, "Group", your own facts', () => {
  const windows = source('./view/StructureWindows.tsx')
  const css = source('./structure.css')

  it('the kind: two plain buttons, the chosen one in the primary\'s soft ground, line and words (no box, no solid fill)', () => {
    expect(windows).toContain('<div className="fw-fs-kinds" role="group" aria-label={t(\'unit.whatItIs\')}>')
    expect(windows).toContain('className="fw-fs-kind" aria-pressed={draft.takesOrders}')
    expect(windows).not.toContain('<Button active={draft.takesOrders}')
    expect(css).toMatch(/\.fw-fs-kinds \.fw-fs-kind\.nds-btn\[aria-pressed='true'\] \{\s*background: var\(--nds-primary-soft\);\s*border-color: var\(--nds-primary\);\s*color: var\(--nds-primary\);/)
  })

  it('"What kind of unit (your own word is fine)" starts as "Group" on a new unit; a team has no kind word (en + it)', () => {
    expect(CATALOGUE.en['factory-structure']?.['unit.kind']).toBe('What kind of unit (your own word is fine)')
    for (const locale of LOCALES) expect(CATALOGUE[locale]['factory-structure']?.['unit.kindHint'], locale).toBeUndefined()
    expect(newUnitDraftOf({ siteId: 's', parentId: null, takesOrders: false, count: 0, kindWord: 'Group' }).kindWord).toBe('Group')
    expect(newUnitDraftOf({ siteId: 's', parentId: null, takesOrders: true, count: 0, kindWord: 'Group' }).kindWord).toBe('')
    // owr-s3-fin3: the unit window moved into its hook (use-unit-window.ts); the page gives it the catalogue's "Group"
    expect(source('./use-unit-window.ts')).toContain("kindWord: team ? '' : draft.kindWord || groupWord")
    expect(source('./StructurePage.tsx')).toContain("groupWord: t('kind.GROUP'),")
  })

  it('a colour is a 24 px round swatch of its solid tone (no letters); the chosen ringed in the primary', () => {
    expect(source('./view/PicturePicker.tsx')).toContain('className={`fw-fs-swatch t-${tone}`} aria-pressed={picture.colour === tone}')
    // owr-s3-16 (D10): the design's ten, and violet for a unit that still holds it
    for (const tone of ['emerald', 'orange', 'pink', 'purple', 'blue', 'red', 'cyan', 'yellow', 'slate', 'indigo', 'violet']) expect(css, tone).toContain(`.fw-fs-swatch.t-${tone} { background: var(--nds-grid-tone-${tone}-solid); }`)
    expect(css).toMatch(/\.fw-fs-swatch\[aria-pressed='true'\] \{\s*box-shadow: 0 0 0 2px var\(--nds-primary\);/)
  })

  it('"Your own facts" under How it works on a new unit too: the design\'s line, where a fact is made, Add your own fact → Admin › Fields', () => {
    expect(windows).toContain("<p className=\"fw-fs-quiet\">{t('unit.ownFactsLine')}</p>")
    expect(windows).not.toContain('{isNew ? null : (\n            <>\n              <h3 className="fw-fs-h3">{t(\'unit.ownFacts\')}</h3>')
    for (const locale of LOCALES) expect(CATALOGUE[locale]['factory-structure']?.['unit.ownFactsLine'], locale).toBeTruthy()
    // owr-s3-fin3: the window's model is built in its hook; the page gives the door (fields.manage)
    expect(source('./use-unit-window.ts')).toContain('customers, factsHref, held: unitHeld')
    expect(source('./StructurePage.tsx')).toContain("factsHref: session.permissions.includes('fields.manage') ? `${prefix}/admin/fields` : null,\n    onMade:")
  })
})

describe('owr-s3-10c (re-shoot of R-77, R-78a, W2-8, W2-9b, R-78b/c)', () => {
  const css = source('./structure.css')
  // owr-s3-14 (BASE look B-25): the page head is the design band now (no DS dense head, no 50 % cap to lift) — its line keeps its link on it
  it('the page head line keeps its link on the line (the line flows as text inside the design band\'s chips)', () => {
    expect(css).toMatch(/\.fw-fs-pband-meta:has\(> \.fw-fs-pband-link\) \{\s*display: inline;/)
    expect(css).not.toContain('.nds-detailhdr.fw-fs-pband')
  })
  it('a ready-made choice keeps its tile left of both lines; the day fields are 40 high; the picture beside the name is 72', () => {
    expect(css).toMatch(/\.fw-fs-choice \{\s*display: flex;\s*flex-wrap: nowrap;/)
    expect(css).toMatch(/\.nds-datefield\.fw-fs-date > \.nds-listbox-btn \{\s*min-height: 40px;/)
    expect(source('./view/StructureWindows.tsx').match(/<DateField className="fw-fs-date" /g)).toHaveLength(4)
    expect(css).toMatch(/\.fw-fs-bigface \.fw-ppic\.is-lg,\s*\.fw-fs-who > \.fw-ppic\.is-lg \{\s*width: 72px;/)
  })
})

// ---- owr-s3-13 (owr-b-18 18.1, #2392; prototype org.js:211 / :248 `mwin('oemodal', …)`, css/v2.css:1120 `.oemodal`) ----
describe('owr-s3-13: Edit the profile / A new unit and Edit the profile of a person are the design\'s 880 wide', () => {
  it('both windows name `width={880}`; no window of the structure keeps the DS 920 `size="xl"`', () => {
    const windows = source('./view/StructureWindows.tsx')
    expect(windows.match(/width=\{880\}/g)).toHaveLength(2)
    expect(windows).toContain("      width={880} // owr-s3-13")
    expect(windows).toContain("title={t('person.editTitle')} subtitle={model.name} width={880} act={{ words: t('unit.save')")
    expect(windows).not.toContain('size="xl"')
    expect(windows).not.toMatch(/ width=\{(?!880\})/)
  })
})

// ---- owr-s3-13 (BASE's print research A2: remove what the design does not draw; prototype unitBand / personBand / officeShell head) ----
describe('owr-s3-13: the page band draws no shell Print', () => {
  it('PageBand draws the record\'s own acts (Edit the profile, Move…) and never the shell\'s `slot.actions`', () => {
    const band = source('./parts/PageBand.tsx')
    expect(band).not.toMatch(/\{slot\.actions\}|slot\.actions \?/)
    expect(band).not.toMatch(/actions \|\| slot\.actions/)
    // owr-s3-14: the acts at the design band's end (`.fw-rcf-dacts`), the record's own only
    expect(band).toContain('{actions ? <div className="fw-rcf-dacts">{actions}</div> : null}')
    for (const file of ['./view/UnitProfileView.tsx', './view/PersonProfileView.tsx']) expect(source(file), file).toMatch(/<PageBand[\s\S]*?\n {10}actions=\{/)
  })
})

// ---- owr-s3-14 (BASE look B-25; plan § 3 D12; prototype ui.js:164-168 bandHTML, org.js:123-126 unitBand, :163-166 personBand) ----
describe('owr-s3-14: the unit and person bands are the design band (BASE look B-25)', () => {
  /** The design band's html: from the band to its first closing div (the acts' box, or the band's own when it has no act). */
  const bandIn = (html: string): string => {
    const at = html.indexOf('class="fw-rcf-dband')
    return at < 0 ? '' : html.slice(at, html.indexOf('</div>', at))
  }
  /** The words of the band's chips (chipsOf starts inside the chips' tag and may end inside the acts' one). */
  const wordsOf = (chips: string): string => textOf(chips.slice(chips.indexOf('>') + 1).replace(/<[^>]*$/, ''))
  const FACTS: EmployeeFacts = { id: 'e-omar', name: 'Omar Ortis', site: { id: 'site-a1' }, jobRole: 'Worker', locale: 'en', startDate: '2024-03-01', phone: null, status: 'ACTIVE', version: 1, onLoan: false, onFloor: true }
  const unitPage = (over: Partial<typeof LIA_RECORD> = {}, manage = true) =>
    render(
      createElement(UnitProfileView, {
        model: { path: '/w/demo/people/structure', prefix: '/w/demo', tab: 'overview', state: 'ready', problem: null, node: node('t-lia'), record: { ...LIA_RECORD, ...over }, chain: chainOf(tree, 't-lia'), history: { rows: [], problem: null }, manage, people: manage, addPerson: manage, notice: null },
      }),
    )
  const personPage = (row: PersonRow, home: string | null, facts: EmployeeFacts | null, over: Record<string, unknown> = {}) =>
    render(
      createElement(PersonProfileView, {
        model: { path: '/w/demo/people/structure', tab: 'overview', state: 'ready', problem: null, row, line: home ? [node(home).unit, ...chainOf(tree, home)] : [], boss: null, facts, factsProblem: null, phone: false, history: { rows: [], problem: null }, edit: true, move: true, notice: null, ...over },
        actions: { onRetry: () => undefined, onEdit: () => undefined, onMove: () => undefined, onDismissNotice: () => undefined },
      }),
    )
  const omar = PEOPLE.find((each) => each.employeeId === 'e-omar')!
  const pavel = PEOPLE.find((each) => each.employeeId === 'e-pavel')!

  it('PageBand draws the record frame\'s design band (48 px, 15 px bold title), never the DS DetailHeader, and no ⋯', () => {
    const band = source('./parts/PageBand.tsx')
    expect(band).not.toContain('DetailHeader')
    expect(band).not.toContain('@nexus/ui/patterns')
    expect(band).toContain("import '../../../_shared/record-frame/record-frame.css'")
    for (const part of ['fw-rcf-dband', 'fw-rcf-dback', 'fw-rcf-pic', 'fw-rcf-dtitle', 'fw-rcf-dref', 'fw-rcf-dchips', 'fw-rcf-dstatus', 'fw-rcf-dacts']) expect(band, part).toContain(`className="${part}`)
    expect(band).not.toMatch(/MoreHorizontal|<Menu\b/)
    // the band's look is the record frame's (one band for every D12 record) — never a copy in the structure's own stylesheet
    const frame = source('../../_shared/record-frame/record-frame.css')
    expect(frame).toMatch(/\.fw-rcf-dband \{[^}]*min-height: 48px;/)
    expect(frame).toMatch(/\.fw-rcf-dtitle \{[^}]*font-size: var\(--nds-font-size-md\); font-weight: var\(--nds-font-weight-bold\);/)
    expect(source('./structure.css')).not.toMatch(/\.fw-rcf-d/)
    for (const html of [unitPage(), personPage(omar, 't-noor', FACTS)]) {
      expect(html).toContain('class="fw-rcf-dband fw-fs-pband"')
      expect(html).not.toContain('nds-detailhdr')
      expect(bandIn(html)).not.toContain('aria-haspopup="menu"')
    }
  })

  it('the phone: the kind or role hidden and the buttons on a full-width row (the frame\'s rules), so the band is the design\'s 3 rows', () => {
    const frame = source('../../_shared/record-frame/record-frame.css')
    expect(frame).toMatch(/@media \(max-width: 719px\) \{[^}]*\.fw-rcf-dref \{ display: none; \}/)
    expect(frame).toMatch(/\.fw-rcf-dacts \{ width: 100%; margin-left: 0; justify-content: flex-start; \}/)
  })

  it('a unit: ‹ the unit above · the picture · the name · the kind · "takes orders" violet · Edit the profile… Move… Merge… Close…', () => {
    const band = bandIn(unitPage())
    expect(inOrder(textOf(band), ['Floor A', 'Team Lia', 'takes orders', 'Edit the profile…', 'Move…', 'Merge…', 'Close…'])).toBe(true)
    expect(band).toContain('class="fw-rcf-pic"')
    expect(band).toMatch(/<h1 class="fw-rcf-dtitle">Team Lia<\/h1>/)
    expect(band).toMatch(/<span class="fw-rcf-dref">Team<\/span>/)
    expect(chipClassesOf(chipsOf(band))).toEqual(['nds-tag neutral fw-band-chip is-violet'])
    // a closed team: takes orders violet · closed slate, and no act (the design: `run && !u.closed`)
    const closed = bandIn(unitPage({ closed: true }))
    expect(chipClassesOf(chipsOf(closed))).toEqual(['nds-tag neutral fw-band-chip is-violet', 'nds-tag neutral fw-band-chip is-slate'])
    expect(wordsOf(chipsOf(closed))).toBe('takes orders closed')
    expect(closed).not.toContain('fw-rcf-dacts')
    // a unit that takes no order: its own kind word, no flag; a reader without the right: no act
    const group = bandIn(unitPage({ takesOrders: false, kindWord: 'Group' }, false))
    expect(group).toMatch(/<span class="fw-rcf-dref">Group<\/span>/)
    expect(group).not.toContain('fw-rcf-dchips')
    expect(group).not.toContain('fw-rcf-dacts')
  })

  it('a person: ‹ the home unit · the letters · the name · the role · flags in their tones · Edit the profile… Move… Lend… Take the person out…', () => {
    const band = bandIn(personPage(omar, 't-noor', FACTS, { lend: true, takeOut: true }))
    expect(inOrder(textOf(band), ['Team Noor', 'Omar Ortis', 'Worker', 'Edit the profile…', 'Move…', 'Lend…', 'Take the person out…'])).toBe(true)
    expect(band).toMatch(/<span class="fw-rcf-dref">Worker<\/span>/)
    expect(band).not.toContain('fw-rcf-dchips')
    // on loan: blue, with the calendar
    const loan = bandIn(personPage(omar, 't-noor', { ...FACTS, onLoan: true }))
    expect(chipClassesOf(chipsOf(loan))).toEqual(['nds-tag info fw-band-chip is-blue'])
    expect(wordsOf(chipsOf(loan))).toBe('on loan')
    // in no unit yet: yellow; the band says "Move…" (the design's band), "Put in a unit…" stays the Where section's
    const loose = personPage(pavel, null, FACTS)
    expect(chipClassesOf(chipsOf(bandIn(loose)))).toEqual(['nds-tag warning fw-band-chip is-yellow'])
    expect(wordsOf(chipsOf(bandIn(loose)))).toBe('in no unit yet')
    expect(textOf(bandIn(loose))).toContain('Move…')
    expect(textOf(bandIn(loose))).not.toContain('Put in a unit…')
    expect(textOf(loose)).toContain('Put in a unit…')
  })

  it('a person who left: "left" slate, never "in no unit yet", no act (the design: `run && !gone`); Where says so in the design\'s words', () => {
    const html = personPage(leftRowOf(FACTS), null, { ...FACTS, status: 'LEFT', onLoan: true }, { lend: true, takeOut: true })
    const band = bandIn(html)
    expect(chipClassesOf(chipsOf(band))).toEqual(['nds-tag neutral fw-band-chip is-slate'])
    expect(wordsOf(chipsOf(band))).toBe('left')
    expect(band).not.toContain('fw-rcf-dacts')
    expect(textOf(html)).toContain('Left the factory. The history stays.')
    expect(textOf(html)).not.toContain('In no unit yet.')
  })

  it('roleShown: the role somebody wrote; else what they do on the floor, in the reader’s language; else nothing', () => {
    expect(roleShown({ role: 'Capo taglio', floorRoles: ['Operator'] }, 'it')).toBe('Capo taglio')
    expect(roleShown({ role: null, floorRoles: ['Cutting operator', 'Made-up role'] }, 'it')).toBe('Tagliatore, Made-up role')
    expect(roleShown({ role: null, floorRoles: ['Cutting operator'] }, 'en')).toBe('Cutting operator')
    expect(roleShown({ role: null, floorRoles: [] }, 'it')).toBeNull()
    expect(roleShown({ role: null }, 'it')).toBeNull()
  })

  it('personFlagsOf / leftRowOf: the flags from the person\'s own read and the home unit; a person who left from that read', () => {
    expect(personFlagsOf(null, true)).toEqual({ onLoan: false, left: false, loose: false })
    expect(personFlagsOf(null, false)).toEqual({ onLoan: false, left: false, loose: true })
    expect(personFlagsOf({ status: 'ACTIVE', onLoan: true }, true)).toEqual({ onLoan: true, left: false, loose: false })
    expect(personFlagsOf({ status: 'LEFT', onLoan: true }, false)).toEqual({ onLoan: false, left: true, loose: false })
    expect(leftRowOf(FACTS)).toEqual({ employeeId: 'e-omar', name: 'Omar Ortis', unitId: null, isLeader: false, role: 'Worker', picture: { kind: 'LETTERS', icon: null, colour: null, letters: '' } })
  })

  it('the person\'s read keeps the status and ONE loan fact (a loan runs now) — no reason, no who; the page opens a person who left from it', async () => {
    const answer = (loans: unknown, status?: string) => ({ employee: { id: 'e-omar', name: 'Omar Ortis', site: { id: 'site-a1' }, jobRole: 'Worker', locale: 'en', startDate: '2024-03-01', version: 1, ...(status ? { status } : {}) }, loans, floorSignIns: [] })
    const apiOf = (body: unknown) => ({ get: async (_path: string, options: { schema: { parse: (value: unknown) => unknown } }) => options.schema.parse(body) }) as unknown as ApiClient
    expect(await getEmployeeFacts(apiOf(answer([{ state: 'ENDED', reason: 'x' }, { state: 'RUNNING', reason: 'y' }], 'ACTIVE')), 'e-omar')).toMatchObject({ status: 'ACTIVE', onLoan: true })
    expect(await getEmployeeFacts(apiOf(answer([{ state: 'PLANNED' }], 'LEFT')), 'e-omar')).toMatchObject({ status: 'LEFT', onLoan: false })
    expect(await getEmployeeFacts(apiOf(answer(undefined)), 'e-omar')).toMatchObject({ status: 'ACTIVE', onLoan: false })
    expect(JSON.stringify(await getEmployeeFacts(apiOf(answer([{ state: 'RUNNING', reason: 'y' }], 'ACTIVE')), 'e-omar'))).not.toContain('reason')
    // owr-s3-fin1 (org.js:168 `floor`): a person with a floor sign-in works on the floor; only that yes / no is kept, never the count.
    expect(await getEmployeeFacts(apiOf(answer([])), 'e-omar')).toMatchObject({ onFloor: false })
    const onFloor = await getEmployeeFacts(apiOf({ ...answer([]), employee: { ...answer([]).employee, floor: { signIns: 1, badge: 'ACTIVE', notice: null } } }), 'e-omar')
    expect(onFloor).toMatchObject({ onFloor: true })
    expect(onFloor).not.toHaveProperty('floor')
    const page = source('./StructurePage.tsx')
    expect(page).toContain('const row = inTree ?? (left && personFacts ? leftRowOf(personFacts) : null)')
    expect(page).toContain('edit: rights.editPerson && !left,')
    expect(page).toContain('move: peopleRight && !left,')
  })

  it('the words: on loan, left and the Where answer in en and it', () => {
    for (const locale of ['en', 'it'] as const) {
      const words = CATALOGUE[locale]['factory-structure'] ?? {}
      for (const key of ['person.onLoanTag', 'person.leftTag', 'person.leftAnswer']) expect(words[key], `${locale} ${key}`).toBeTruthy()
    }
    expect(CATALOGUE.en['factory-structure']?.['person.onLoanTag']).toBe('on loan')
    expect(CATALOGUE.en['factory-structure']?.['person.leftTag']).toBe('left')
  })
})

// ---- owr-s3-15 (look re-shoot 3: D6–D9, D11 on R-78b, R-78u, W2-9b; the raw key; "A new unit"; prototype org.js:205-250, v2.css:1102-1122) ----
describe('owr-s3-15: Edit the profile / A new unit as the design', () => {
  const windows = source('./view/StructureWindows.tsx')
  const css = source('./structure.css')
  const said = (locale: (typeof LOCALES)[number], key: string) => CATALOGUE[locale]['factory-structure']?.[key]

  it('D6 — org.js:226 `icon:\'check\'`: Make it / Save wear the check, as the person\'s window', () => {
    expect(windows).toContain("act={{ words: t(isNew ? 'unit.make' : 'unit.save'), onAct: actions.onSave, held: said(t, model.held), busy: model.busy, icon: <Check size={14} aria-hidden /> }}")
  })

  it('D7 — org.js:209 factsLeft: a team\'s Edit the profile puts "Your own facts" in the LEFT column; a new unit and a unit that is no team keep it right', () => {
    expect(windows).toContain('const factsLeft = !isNew && draft.takesOrders')
    expect(windows).toContain('{factsLeft ? ownFacts : null}\n        </section>\n        <section className="fw-fs-col" aria-label={t(\'unit.howItWorks\')}>')
    expect(windows).toContain('{factsLeft ? null : ownFacts}\n        </section>\n      </div>')
    // ONE "Your own facts" part, drawn once
    expect(windows.match(/<h3 className="fw-fs-h3">\{t\('unit\.ownFacts'\)\}<\/h3>/g)).toHaveLength(1)
  })

  it('D8 — v2.css:802: the pills are pressed in the primary\'s soft ground, line and words (never the solid fill), ONE rule with the kind choice', () => {
    // owr-s3-16: this pin MOVED — 8 pills in the unit window + the Merge window's 2 ("Who leads it"), which joined the same rule
    expect(windows.match(/className="fw-fs-pill" aria-pressed=/g)).toHaveLength(10)
    const unit = windows.slice(windows.indexOf('export function UnitWindow('), windows.indexOf('// ── Move ──'))
    expect(unit.match(/className="fw-fs-pill" aria-pressed=/g)).toHaveLength(8)
    // no window of the structure draws the solid pressed button any more
    expect(windows).not.toContain(' active={')
    expect(css).toMatch(/\.fw-fs-pill\.nds-btn\[aria-pressed='true'\],\s*\.fw-fs-kinds \.fw-fs-kind\.nds-btn\[aria-pressed='true'\] \{\s*background: var\(--nds-primary-soft\);\s*border-color: var\(--nds-primary\);\s*color: var\(--nds-primary\);/)
    // the office's pressed FILTER chip (shell/base.css, owr-b-17) is another part: this sheet never re-points its three variables
    expect(css).not.toContain('--nds-fchip-on-')
  })

  it('D8 — base.css:136, q-office.css:61, org.js:221: a pill is 30 high (40 on a phone), a person\'s face in it 20 px', () => {
    expect(css).toMatch(/\.fw-fs-pill\.nds-btn \{\s*height: 30px;/)
    expect(css).toMatch(/\.fw-fs-pill\.nds-btn > \.fw-ppic\.is-sm \{\s*width: 20px;\s*height: 20px;\s*font-size: calc\(20px \* 0\.38\);/)
    expect(css).toMatch(/@media \(max-width: 719px\) \{\s*\.fw-fs-pill\.nds-btn \{\s*height: 40px;/)
    expect(windows.match(/<PeoplePicture source=\{\{ name: row\.name, who: 'person' \}\} size="sm" nameBeside \/>/g)).toHaveLength(2)
  })

  it('D8 — org.js:221-222: the leader\'s last pill says "Nobody yet", the stand-in\'s "Nobody" (en + it)', () => {
    expect(windows).toContain("onClick={() => actions.onStandIn(null)}>\n                  {t('unit.nobodyStandIn')}")
    expect(windows).toContain("onClick={() => actions.onLeader(null)}>\n                  {t('unit.nobody')}")
    expect(said('en', 'unit.nobody')).toBe('Nobody yet')
    expect(said('en', 'unit.nobodyStandIn')).toBe('Nobody')
    expect(said('it', 'unit.nobodyStandIn')).toBe('Nessuno')
  })

  it('D8 — org.js:224: the limit\'s label and line in the design\'s words, its field 40 high (44 on a phone, with every field of these windows)', () => {
    expect(said('en', 'unit.max')).toBe('Baskets at one time, at most (empty = no limit)')
    expect(said('en', 'unit.maxHint')).toBe('Over the limit is a red mark, never a stop.')
    for (const key of ['unit.max', 'unit.maxHint']) expect(said('it', key), key).toBeTruthy()
    expect(windows).toContain('<Input size="sm" fieldClassName="fw-fs-inp" inputMode="numeric" value={draft.maxBaskets}')
    expect(css).toMatch(/@media \(max-width: 719px\) \{\s*\.nds-field\.fw-fs-inp \{\s*height: 44px;\s*\}\s*\.nds-select\.sm > select\.fw-fs-sel \{\s*height: 44px;\s*\}\s*\.nds-datefield\.fw-fs-date > \.nds-listbox-btn \{\s*min-height: 44px;/)
  })

  it('D9 — org.js:214-215 / :249-250 `.oe-top`: BOTH fields stand beside the 72 px picture (the unit\'s kind, the person\'s role)', () => {
    expect(windows.match(/<div className="fw-fs-who-f">/g)).toHaveLength(2)
    const unit = windows.slice(windows.indexOf('export function UnitWindow('), windows.indexOf('// ── Move ──'))
    const who = unit.slice(unit.indexOf('<div className="fw-fs-who">'), unit.indexOf('<datalist id="fw-fs-kinds">'))
    expect(who).toContain("<Field label={t('unit.name')}>")
    expect(who).toContain("<Field label={t('unit.kind')}>")
    const person = windows.slice(windows.indexOf('export function PersonWindow('), windows.indexOf('export interface AddPersonWindowModel'))
    const face = person.slice(person.indexOf('<div className="fw-fs-who">'), person.indexOf("{model.phone ? ("))
    expect(face).toContain("<span className=\"fw-fs-label\">{t('person.role')}</span>")
    expect(face).toContain("<Field label={t('person.role')} hint={t('person.roleHint')}>")
    expect(css).toMatch(/\.fw-fs-who \{\s*display: flex;\s*align-items: flex-start;\s*gap: var\(--nds-space-14\);/)
    expect(css).toMatch(/\.fw-fs-who-f \{\s*display: grid;\s*flex: 1 1 auto;\s*gap: var\(--nds-space-8\);/)
  })

  it('D11 — v2.css:1122 `.oeh`: the column headings are 11.5 px / 800, .05em, capitals, the second text colour', () => {
    expect(css).toMatch(/\.fw-fs-h3 \{\s*margin: 0;\s*font-size: var\(--nds-font-size-xs-plus\);\s*font-weight: var\(--nds-font-weight-extrabold\);\s*text-transform: uppercase;\s*letter-spacing: 0\.05em;\s*color: var\(--nds-text-2\);/)
  })
})

describe('owr-s3-15: "A new unit" never opens under a team (org.js:184 oeInit, :54 unitsEvery — the units stand before the teams)', () => {
  it('under the unit asked for; a team asked for, or none: the first unit at the top that is no team', () => {
    expect(newUnitParentOf(tree, 'u-floor')).toBe('u-floor')
    expect(newUnitParentOf(tree, 't-noor')).toBe('u-top')
    expect(newUnitParentOf(tree, null)).toBe('u-top')
    expect(newUnitParentOf(tree, 'u-gone')).toBe('u-top')
  })

  it('a factory with no unit above its teams: the top ("Under the top"), never "Under <team>"', () => {
    const teams = UNITS.filter((unit) => unit.takesOrders).map((unit) => ({ ...unit, parentId: null }))
    const flat = treeOf(teams, PEOPLE)
    expect(flat.roots.length).toBeGreaterThan(1)
    expect(newUnitParentOf(flat, flat.roots[0]!.unit.id)).toBeNull()
    expect(newUnitParentOf(flat, null)).toBeNull()
    expect(newUnitParentOf(null, null)).toBeNull()
    expect(CATALOGUE.en['factory-structure']?.['glance.top']).toBe('the top')
  })

  it('the page asks the rule for both doors (New unit…, the Teams page\'s New team…)', () => {
    const page = source('./use-unit-window.ts') // owr-s3-fin3: the unit window's hook, shared by both pages
    expect(page).toContain('newUnitDraftOf({ siteId, parentId: newUnitParentOf(tree, parentId), takesOrders,')
    expect(page).not.toContain("parent && !parent.takesOrders ? parent.id : (tree?.roots[0]?.unit.id ?? null)")
  })
})

describe('owr-s3-15: the section ⓘ is named in words ("About …"), never the raw key', () => {
  it('lib/record-sections InfoTip speaks the `orders` words: the page loads them (en + it)', () => {
    expect(source('../../../lib/record-sections/Kit.tsx')).toContain("triggerLabel={t('productionTab.info', { section })}")
    expect(source('./StructurePage.tsx')).toMatch(/<WithMessages namespaces=\{\[STRUCTURE_NS, BOARD_NS, [^\]]*'orders'\]\}>/)
    for (const locale of LOCALES) expect(CATALOGUE[locale]['orders']?.['productionTab.info'], locale).toContain('{section}')
  })
})

// ---- owr-s3-16 (look re-shoot 3: D10, the calendar icon; the "seen, left" list of owr-s3-15 — the small headings, the Merge window's
// pills, the phone's small buttons). Written, not run by the builder (the lead runs the checks). ----
describe('owr-s3-16 (D10; org.js:27 PIC_BG, :218): the colour dots are the design\'s ten in the design\'s order', () => {
  const picker = source('./view/PicturePicker.tsx')
  const css = source('./structure.css')

  it('the picker draws the offered tones: the ten, and a colour the unit still holds from before as one more dot (the current pick)', () => {
    expect(picker).toContain('{offeredTonesOf(picture.colour).map((tone) => (')
    expect(picker).not.toContain('PICTURE_TONES.map(')
    expect(offeredTonesOf('blue')).toEqual(['emerald', 'orange', 'pink', 'purple', 'blue', 'red', 'cyan', 'yellow', 'slate', 'indigo'])
    expect(offeredTonesOf('violet')).toEqual(['emerald', 'orange', 'pink', 'purple', 'blue', 'red', 'cyan', 'yellow', 'slate', 'indigo', 'violet'])
    expect(css).toContain('.fw-fs-swatch.t-indigo { background: var(--nds-grid-tone-indigo-solid); }')
  })

  it('a stored violet stays the unit\'s colour through Edit the profile until another dot is pressed; indigo can be picked and is sent', () => {
    const kept = pictureDraftOf({ kind: 'LETTERS', icon: null, colour: 'violet', letters: 'TL' }, 'Team Lia') // owr-s3-17: the unit's name
    expect(kept.colour).toBe('violet')
    expect(pickColour(kept, 'violet')).toEqual(kept)
    expect(pickColour(kept, 'indigo').colour).toBe('indigo')
    expect(pickColour(kept, 'gold')).toBe(kept)
    expect(unitBodyOf({ ...unitDraftOf(LIA_RECORD), picture: pickColour(kept, 'indigo') })).toMatchObject({ pictureColour: 'indigo' })
    expect(unitBodyOf({ ...unitDraftOf(LIA_RECORD), picture: kept })).toMatchObject({ pictureColour: 'violet' })
  })

  it('a new unit\'s first colour walks the same list (org.js:185): the 1st is the design\'s teal (emerald), the 10th indigo, the 11th the 1st again', () => {
    const first = (count: number) => newUnitDraftOf({ siteId: 's', parentId: null, takesOrders: true, count }).picture.colour
    expect([0, 1, 8, 9, 10].map(first)).toEqual(['emerald', 'orange', 'slate', 'indigo', 'emerald'])
  })

  it('every dot has its name for a screen reader, en + it (indigo is new)', () => {
    for (const locale of LOCALES) for (const tone of offeredTonesOf('violet')) expect(CATALOGUE[locale]['factory-structure']?.[`tone.${tone}`], `${locale} ${tone}`).toBeTruthy()
    expect(CATALOGUE.en['factory-structure']?.['tone.indigo']).toBe('Indigo')
    expect(CATALOGUE.it['factory-structure']?.['tone.indigo']).toBe('Indaco')
  })
})

describe('owr-s3-16 (org.js:164-165 `ic(\'calendar\')`, index.html:60 `i-calendar`): the plain calendar', () => {
  it('Lend… and the "on loan" flag wear lucide\'s Calendar, never the one with days', () => {
    const view = source('./view/PersonProfileView.tsx')
    expect(view).toContain("<Calendar size={14} aria-hidden />\n          {t('person.lend')}")
    expect(view).toContain("<Calendar size={12} aria-hidden /> {t('person.onLoanTag')}")
    expect(view).not.toContain('CalendarDays')
  })
})

describe('owr-s3-16 (v2.css:35 `.b`): the windows\' small headings are 13 px semibold; a field\'s label keeps its own class', () => {
  const windows = source('./view/StructureWindows.tsx')
  const css = source('./structure.css')

  it('the unit window (org.js:216, :221-225), the person\'s (org.js:252) and the Merge window (org.js:239, :241)', () => {
    for (const key of ['unit.picture', 'unit.leaderLabel', 'unit.standIn', 'unit.worksFor', 'glance.newOrders', 'facts.speaks', 'merge.leader']) expect(windows, key).toContain(`<span className="fw-fs-b">{t('${key}')}</span>`)
    expect(windows).toContain("<legend className=\"fw-fs-b\">{t('merge.keep')}</legend>")
    expect(windows.match(/className="fw-fs-b"/g)).toHaveLength(8)
    expect(css).toMatch(/\.fw-fs-b \{\s*font-size: var\(--nds-font-size-base\);\s*font-weight: var\(--nds-font-weight-semibold\);\s*color: var\(--nds-text\);/)
  })

  it('the field labels that shared the class are as they were: 12 px medium', () => {
    for (const key of ['person.name', 'person.role', 'add.unit']) expect(windows, key).toContain(`<span className="fw-fs-label">{t('${key}')}</span>`)
    expect(windows).toContain('<span className="fw-fs-label" aria-hidden>\n                    {t(\'unit.standInUntil\')}')
    // owr-s3-19 (pin moved; look re-shoot 6, R6-3): the field label is the design's 12.5 px / 600 (v2.css:1075)
    // owr-s3-20 (pin moved; look re-shoot 7, R7-1): and in the design's second text colour (the same line of v2.css)
    expect(css).toMatch(/\.fw-fs-label \{\s*font-size: var\(--nds-font-size-sm-plus\);\s*font-weight: var\(--nds-font-weight-semibold\);\s*color: var\(--nds-text-2\);\s*\}/)
  })
})

// Written, not run by the builder (the lead runs the checks).
describe('owr-s3-20 (look re-shoot 7, R7-1; v2.css:1075 `.fld{…font-size:12.5px;font-weight:600;color:var(--nds-text-2)}`): a field\'s label in the unit and person windows is the second text colour', () => {
  const windows = source('./view/StructureWindows.tsx')
  const css = source('./structure.css')
  const rule = /\.fw-fs-label \{([^}]*)\}/.exec(css)?.[1] ?? ''

  it('ONE rule for the label: 12.5 px, semibold, the second text colour — the three declarations of the Teams windows\' label', () => {
    expect(css.match(/\.fw-fs-label \{/g)).toHaveLength(1)
    expect(rule.split(';').map((line) => line.trim()).filter(Boolean)).toEqual(['font-size: var(--nds-font-size-sm-plus)', 'font-weight: var(--nds-font-weight-semibold)', 'color: var(--nds-text-2)'])
    const teams = /\.fw-tm-field > span:first-child \{([^}]*)\}/.exec(source('../../production/teams/teams.css'))?.[1] ?? ''
    expect(teams.split(';').map((line) => line.trim()).filter(Boolean)).toEqual(rule.split(';').map((line) => line.trim()).filter(Boolean))
    // no other rule of the sheet gives the label another colour
    expect(css.replace(/\/\*[\s\S]*?\*\//g, '').match(/\.fw-fs-label\b/g)).toHaveLength(1)
  })

  it('the person window\'s three labels the look named (The name · The role · With us since) carry the class; what stands under a label is not inside it', () => {
    const person = windows.slice(windows.indexOf('export function PersonWindow('), windows.indexOf('export interface AddPersonWindowModel'))
    expect(person).toContain("<span className=\"fw-fs-label\">{t('person.name')}</span>\n                <b>{model.name}</b>")
    expect(person).toContain("<span className=\"fw-fs-label\">{t('person.role')}</span>")
    expect(person).toContain("<span className=\"fw-fs-label\" aria-hidden>\n              {t('person.sinceOptional')}\n            </span>")
    // a label holds words only: never a field, a choice or a day
    expect(windows).not.toMatch(/<span className="fw-fs-label"[^>]*>\s*<(?:Input|Select|DateField|Button)/)
  })
})

describe('owr-s3-16 (org.js:241): the Merge window\'s "Who leads it" wears the pill of the unit window', () => {
  const windows = source('./view/StructureWindows.tsx')

  it('the SAME class and so the same pressed rule (never a second face), with the person\'s 20 px face; "Nobody yet" last', () => {
    const merge = windows.slice(windows.indexOf("<span className=\"fw-fs-b\">{t('merge.leader')}</span>"), windows.indexOf("<Banner tone=\"info\" title={t(team ? 'merge.movesTeam' : 'merge.movesUnit'"))
    expect(merge).toContain('<Button key={leader.employeeId} size="sm" className="fw-fs-pill" aria-pressed={draft.leaderId === leader.employeeId} onClick={() => actions.onLeader(leader.employeeId)}>')
    expect(merge).toContain("<PeoplePicture source={{ name: leader.name, who: 'person' }} size=\"sm\" nameBeside />")
    expect(merge).toContain('<Button size="sm" className="fw-fs-pill" aria-pressed={draft.leaderId === null} onClick={() => actions.onLeader(null)}>\n          {t(\'unit.nobody\')}')
    // ONE pressed rule in the sheet for the pills (owr-s3-15 D8): the selector list is as it was, nothing new for the Merge window
    const css = source('./structure.css')
    expect(css.match(/\.fw-fs-pill\.nds-btn\[aria-pressed='true'\]/g)).toHaveLength(1)
  })
})

describe('owr-s3-16 (q-office.css:61 `.oemodal .mbody .btn.sm{min-height:40px}`): on a phone the windows\' other small buttons are 40 high', () => {
  // owr-s3-fin3 (finish audit row 8): "A new role…" left Edit the profile (org.js:249 has none) for the profile's Role section (org.js:175)
  it('"Add your own fact" (the unit\'s and the person\'s window) carry `fw-fs-sbtn`; no "Your own picture…" (the Owner\'s pick K)', () => {
    const windows = source('./view/StructureWindows.tsx')
    expect(windows.match(/<Button size="sm" asChild className="fw-fs-sbtn">/g)).toHaveLength(2)
    expect(windows).not.toContain('<Button size="sm" asChild>')
    expect(source('./structure.css')).toMatch(/@media \(max-width: 719px\) \{\s*\.nds-btn\.sm\.fw-fs-sbtn \{\s*height: 40px;/)
    expect(source('./view/PicturePicker.tsx')).not.toMatch(/type="file"|<img/)
  })
})

// ---- owr-s3-17 (look re-shoot 5, R5-1; prototype js/org.js:39, :76 uPic, :184 oeInit, :218 the pressed dot) ----
// Written, not run by the builder (the lead runs the checks).
describe('owr-s3-17 (R5-1): Edit the profile opens on the picture\'s OWN colour — a Save with no pick changes nothing on screen', () => {
  const model = source('./model.ts')
  const noColour: ApiPicture = { kind: 'LETTERS', icon: null, colour: null, letters: 'LT' }
  /** What every page draws for a unit (the band, the cards, the teams window): the picture part's one rule. */
  const drawn = (name: string, picture: ApiPicture | null) => pictureOf(sourceOfPicture(name, picture, 'team')).tone
  const record = { ...LIA_RECORD, name: 'Line 1 team', picture: noColour }

  it('a unit (a team too: one draft) with NO stored colour: the draft holds the colour every page draws — its name\'s own, not a fixed slate', () => {
    expect(drawn('Line 1 team', noColour)).toBe('orange') // as the look copy draws Line 1 team
    expect(drawn('Line 1 team', noColour)).toBe(toneOfName('Line 1 team'))
    expect(unitDraftOf(record).picture).toEqual({ kind: 'LETTERS', icon: null, colour: 'orange' })
    // a unit that is no team: the same draft, the same rule
    expect(unitDraftOf({ ...record, takesOrders: false, name: 'Quality' }).picture.colour).toBe(drawn('Quality', noColour))
    // every name: the draft = what the pages draw; and it is the NAME's colour (these names do not all fall on one tone)
    const names = ['Line 1 team', 'Team Lia', 'Team Noor', 'Floor A', 'Quality', 'Seed Factory A']
    for (const name of names) expect(pictureDraftOf(noColour, name).colour, name).toBe(drawn(name, noColour))
    for (const name of names) expect(pictureDraftOf(null, name).colour, name).toBe(drawn(name, null))
    expect(new Set(names.map((name) => pictureDraftOf(noColour, name).colour)).size).toBeGreaterThan(2)
    expect(pictureDraftOf(noColour, 'Team Lia').colour).not.toBe('slate')
  })

  it('a stored colour stays; a stored colour no list knows draws as the name\'s on every page, so the draft holds that too', () => {
    expect(unitDraftOf(LIA_RECORD).picture.colour).toBe('violet')
    expect(pictureDraftOf({ ...noColour, colour: 'cyan' }, 'Line 1 team').colour).toBe('cyan')
    expect(pictureDraftOf({ ...noColour, colour: 'gold' }, 'Line 1 team').colour).toBe(drawn('Line 1 team', { ...noColour, colour: 'gold' }))
    expect(pictureDraftOf({ ...noColour, colour: 'gold' }, 'Line 1 team').colour).toBe('orange')
  })

  it('the pressed dot and the 72 px picture are the draft\'s colour (the picker and the window draw what the draft holds)', () => {
    expect(source('./view/PicturePicker.tsx')).toContain("aria-pressed={picture.colour === tone}")
    expect(source('./view/StructureWindows.tsx')).toContain("who: 'team', kind: draft.picture.kind, icon: draft.picture.icon, colour: draft.picture.colour }} size=\"lg\" nameBeside />")
  })

  it('Save with NO pick sends that same colour (the design\'s Save stores the picture it shows, org.js:294): the unit is drawn as before on every page', () => {
    const body = unitBodyOf(unitDraftOf(record))
    expect(body.pictureColour).toBe('orange')
    expect(drawn(record.name, { ...noColour, colour: body.pictureColour })).toBe(drawn(record.name, noColour))
    // a rename in the same Save: the unit keeps the colour the window showed (the colour hangs on the unit, as the design's)
    const renamed = unitBodyOf({ ...unitDraftOf(record), name: 'Line 9 team' })
    expect(renamed).toMatchObject({ name: 'Line 9 team', pictureColour: 'orange' })
    // a pick is still a pick
    expect(unitBodyOf({ ...unitDraftOf(record), picture: pickColour(unitDraftOf(record).picture, 'indigo') }).pictureColour).toBe('indigo')
  })

  it('ONE rule, read where the picture is drawn: the draft asks `pictureOf`; no fixed tone is handed in', () => {
    expect(model).toContain("colour: pictureOf({ name, who: 'team', colour: picture?.colour ?? null }).tone }")
    expect(model).toContain('    picture: pictureDraftOf(record.picture, record.name),')
    expect(model).not.toMatch(/pictureDraftOf\([^)]*'slate'\)/)
    expect(model).not.toContain('fallbackTone')
    expect(model.match(/pictureDraftOf\(/g)).toHaveLength(2) // the function and its one caller: unit and team share the draft
  })

  it('a PERSON has no picture to pick: the draft and the body hold no colour, and the window draws the face by the name, as every page', () => {
    const draft = personDraftOf({ id: 'e-omar', version: 2, jobRole: 'Worker', phone: null, locale: 'en', startDate: '2026-01-10' })
    expect(Object.keys(draft).sort()).toEqual(['employeeId', 'locale', 'phone', 'role', 'since', 'version'])
    expect(Object.keys(personBodyOf(draft, true)).sort()).toEqual(['jobRole', 'locale', 'phone', 'startDate', 'version'])
    expect(source('./view/StructureWindows.tsx')).toContain("<PeoplePicture source={{ name: model.name, who: 'person' }} size=\"lg\" nameBeside />")
  })
})

describe('owr-s3-fin1 (finish audit row 6, HIGH; org.js:176-177): "Can work in" names the person\'s departments in their tones', () => {
  const omarRow = PEOPLE.find((each) => each.employeeId === 'e-omar')!
  const FACTS = (onFloor: boolean): EmployeeFacts => ({ id: 'e-omar', name: 'Omar Ortis', site: { id: 'site-a1' }, jobRole: 'Worker', locale: 'en', startDate: '2024-03-01', phone: null, status: 'ACTIVE', version: 1, onLoan: false, onFloor })
  const page = (canWorkIn: readonly Department[] | null, facts: EmployeeFacts | null, locale: 'en' | 'it' = 'en') =>
    render(
      createElement(PersonProfileView, {
        model: { path: '/w/demo/people/structure', tab: 'overview', state: 'ready', problem: null, row: omarRow, line: [node('t-noor').unit], boss: null, facts, factsProblem: null, phone: false, history: { rows: null, problem: null }, edit: false, move: false, notice: null, canWorkIn },
      }),
      locale,
    )
  const section = (html: string) => {
    const at = html.indexOf('id="can-work-in"')
    const start = html.lastIndexOf('<section', at)
    return html.slice(start, html.indexOf('</section>', at) + 10)
  }

  it('a department chip each, in its tone with its number and short name (stageChip short); no count on the section (P draws none)', () => {
    const html = section(page([CUTTING, STITCHING], FACTS(true)))
    expect(html.match(/class="fw-dept-chip fw-dept-tone-[a-z]+"/g)).toEqual(['class="fw-dept-chip fw-dept-tone-orange"', 'class="fw-dept-chip fw-dept-tone-cyan"'])
    expect(textOf(html)).toContain('Cutting')
    expect(textOf(html)).toContain('Stitching')
    expect(html).toContain('class="fw-fs-depts"')
    expect(html).not.toContain('fw-sec-n')
    expect(textOf(html)).not.toMatch(/No department|does not work on the floor/)
  })

  it('none: a person of the floor reads "No department is chosen yet." (not quiet); anyone else "This person does not work on the floor." (quiet)', () => {
    const floor = section(page([], FACTS(true)))
    expect(textOf(floor)).toContain('No department is chosen yet.')
    expect(floor).not.toContain('is-quiet')
    const office = section(page([], FACTS(false)))
    expect(textOf(office)).toContain('This person does not work on the floor.')
    expect(office).toContain('is-quiet')
    expect(textOf(section(page([], FACTS(false), 'it')))).toContain('Questa persona non lavora in reparto.')
    expect(textOf(section(page([], FACTS(true), 'it')))).toContain('Ancora nessun reparto scelto.')
    expect(textOf(section(page([], null)))).not.toMatch(/No department|does not work on the floor/) // the person not read yet: no answer
  })

  it('the read keeps the departments only — no level, no skill, no assessment', async () => {
    const body = { employee: { id: 'e-omar' }, departments: [{ id: 'd-cut', number: 2, name: 'Cutting', shortName: 'Cutting', nameI18n: { it: 'Taglio' }, tone: 'orange', icon: 'scissors' }], levels: [{ skill: { name: 'Cut leather panels' }, level: 'EXPERT', assessedBy: 'Someone' }], authorisations: [] }
    const api = { get: async (_path: string, options: { schema: { parse: (value: unknown) => unknown } }) => options.schema.parse(body) } as unknown as ApiClient
    const read = await getEmployeeCanWorkIn(api, 'e-omar')
    expect(read).toEqual([{ id: 'd-cut', number: 2, name: 'Cutting', shortName: 'Cutting', nameI18n: { it: 'Taglio' }, tone: 'orange', icon: 'scissors' }])
    expect(JSON.stringify(read)).not.toMatch(/EXPERT|assessed|Cut leather/)
    // owr-s3-fin3 (Way B): the departments are the person's own fact now (their own read), not the skills'
    expect(source('./StructurePage.tsx')).toContain("canWorkIn: skillsRight ? (departments ? departments.departments.map((row) => departmentOfAnswer(row, locale)) : null) : undefined,")
  })
})
