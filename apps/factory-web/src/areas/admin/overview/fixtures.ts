import type { PhonesLine } from '../../production/calls/phones/model'
import { createElement } from 'react'
import { USUAL_PLACES } from '@nexus/factory-domain/inventory/locations/usual'
import { START_FISCAL_KINDS, START_KINDS, usualPattern } from '@nexus/factory-domain/numbering/start'
import { USUAL_RUN_TIME } from '@nexus/factory-domain/planning/settings/settings'
import { ROLE_TEMPLATES } from '@nexus/factory-domain/auth/roles/templates'
import { USUAL_SCALES } from '@nexus/factory-domain/product/sizes/usual'
import { USUAL_CARTONS } from '@nexus/factory-domain/shipping/usual-cartons'
import { USUAL_CALLS } from '@nexus/factory-domain/production/calls/usual'
import { standardReasonsOf } from '@nexus/factory-domain/reasons/standard'
import { READY_DEPARTMENTS, readyNames, type ReadyDepartment } from '@nexus/factory-domain/production/departments/ready'
import { defineDesignScreen } from '../../../lib/design/design-screen'
import type { DepartmentAnswer } from '../../../lib/department/model'
import { navAddresses, OFFICE_NAV, OFFICE_PAGES, officeNavFor } from '../../../shell/nav/office-nav'
import { GROUPS, settingsFor } from '../../../shell/palette/find-list'
import { brand, login, MOTO, VERA } from '../../sales/customers/logins/fixtures'
import type { SettingsFacts } from '../settings/api'
import { cardsFor, companiesCard, connectionsCard, floorCard, loginsCard, outsideFilesRow, papersCard, peopleCard, type CardContext, type CardFacts, type CardModel } from '../settings/cards'
import { COMPANIES, DEVICES, inShell, NOW, PREFIX, PRINTERS, SITES, WORKERS } from '../shared/fixtures'
import type { SetupAnswer } from './api'
import { departmentTicks, fillPlanOf, firstTicks, readyOffers } from './fill'
import { readyLists, type OverviewFacts, type OverviewViewModel, type Read } from './model'
import { AdminOverviewView } from './view/AdminOverviewView'
import { DepartmentWindow, type DepartmentDialog } from './view/DepartmentWindow'
import { FillWindow } from './view/FillWindow'

/** SCR-165, "Get the factory ready", with made-up facts: each case is one set of reads the two lists met. */

const ok = <T,>(value: T): Read<T> => ({ state: 'ok', value })
const checking: Read<never> = { state: 'checking' }

/** A department as the API answers it, made from the ready list. */
export const departmentRow = (entry: ReadyDepartment, over: Partial<DepartmentAnswer> = {}): DepartmentAnswer => ({
  id: `0190f0e2-7070-7000-8000-00000000000${entry.number}`,
  number: entry.number,
  name: entry.name,
  shortName: entry.shortName,
  nameI18n: { ...readyNames(entry) },
  tone: entry.tone,
  icon: entry.icon,
  seq: entry.number * 10,
  workCentreKind: entry.kind,
  floorReady: entry.floorReady,
  status: 'ACTIVE',
  version: 1,
  ...over,
})
export const SIX = READY_DEPARTMENTS.slice(0, 6).map((entry) => departmentRow(entry))

const missingSeries = START_KINDS.map((kind) => ({ kind, fiscal: START_FISCAL_KINDS.includes(kind), pattern: usualPattern(kind) }))
const plant = { siteId: SITES[0]!.id, companyId: SITES[0]!.companyId, name: SITES[0]!.name }

/** The usual help calls in their ready words, SAFETY first, as the API names those a site lacks. */
export const NAMED_CALLS = USUAL_CALLS.map(({ code }) => {
  const { labelIt, labelEn } = standardReasonsOf('HELP_CALL').find((reason) => reason.code === code)!
  return { code, labelIt, labelEn }
})

/** Nothing of the usual things is there; the person may fill in every part. */
export const EMPTY_SETUP: SetupAnswer = {
  numbers: { companies: [{ companyId: COMPANIES[0]!.id, code: COMPANIES[0]!.code, name: 'Officina Demo', may: true, needed: START_KINDS.length, missing: missingSeries }] },
  sizes: { may: true, lists: 0, missing: USUAL_SCALES.map(({ code, name }) => ({ code, name })), look: [] },
  departments: { may: true, departments: [], missingCentres: [], missingStations: [] },
  baskets: { sites: [{ ...plant, on: false, may: true }] },
  places: { sites: [{ ...plant, places: 0, missing: USUAL_PLACES.map(({ kind, name }) => ({ kind, name: name.en })), may: true }] },
  morningRun: { usual: USUAL_RUN_TIME, sites: [{ ...plant, at: null, may: true }] },
  helpCalls: { sites: [{ ...plant, calls: 0, safety: 'NONE', missing: NAMED_CALLS, may: true }] },
  addresses: { sites: [{ ...plant, written: false, usual: COMPANIES[0]!.address, may: true }] },
  shiftEnds: { sites: [{ ...plant, ends: [], usual: ['17:00'], may: true }] },
  emergency: { sites: [{ ...plant, number: '112', start: '112', confirmed: false, may: true }] },
  machines: { may: true, types: 0, missing: 14 },
  cartons: { companies: [{ companyId: COMPANIES[0]!.id, name: 'Officina Demo', boxes: 0, missing: USUAL_CARTONS.map((carton) => ({ name: carton.name.en, lengthCm: Number(carton.innerLengthCm), widthCm: Number(carton.innerWidthCm), heightCm: Number(carton.innerHeightCm), maxWeightKg: Number(carton.maxWeightKg) })), may: true }] },
  packages: { companies: [{ companyId: COMPANIES[0]!.id, name: 'Officina Demo', on: false, may: true }] },
  products: { may: true, count: 0, ready: false, stopped: null },
  firstBasket: { printed: false, alone: false, may: true, order: null },
  prices: { may: true, ready: false, draft: false },
  customers: { may: true, count: 0 },
  teams: { sites: [{ ...plant, teams: 0, people: 0, may: true }] },
  floorNames: { sites: [{ ...plant, state: 'NO_BASIS', inItaly: true, may: true }] },
  languages: { sites: [{ ...plant, locales: ['it', 'en'], waiting: [{ locale: 'ur', workers: 3, letter: false }], may: true }] },
}
/** The parts that are about sites, while there is none. */
export const NO_SITES = { addresses: { sites: [] }, baskets: { sites: [] }, places: { sites: [] }, morningRun: { usual: USUAL_RUN_TIME, sites: [] }, helpCalls: { sites: [] }, shiftEnds: { sites: [] }, emergency: { sites: [] }, teams: { sites: [] }, floorNames: { sites: [] }, languages: { sites: [] } } satisfies Partial<SetupAnswer>
/** Nobody has a phone of their own yet. */
export const NO_PHONES: PhonesLine = { count: 0, broken: 0, names: [], more: 0, withoutPhone: 0, ringNow: 0, phones: [] }
export const FULL_SETUP: SetupAnswer = {
  numbers: { companies: [{ ...EMPTY_SETUP.numbers!.companies[0]!, missing: [] }] },
  sizes: { may: true, lists: 2, missing: [], look: [] },
  departments: { may: true, departments: SIX, missingCentres: [], missingStations: [] },
  baskets: { sites: [{ ...plant, on: true, may: true }] },
  places: { sites: [{ ...plant, places: 4, missing: [], may: true }] },
  morningRun: { usual: USUAL_RUN_TIME, sites: [{ ...plant, at: USUAL_RUN_TIME, may: true }] },
  helpCalls: { sites: [{ ...plant, calls: USUAL_CALLS.length, safety: 'READY', missing: [], may: true }] },
  addresses: { sites: [{ ...plant, written: true, usual: null, may: true }] },
  shiftEnds: { sites: [{ ...plant, ends: ['17:00'], usual: ['17:00'], may: true }] },
  emergency: { sites: [{ ...plant, number: '112', start: '112', confirmed: true, may: true }] },
  machines: { may: true, types: 8, missing: 0 },
  cartons: { companies: [{ companyId: COMPANIES[0]!.id, name: 'Officina Demo', boxes: 3, missing: [], may: true }] },
  packages: { companies: [{ companyId: COMPANIES[0]!.id, name: 'Officina Demo', on: true, may: true }] },
  products: { may: true, count: 4, ready: true, stopped: null },
  firstBasket: { printed: true, alone: false, may: true, order: null },
  prices: { may: true, ready: true, draft: false },
  customers: { may: true, count: 3 },
  teams: { sites: [{ ...plant, teams: 2, people: 5, may: true }] },
  floorNames: { sites: [{ ...plant, state: 'NAMES', inItaly: true, may: true }] },
  languages: { sites: [{ ...plant, locales: ['it', 'en', 'ur'], waiting: [], may: true }] },
}

const duties = (done: boolean) => [
  { key: 'portalTerms', done },
  { key: 'workerNotice', done },
  { key: 'dpia', done },
]
const privacy = (done: boolean): OverviewFacts['privacy'] => ok([{ company: { id: COMPANIES[0]!.id, name: 'Officina Demo' }, duties: duties(done) }])
const sdi = (mode: string) => ok([{ provider: 'SDI', companyId: COMPANIES[0]!.id, mode, status: 'ACTIVE' }])

const FACTS: OverviewFacts = {
  companies: ok([COMPANIES[0]!]),
  setup: ok(EMPTY_SETUP),
  identities: ok([]),
  devices: ok([]),
  printers: ok([]),
  printing: ok(true),
  privacy: privacy(false),
  accounts: ok([]),
  workers: ok([]),
  phones: ok({ switchedOn: false, line: NO_PHONES }),
  later: ok({ ids: [], may: true }),
}
const DONE: OverviewFacts = {
  companies: ok([COMPANIES[0]!]),
  setup: ok(FULL_SETUP),
  identities: ok([{ domain: 'officina-demo.example.com', ready: true, status: 'ACTIVE' }]),
  devices: ok(DEVICES),
  printers: ok(PRINTERS),
  printing: ok(true),
  privacy: privacy(true),
  accounts: sdi('LIVE'),
  workers: ok(WORKERS),
  phones: ok({ switchedOn: true, line: { ...NO_PHONES, count: 4, ringNow: 3 } }),
  later: ok({ ids: [], may: true }),
}

// ---- the cards, with made-up facts -------------------------------------------------------------------------------------------------
const both = [COMPANIES[0]!, COMPANIES[1]!].map((company) => ({ companyId: company.id, name: company.tradeName ?? company.legalName }))
/** Nothing is set yet. */
export const BARE: SettingsFacts = {
  bank: [{ ...both[0]!, set: false, may: true }],
  mail: [{ ...both[0]!, state: 'NONE' }],
  office: { people: 1, thisWeek: 1, waiting: 0 },
  roles: { all: 16, own: 0 },
  papers: [{ ...both[0]!, logo: false, look: false, may: true }],
  floorLanguages: ['it'],
  prints: { lastAt: null, failed: 0 },
  outsideFiles: { allowed: false, since: null, scanner: 'SILENT', room: true, may: true, record: 'seed-factory' },
}
/** A factory that works: two companies, the second one half set up. */
export const RUNNING: SettingsFacts = {
  bank: [{ ...both[0]!, set: true, may: true }, { ...both[1]!, set: false, may: true }],
  mail: both.map((company) => ({ ...company, state: 'NONE' as const })),
  office: { people: 6, thisWeek: 6, waiting: 0 },
  roles: { all: 16, own: 0 },
  papers: both.map((company) => ({ ...company, logo: true, look: true, may: true })),
  floorLanguages: ['en', 'it', 'ur'],
  prints: { lastAt: NOW, failed: 0 },
  outsideFiles: { allowed: false, since: null, scanner: 'WORKS', room: true, may: true, record: 'seed-factory' },
}
const APEX = brand('p7', 'Seed Apex', [], { contact: { name: 'Lars Apex', email: 'lars@people.example.com', phone: null, language: 'en' } })
const RACING = brand('p8', 'Seed Racing', [login({ id: 'u8', displayName: 'Bianca Buyer' }), login({ id: 'u9', displayName: 'Fred Finance', roleKey: 'customer-finance' })])
export const LOGINS = { mailReady: false, codeUntil: null, rulesMissing: [], brands: [RACING, { ...MOTO, people: [MOTO.people[0]!] }, APEX] }

/** The owner holds every right. */
const every = (): boolean => true
export const contextOf = (can: (right: string) => boolean = every, locale = 'en'): CardContext => ({ can, prefix: PREFIX, opens: navAddresses(officeNavFor(can, OFFICE_NAV)), locale, now: new Date(NOW) })

/** The page's model, as the container builds it from the reads. */
function model(facts: OverviewFacts, extra: Partial<OverviewViewModel> = {}, more: SettingsFacts = BARE, can: (right: string) => boolean = every, logins: typeof LOGINS = { ...LOGINS, brands: [] }): OverviewViewModel {
  const setup = facts.setup.state === 'ok' ? facts.setup.value : null
  const rows = setup?.departments?.departments ?? []
  const ticks = firstTicks(rows)
  const plan = setup ? fillPlanOf(setup, ticks) : null
  const context = contextOf(can)
  const cardFacts = { ...facts, more: facts.setup.state === 'checking' ? checking : ok(more) } as unknown as CardFacts
  const withFiles = (card: CardModel): CardModel => ({ ...card, rows: [...card.rows, ...outsideFilesRow(cardFacts.more, context)] })
  const makers = { companies: () => companiesCard(cardFacts, context), logins: () => withFiles(loginsCard(ok(logins), 'there', context)), people: () => peopleCard(cardFacts, context), connections: () => connectionsCard(cardFacts, context), papers: () => papersCard(cardFacts, context), floor: () => floorCard(cardFacts, context) }
  const find = settingsFor(can, COMPANIES[0]!.id)
  return {
    prefix: PREFIX,
    now: NOW,
    lists: readyLists(facts, plan?.departments.length ?? 0, PREFIX, OFFICE_PAGES),
    points: can('companies.view'),
    plan,
    departments: setup?.departments ? { rows: departmentTicks(rows, ticks, 'en'), may: setup.departments.may, busy: false } : null,
    cards: cardsFor(can).map((id) => makers[id]()).filter((card) => card.rows.length > 0),
    rules: { count: 3, bySetting: { quotes: 1, floorRules: 2 } },
    others: GROUPS.map((id) => ({ id, entries: find.filter((entry) => entry.listed && entry.place === id) })).filter((group) => group.entries.length > 0),
    find,
    newBrand: can('parties.manage'),
    ...extra,
  }
}
const setupWith = (over: Partial<SetupAnswer>): OverviewFacts => ({ ...FACTS, setup: ok({ ...EMPTY_SETUP, ...over }) })

const started = model({ ...DONE, privacy: privacy(false), accounts: sdi('FAKE'), devices: ok([{ status: 'PENDING' }]), printers: ok([]) })
const allReady = model({ ...DONE, companies: ok(COMPANIES), setup: ok({ ...FULL_SETUP, numbers: { companies: [...FULL_SETUP.numbers!.companies, { ...FULL_SETUP.numbers!.companies[0]!, companyId: COMPANIES[1]!.id, name: 'Laboratorio Esempio' }] } }) }, {}, RUNNING, every, LOGINS)
/** What a person with one ready role may do. */
const ofRole = (key: string) => {
  const rights = new Set<string>(ROLE_TEMPLATES.find((role) => role.key === key)!.permissions)
  return (right: string) => rights.has(right)
}

const STYLE_ID = '0190f0e2-7070-7000-8000-000000000021'
/** A case may show one of the page's two windows over it. */
type OverviewCase = OverviewViewModel & { readonly open?: 'fill' | DepartmentDialog }
const noop = () => undefined

function OverviewDesign({ model: { open, ...viewModel } }: { model: OverviewCase }) {
  const over =
    open === 'fill' && viewModel.plan
      ? createElement(FillWindow, { plan: viewModel.plan, nothing: 'allThere', busy: false, problem: null, onClose: noop, onFill: noop })
      : open && open !== 'fill'
        ? createElement(DepartmentWindow, { dialog: open, offers: readyOffers([], 'en'), busy: false, problem: null, onClose: noop, onAdd: noop, onReady: noop, onWork: noop })
        : null
  return inShell('/admin', createElement(AdminOverviewView, { model: viewModel }, over))
}

const handMade = departmentRow(READY_DEPARTMENTS[4], { id: '0190f0e2-7070-7000-8000-000000000011', number: 11, name: 'Quality', shortName: 'Quality', nameI18n: null, workCentreKind: 'ASSEMBLY', floorReady: false })
const wrongKind = model(setupWith({ departments: { may: true, departments: [SIX[1]!, SIX[3]!, handMade], missingCentres: [{ siteId: plant.siteId, siteCode: 'DN1', kind: 'SEWING' }], missingStations: [] } }))
// Two sites that had help calls already: one lacks most of them, the other switched SAFETY off.
export const SHORT_OF_CALLS: SetupAnswer = {
  ...FULL_SETUP,
  helpCalls: {
    sites: [
      { ...plant, calls: 4, safety: 'NONE', missing: NAMED_CALLS.filter((call) => !['PAPER', 'TEAM_PEOPLE', 'TEAM_OTHER_TEAM', 'TEAM_LESS_WORK'].includes(call.code)), may: true },
      { siteId: SITES[1]!.id, companyId: SITES[1]!.companyId, name: SITES[1]!.name, calls: 17, safety: 'OFF', missing: [], may: true },
    ],
  },
}
const callsShort = model({ ...DONE, setup: ok(SHORT_OF_CALLS) })

export const designScreen = defineDesignScreen<OverviewCase>({
  screen: 'SCR-165',
  title: 'Settings',
  view: OverviewDesign,
  cases: [
    { id: 'normal', label: 'First day: the company and its site are there', model: model(FACTS), note: 'Each state is read from the API. The six departments are ticked and not made yet; "Fill in" shows its list first.' },
    { id: 'after', label: 'First day: what comes after the first basket, opened', model: { ...model(FACTS), showPoints: true } },
    { id: 'road-company', label: 'The company has no VAT number and no register yet: they stand before the first order, and nobody else works here', model: model({ ...DONE, companies: ok([{ ...COMPANIES[0]!, vatNumber: null, reaNumber: null }]), workers: ok([]), setup: ok({ ...FULL_SETUP, firstBasket: { printed: false, alone: false, may: true, order: null } }) }) },
    { id: 'road-alone', label: 'Nobody else works here, and "When you are alone" is switched on', model: model({ ...DONE, companies: ok([{ ...COMPANIES[0]!, vatNumber: null, reaNumber: null }]), workers: ok([]), setup: ok({ ...FULL_SETUP, firstBasket: { printed: false, alone: true, may: true, order: null } }) }) },
    { id: 'road-certificate', label: 'The first product protects its rider: its certificate is the next step', model: model({ ...DONE, setup: ok({ ...FULL_SETUP, products: { may: true, count: 1, ready: false, stopped: { id: STYLE_ID, name: 'Seed Jacket', waits: 'CERTIFICATE', may: true } }, firstBasket: { printed: false, alone: false, may: true, order: null } }) }) },
    { id: 'later', label: 'Two points on Later', model: { ...model({ ...FACTS, setup: ok({ ...EMPTY_SETUP, firstBasket: { printed: true, alone: false, may: true, order: null } }), later: ok({ ids: ['mail', 'printer'], may: true }) }), showPoints: true } },
    { id: 'started', label: 'Filled in; the floor still waits', model: started, note: 'Nothing is left to fill in, so the band is gone. The e-invoice is connected as a test, one tablet waits for its code.' },
    { id: 'checking', label: 'Checking', model: model({ companies: checking, setup: checking, identities: checking, devices: checking, printers: checking, printing: checking, privacy: checking, accounts: checking, workers: checking, phones: checking, later: checking }) },
    { id: 'first-day', label: 'No company yet', model: model({ ...FACTS, companies: ok([]), privacy: ok([]), setup: ok({ ...EMPTY_SETUP, numbers: { companies: [] }, cartons: { companies: [] }, packages: { companies: [] }, ...NO_SITES }) }) },
    { id: 'outside-italy', label: 'A company outside Italy', model: model({ ...FACTS, companies: ok([{ ...COMPANIES[0]!, country: 'DE' }]) }), note: 'No e-invoice and no tax rule of Italy.' },
    { id: 'two-companies', label: 'Two companies, the second one bare', model: model({ ...DONE, companies: ok(COMPANIES) }, {}, RUNNING) },
    { id: 'wrong-kind', label: 'A department known as something else', model: wrongKind, note: 'The page says it and offers "What happens here?".' },
    { id: 'some-failed', label: 'Two checks failed', model: model({ ...FACTS, devices: { state: 'failed', problem: 'problem.unavailable' }, workers: { state: 'failed', problem: 'problem.internal' } }), note: 'A failed check says so with Try again; the other points keep their state.' },
    {
      id: 'no-rights',
      label: 'A person with one right only',
      model: model({
        ...FACTS,
        setup: ok({ numbers: { companies: [{ ...EMPTY_SETUP.numbers!.companies[0]!, may: false }] }, addresses: null, shiftEnds: null, emergency: null, sizes: { ...EMPTY_SETUP.sizes!, may: false }, departments: { ...EMPTY_SETUP.departments!, may: false }, baskets: EMPTY_SETUP.baskets, places: null, morningRun: null, helpCalls: null, machines: null, cartons: null, packages: null, products: null, firstBasket: null, prices: null, customers: null, teams: null, floorNames: null, languages: null }),
        identities: { state: 'no-right', need: 'email.send' },
        privacy: { state: 'no-right', need: 'privacy.view' },
        accounts: { state: 'no-right', need: 'integrations.view' },
      }),
      note: 'A read the person may not make is "Not checked" with the right it needs, never a guess. "Fill in" makes only their part.',
    },
    { id: 'made', label: 'After "Fill in"', model: { ...started, notice: { kind: 'made', answer: { made: { addresses: 0, numbers: START_KINDS.length, sizes: 2, departments: 6, workCentres: 6, stations: 6, baskets: 1, places: 4, morningRun: 1, shiftEnds: 1, helpCalls: USUAL_CALLS.length, machines: 14, cartons: 3 }, helpCalls: [{ siteId: plant.siteId, name: plant.name, added: NAMED_CALLS, safetyOn: false }], left: [] } } } },
    { id: 'packages-on', label: 'The customers can ask for a package: switched on here, and back with one press', model: { ...started, notice: { kind: 'packages', on: true, companyId: COMPANIES[0]!.id, name: 'Officina Demo' } } },
    { id: 'made-part', label: 'After "Fill in": a part was left', model: { ...started, notice: { kind: 'made', answer: { made: { addresses: 0, numbers: 0, sizes: 2, departments: 0, workCentres: 0, stations: 0, baskets: 0, places: 0, morningRun: 0, shiftEnds: 0, helpCalls: 0, machines: 0, cartons: 0 }, helpCalls: [], left: ['numbers', 'departments'] } } } },
    { id: 'refused', label: 'A department that cannot be closed now', model: { ...wrongKind, notice: { kind: 'said', tone: 'danger', key: 'refusal.WORK_BASKETS', params: { names: 'B-0001' } } } },
    { id: 'window-fill', label: 'The list of "Fill in"', model: { ...model(FACTS), open: 'fill' } },
    { id: 'window-fill-none', label: 'The list of "Fill in", opened by its address when all of it is there', model: { ...started, open: 'fill' } },
    { id: 'window-calls', label: 'The list of "Fill in": a site with four help calls, one with SAFETY switched off', model: { ...callsShort, open: 'fill' }, note: 'What a site has stays; the calls it lacks are named, SAFETY first. Only a SAFETY call that is off is switched on again, and the window says so.' },
    { id: 'window-another', label: 'Another department', model: { ...model(FACTS), open: { kind: 'new' } } },
    { id: 'window-work', label: 'What happens here?', model: { ...wrongKind, open: { kind: 'work', tick: wrongKind.departments!.rows.find((tick) => tick.wrong)! } } },
    { id: 'all-done', label: 'Every day: the factory works', model: { ...allReady, lists: model(DONE).lists }, note: 'The points fold to one line. Each card says what is true; the button that repairs it stands in the row.' },
    { id: 'all-done-open', label: 'The points shown', model: { ...allReady, lists: model(DONE).lists, showPoints: true } },
    { id: 'find', label: 'Find a setting: "vat"', model: { ...allReady, lists: model(DONE).lists, findStart: 'vat' } },
    { id: 'find-nothing', label: 'Find a setting: nothing', model: { ...allReady, findStart: 'xyzzy' } },
    { id: 'attention', label: 'Something went wrong since', model: { ...allReady, attention: { count: 2, critical: false, first: 'Restore drill due in 8 days', href: `${PREFIX}/admin/security#attention` } }, note: 'One line; the list stands on Security.' },
    { id: 'asks', label: 'A customer asks for a new link', model: model(DONE, {}, RUNNING, every, { ...LOGINS, brands: [RACING, brand('p9', 'Seed Vries', [VERA])] }) },
    { id: 'files-allowed', label: 'The Owner allowed files from customers and suppliers', model: model(DONE, {}, { ...RUNNING, outsideFiles: { ...RUNNING.outsideFiles!, allowed: true, since: NOW } }) },
    { id: 'files-shut', label: 'The Owner allowed them, and the virus scanner does not work', model: model(DONE, {}, { ...RUNNING, outsideFiles: { ...RUNNING.outsideFiles!, allowed: true, since: NOW, scanner: 'SILENT' } }) },
    { id: 'supervisor', label: 'The floor supervisor', model: model({ ...DONE, setup: ok({ ...FULL_SETUP, departments: { ...FULL_SETUP.departments!, may: false } }) }, {}, { ...RUNNING, bank: null, mail: null, office: null, roles: null, papers: null }, ofRole('floor_supervisor')), note: 'Only the cards they may change something on.' },
    { id: 'buyer', label: 'The buyer', model: model({ ...DONE, companies: { state: 'no-right', need: 'companies.view' }, setup: ok({ numbers: null, sizes: null, departments: null, baskets: null, places: null, morningRun: null, helpCalls: null, machines: null, addresses: null, shiftEnds: null, emergency: null, cartons: null, packages: null, products: null, firstBasket: null, prices: null, customers: null, teams: null, floorNames: null, languages: null }) }, {}, { bank: null, mail: null, office: null, roles: null, papers: null, floorLanguages: null, prints: null, outsideFiles: null }, ofRole('buyer'), LOGINS) },
  ],
})
