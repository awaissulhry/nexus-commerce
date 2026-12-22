import { createElement } from 'react'
import { defineDesignScreen } from '../../../lib/design/design-screen'
import { STEP_UP_CLOSED } from '../../admin/shared/model'
import type { AddOptions, Everybody, Person } from './api'
import { newDraft, readNames, shownPeople } from './model'
import { EverybodyView } from './view/EverybodyView'
import type { Dialog, EverybodyModel } from './view/model'

/** People › Everybody with made-up people: every state a row can have, each window, an empty house and what is not there yet. */

const NO: Person['may'] = { badge: false, pin: false, giveFloor: false, giveOffice: false, team: false, departments: false, language: false, leaves: false, comeBack: false, pause: false, newPhone: false }
const OWNER: Person['may'] = { ...NO, badge: true, pin: true, team: true, departments: true, language: true, leaves: true, pause: true }
const SITE = { id: 'site-1', name: 'Seed plant A1' }
const CUTTING = { id: 'dept-2', name: 'Cutting', nameI18n: { it: 'Taglio' } }

const floor = (over: Partial<NonNullable<Person['floor']>> = {}): Person['floor'] => ({ workerId: 'w', signs: false, pinChosen: { at: '2026-12-22T06:02:00.000Z', tablet: 'Tablet Cutting 2' }, version: 1, active: true, badge: { hint: '7KQ2', issuedAt: '2026-02-03T08:00:00.000Z' }, pin: 'CHOSEN', lockedUntil: null, everIn: true, roles: [{ key: 'operator', name: 'Operator' }], self: false, ...over })
const office = (over: Partial<NonNullable<Person['office']>> = {}): Person['office'] => ({ userId: 'u', ownerOnly: false, version: 3, status: 'ACTIVE', email: 'sara.sales@example.com', roles: ['Sales'], codeApp: true, invitedUntil: null, self: false, ...over })

export const person = (key: string, name: string, over: Partial<Person> = {}): Person => ({
  key,
  employeeId: `e-${key}`,
  employeeVersion: 1,
  name,
  site: SITE,
  team: { id: 'team-1', name: 'Cutting' },
  isLead: false,
  leader: 'Tilde Leader',
  departments: [CUTTING],
  locale: 'it',
  since: '2025-02-03',
  leftOn: null,
  letter: 'ACKNOWLEDGED',
  leaving: null,
  addedAt: null, cameBack: null,
  state: 'WORKS',
  needs: [],
  act: null,
  waitsFor: null,
  lastIn: { shown: true, now: false, at: '2026-12-22T07:04:00.000Z' },
  floor: floor({ workerId: `w-${key}` }),
  otherSites: 0,
  office: null,
  may: OWNER,
  ...over,
})

export const PEOPLE: readonly Person[] = [
  person('carla', 'Carla Cutter', { lastIn: { shown: true, now: true, at: '2026-12-22T07:00:00.000Z' } }),
  person('stan', 'Stan Stitcher', { needs: ['PIN_LOCKED'], act: 'NEW_PIN', floor: floor({ workerId: 'w-stan', lockedUntil: '2026-12-22T09:20:00.000Z' }) }),
  person('petra', 'Petra Printer', { needs: ['BADGE'], act: 'NEW_BADGE', floor: floor({ workerId: 'w-petra', badge: null }) }),
  person('lena', 'Lena Leader', { isLead: true, leader: null, state: 'LEAVES', act: 'STAYS', leaving: { caseId: 'case-1', version: 1, lastWorkingDay: '2026-12-31', openSteps: 3 }, may: { ...OWNER, leaves: false } }),
  person('omar', 'Omar Operator', { state: 'NOT_YET_IN', needs: ['NOT_YET_IN', 'SKILL'], act: 'PRINT_AGAIN', departments: [], team: null, leader: null, lastIn: { shown: true, now: false, at: null }, floor: floor({ workerId: 'w-omar', pin: 'TO_CHOOSE', everIn: false }) }),
  person('sara', 'Sara Sales', { team: null, leader: null, departments: [], letter: null, state: 'INVITED', needs: ['INVITED'], act: 'SEND_AGAIN', lastIn: { shown: true, now: false, at: null }, floor: null, office: office({ status: 'INVITED', codeApp: false }), may: { ...NO, giveFloor: true, team: true, departments: true, language: true, leaves: true } }),
  person('fred', 'Fred F.', { employeeId: null, employeeVersion: null, since: null, team: null, leader: null, departments: [], letter: 'MISSING', needs: ['RECORD'], act: 'MAKE_RECORD', may: { ...NO, badge: true, pin: true, pause: true, language: true } }),
  person('hanna', 'Hanna Halfway', { floor: null, letter: null, state: 'NO_SIGN_IN', needs: ['SIGN_IN'], act: null, waitsFor: 'GIVE_SIGN_IN', lastIn: { shown: false, now: false, at: null }, may: { ...NO, leaves: true } }),
  person('willa', 'Willa Worker', { state: 'LEFT', leftOn: '2026-06-30', act: 'CAME_BACK', letter: null, team: null, leader: null, lastIn: { shown: true, now: false, at: null }, floor: floor({ workerId: 'w-willa', active: false, badge: null }), may: { ...NO, comeBack: true } }),
  person('eva', 'Eva Office', { employeeId: null, employeeVersion: null, site: null, team: null, leader: null, departments: [], since: null, letter: null, state: 'CLOSED', act: 'OPEN_AGAIN', floor: null, office: office({ userId: 'u-eva', status: 'DEACTIVATED', roles: [] }), may: NO }),
]

export const everybody = (people: readonly Person[] = PEOPLE, over: Partial<Everybody> = {}): Everybody => {
  const all: Everybody = { people: [...people], counts: { all: 0, needs: 0, office: 0, floor: 0, left: 0 }, complete: true, today: '2026-12-22', mayAdd: { records: true, floor: true, office: true }, ...over }
  const count = (show: Parameters<typeof shownPeople>[1]) => shownPeople(all, show, '').length
  return { ...all, counts: { all: count('all'), needs: count('needs'), office: count('office'), floor: count('floor'), left: count('left') } }
}

export const OPTIONS: AddOptions = {
  sites: [{ id: 'site-1', name: 'Seed plant A1', languages: ['ur', 'en'], records: true, floor: true, teams: [{ id: 'team-1', name: 'Cutting' }, { id: 'team-2', name: 'Stitching' }] }],
  departments: [{ ...CUTTING, companyId: null }, { id: 'dept-4', name: 'Stitching', nameI18n: { it: 'Cucitura' }, companyId: null }],
  floorRoles: [{ id: 'role-1', key: 'operator', name: 'Operator' }, { id: 'role-2', key: 'team_leader', name: 'Team leader' }],
}

export const model = (over: Partial<EverybodyModel> = {}): EverybodyModel => {
  const all = over.all === undefined ? everybody() : over.all
  const show = over.show ?? 'all'
  const query = over.query ?? ''
  return {
    prefix: '/w/SEED',
    all,
    problem: null,
    people: all ? shownPeople(all, show, query) : [],
    show,
    query,
    openKey: null,
    dialog: null,
    busy: false,
    dialogProblem: null,
    options: OPTIONS,
    officeRoles: [{ id: 'role-9', key: 'sales', name: 'Sales' }],
    papers: null,
    stepUp: STEP_UP_CLOSED,
    timeZone: 'Europe/Rome',
    byCustomer: true,
    register: true,
    ...over,
  }
}

const of = (key: string): Person => PEOPLE.find((one) => one.key === key)!
const names = 'Willa Worker\nWes Worker\nWade Worker'
const add = (over: Partial<ReturnType<typeof newDraft>> = {}): Dialog => {
  const draft = { ...newDraft(OPTIONS, null, true), names, departmentId: 'dept-2', ...over }
  return { kind: 'add', draft, read: readNames(draft.names, PEOPLE, true) }
}
const FACTS = { steps: [], consequences: { floorSignIns: 1, officeAccount: false, openTasks: 1, openMaintenanceJobs: 0, shiftsAfter: 2, openBaskets: 2 }, refusal: null }

/** The view as the design index draws it: nothing happens on a press. */
const Still = ({ model: shown }: { readonly model: EverybodyModel }) => createElement(EverybodyView, { model: shown, onAction: () => undefined })

/** Each window once, by its kind. */
/** One of two people added in one press an hour ago. */
const ADDED = person('otto', 'Otto Other', { addedAt: '2026-12-22T13:02:00.000Z', floor: { ...floor()!, everIn: false, pin: 'TO_CHOOSE', pinChosen: null } })
export const DIALOGS: readonly Dialog[] = [
  add(),
  add({ place: 'office', officeName: 'Otto Office', email: 'otto@example.com' }),
  add({ names: 'Ali\nCarla Cutter\nCarla Cutter' }),
  { kind: 'badge', person: of('carla') },
  { kind: 'pin', person: of('stan') },
  { kind: 'pin', person: of('petra') },
  { kind: 'badges', chosen: ['w-petra', 'w-omar', 'w-carla'] },
  { kind: 'leaves', person: of('carla'), lastDay: '2026-12-31', facts: FACTS },
  { kind: 'leaves', person: of('carla'), lastDay: '2026-12-01', facts: { ...FACTS, refusal: { code: 'BEFORE_START', message: '' } } },
  { kind: 'comeBack', person: of('willa'), firstDay: '2026-12-22', teamId: 'team-1' },
  { kind: 'team', person: of('lena'), teamId: 'team-2' },
  { kind: 'departments', person: of('omar'), chosen: ['dept-2'] },
  { kind: 'language', person: of('carla'), locale: 'ur' },
  { kind: 'giveFloor', person: of('sara'), floorRoleId: 'role-1' },
  { kind: 'giveOffice', person: of('carla'), email: '', roleId: '' },
  { kind: 'record', person: of('fred'), firstName: 'Fred', lastName: '', firstDay: '2026-12-22', match: null },
  { kind: 'record', person: of('fred'), firstName: '', lastName: '', firstDay: '', match: of('hanna') },
  { kind: 'newPhone', person: of('sara') },
  { kind: 'openLogin', person: of('eva') },
  { kind: 'link', name: 'Sara Sales', link: 'https://factory.example/accept-invitation#token=made-up' },
  { kind: 'takeBack', at: '2026-12-22T13:02:00.000Z', people: [ADDED, { ...ADDED, key: 'ida', name: 'Ida Inside', floor: { ...ADDED.floor!, everIn: true } }] },
  { kind: 'officePin', pins: [{ name: 'Petra Printer', pin: '482913' }] },
  { kind: 'officePin', pins: [{ name: 'Tessa Technician', pin: '482913' }, { name: 'Ina Inspector', pin: '730561' }] },
  { kind: 'phoneCode', name: 'Sara Sales', code: '482913' },
]

export const designScreen = defineDesignScreen<EverybodyModel>({
  screen: 'SCR-084-everybody',
  title: 'People: everybody',
  view: Still,
  cases: [
    { id: 'all', label: 'Everybody', model: model() },
    { id: 'side', label: 'One person open', model: model({ openKey: 'carla' }) },
    { id: 'left', label: 'Who left', model: model({ show: 'left', openKey: 'willa' }) },
    { id: 'papers', label: 'The badges on paper', model: model({ papers: { locale: 'ur', signs: ['w1'], badges: ['Wes Worker', 'Wade Worker'].map((name, index) => ({ workerId: `w${index}`, name, place: 'Seed plant A1', hint: '7KQ2', code: 'DEMOBADGE00000000000000000', printed: 'DEMO-BADG-E000-0000-0000-0000-00' })) } }) },
    { id: 'empty', label: 'Nobody yet', model: model({ all: everybody([]) }) },
    { id: 'reading', label: 'Reading', model: model({ all: null }) },
    { id: 'failed', label: 'Could not be read', model: model({ all: null, problem: 'problem.read' }) },
    ...DIALOGS.map((dialog, index) => ({ id: `window-${index + 1}`, label: `Window: ${dialog.kind}`, model: model({ dialog }) })),
  ],
})
