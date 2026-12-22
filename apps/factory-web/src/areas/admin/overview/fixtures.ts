import { createElement } from 'react'
import { USUAL_PLACES } from '@nexus/factory-domain/inventory/locations/usual'
import { START_FISCAL_KINDS, START_KINDS, usualPattern } from '@nexus/factory-domain/numbering/start'
import { USUAL_RUN_TIME } from '@nexus/factory-domain/planning/settings/settings'
import { USUAL_SCALES } from '@nexus/factory-domain/product/sizes/usual'
import { USUAL_CARTONS } from '@nexus/factory-domain/shipping/usual-cartons'
import { USUAL_CALLS } from '@nexus/factory-domain/production/calls/usual'
import { standardReasonsOf } from '@nexus/factory-domain/reasons/standard'
import { READY_DEPARTMENTS, readyNames, type ReadyDepartment } from '@nexus/factory-domain/production/departments/ready'
import { defineDesignScreen } from '../../../lib/design/design-screen'
import type { DepartmentAnswer } from '../../../lib/department/model'
import { OFFICE_PAGES } from '../../../shell/nav/office-nav'
import { COMPANIES, DEVICES, inShell, NOW, PREFIX, PRINTERS, SITES, WORKERS } from '../shared/fixtures'
import type { Attention } from '../security/api'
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
  sizes: { may: true, lists: 0, missing: USUAL_SCALES.map(({ code, name }) => ({ code, name })) },
  departments: { may: true, departments: [], missingCentres: [], missingStations: [] },
  baskets: { sites: [{ ...plant, on: false, may: true }] },
  places: { sites: [{ ...plant, places: 0, missing: USUAL_PLACES.map(({ kind, name }) => ({ kind, name: name.en })), may: true }] },
  morningRun: { usual: USUAL_RUN_TIME, sites: [{ ...plant, at: null, may: true }] },
  helpCalls: { sites: [{ ...plant, calls: 0, safety: 'NONE', missing: NAMED_CALLS, may: true }] },
  machines: { may: true, types: 0, missing: 14 },
  cartons: { companies: [{ companyId: COMPANIES[0]!.id, name: 'Officina Demo', boxes: 0, missing: USUAL_CARTONS.map((carton) => ({ name: carton.name.en, lengthCm: Number(carton.innerLengthCm), widthCm: Number(carton.innerWidthCm), heightCm: Number(carton.innerHeightCm), maxWeightKg: Number(carton.maxWeightKg) })), may: true }] },
  packages: { companies: [{ companyId: COMPANIES[0]!.id, name: 'Officina Demo', on: false, may: true }] },
  products: { may: true, count: 0 },
  prices: { may: true, ready: false, draft: false },
  customers: { may: true, count: 0 },
  teams: { sites: [{ ...plant, teams: 0, may: true }] },
  floorNames: { sites: [{ ...plant, state: 'NO_BASIS', inItaly: true, may: true }] },
  languages: { sites: [{ ...plant, locales: ['it', 'en'], waiting: [{ locale: 'ur', workers: 3, letter: false }], may: true }] },
}
/** The parts that are about sites, while there is none. */
export const NO_SITES = { baskets: { sites: [] }, places: { sites: [] }, morningRun: { usual: USUAL_RUN_TIME, sites: [] }, helpCalls: { sites: [] }, teams: { sites: [] }, floorNames: { sites: [] }, languages: { sites: [] } } satisfies Partial<SetupAnswer>
export const FULL_SETUP: SetupAnswer = {
  numbers: { companies: [{ ...EMPTY_SETUP.numbers!.companies[0]!, missing: [] }] },
  sizes: { may: true, lists: 2, missing: [] },
  departments: { may: true, departments: SIX, missingCentres: [], missingStations: [] },
  baskets: { sites: [{ ...plant, on: true, may: true }] },
  places: { sites: [{ ...plant, places: 4, missing: [], may: true }] },
  morningRun: { usual: USUAL_RUN_TIME, sites: [{ ...plant, at: USUAL_RUN_TIME, may: true }] },
  helpCalls: { sites: [{ ...plant, calls: USUAL_CALLS.length, safety: 'READY', missing: [], may: true }] },
  machines: { may: true, types: 8, missing: 0 },
  cartons: { companies: [{ companyId: COMPANIES[0]!.id, name: 'Officina Demo', boxes: 3, missing: [], may: true }] },
  packages: { companies: [{ companyId: COMPANIES[0]!.id, name: 'Officina Demo', on: true, may: true }] },
  products: { may: true, count: 4 },
  prices: { may: true, ready: true, draft: false },
  customers: { may: true, count: 3 },
  teams: { sites: [{ ...plant, teams: 2, may: true }] },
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
  privacy: privacy(false),
  accounts: ok([]),
  workers: ok([]),
}
const DONE: OverviewFacts = {
  companies: ok([COMPANIES[0]!]),
  setup: ok(FULL_SETUP),
  identities: ok([{ domain: 'officina-demo.example.com', ready: true, status: 'ACTIVE' }]),
  devices: ok(DEVICES),
  printers: ok(PRINTERS),
  privacy: privacy(true),
  accounts: sdi('LIVE'),
  workers: ok(WORKERS),
}

/** The page's model, as the container builds it from the reads. */
function model(facts: OverviewFacts, extra: Partial<OverviewViewModel> = {}): OverviewViewModel {
  const setup = facts.setup.state === 'ok' ? facts.setup.value : null
  const rows = setup?.departments?.departments ?? []
  const ticks = firstTicks(rows)
  const plan = setup ? fillPlanOf(setup, ticks) : null
  return {
    prefix: PREFIX,
    lists: readyLists(facts, plan?.departments.length ?? 0, PREFIX, OFFICE_PAGES),
    showAll: false,
    plan,
    departments: setup?.departments ? { rows: departmentTicks(rows, ticks, 'en'), may: setup.departments.may, busy: false } : null,
    ...extra,
  }
}
const setupWith = (over: Partial<SetupAnswer>): OverviewFacts => ({ ...FACTS, setup: ok({ ...EMPTY_SETUP, ...over }) })

const started = model({ ...DONE, privacy: privacy(false), accounts: sdi('FAKE'), devices: ok([{ status: 'PENDING' }]), printers: ok([]) })
const allReady = model(DONE)

// B-W2a-36: Needs attention, made-up facts (a connection, a domain, a tablet, the drill, two people without two-factor).
const ATTENTION: Attention = {
  asOf: NOW,
  items: [
    { kind: 'integrationFailing', subject: 'SDI Officina Demo', state: null, since: '2026-10-29T08:12:00.000Z', count: null, days: null, href: '/admin/connections/0190f0e2-6060-7000-8000-000000000001', severity: 'critical' },
    { kind: 'mailDomain', subject: 'officina-demo.example.com', state: 'PENDING', since: null, count: null, days: null, href: '/admin/connections#mail', severity: 'warning' },
    { kind: 'tabletUnseen', subject: 'Taglio 2', state: null, since: '2026-10-26T15:40:00.000Z', count: null, days: 3, href: '/admin/devices/0190f0e2-6161-7000-8000-000000000002', severity: 'warning' },
    { kind: 'drill', subject: null, state: 'due_soon', since: '2026-08-09', count: null, days: 8, href: '/admin/security#backups', severity: 'warning' },
    { kind: 'twoFactorMissing', subject: null, state: null, since: null, count: 2, days: null, href: '/admin/security#sign-in', severity: 'warning' },
  ],
  unread: [],
}

/** A case may show one of the page's two windows over it. */
type OverviewCase = OverviewViewModel & { readonly open?: 'fill' | DepartmentDialog }
const noop = () => undefined

function OverviewDesign({ model: { open, ...viewModel } }: { model: OverviewCase }) {
  const over =
    open === 'fill' && viewModel.plan
      ? createElement(FillWindow, { plan: viewModel.plan, busy: false, problem: null, onClose: noop, onFill: noop })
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
  title: 'All settings: get the factory ready',
  view: OverviewDesign,
  cases: [
    { id: 'normal', label: 'First day: the company and its site are there', model: model(FACTS), note: 'Each state is read from the API. The six departments are ticked and not made yet; "Fill in" shows its list first.' },
    { id: 'started', label: 'Filled in; the floor still waits', model: started, note: 'Nothing is left to fill in, so the band is gone. The e-invoice is connected as a test, one tablet waits for its code.' },
    { id: 'checking', label: 'Checking', model: model({ companies: checking, setup: checking, identities: checking, devices: checking, printers: checking, privacy: checking, accounts: checking, workers: checking }) },
    { id: 'first-day', label: 'No company yet', model: model({ ...FACTS, companies: ok([]), privacy: ok([]), setup: ok({ ...EMPTY_SETUP, numbers: { companies: [] }, cartons: { companies: [] }, packages: { companies: [] }, ...NO_SITES }) }) },
    { id: 'outside-italy', label: 'A company outside Italy', model: model({ ...FACTS, companies: ok([{ ...COMPANIES[0]!, country: 'DE' }]) }), note: 'No e-invoice and no tax rule of Italy.' },
    { id: 'two-companies', label: 'Two companies, the second one bare', model: model({ ...DONE, companies: ok(COMPANIES) }) },
    { id: 'wrong-kind', label: 'A department known as something else', model: wrongKind, note: 'The page says it and offers "What happens here?".' },
    { id: 'some-failed', label: 'Two checks failed', model: model({ ...FACTS, devices: { state: 'failed', problem: 'problem.unavailable' }, workers: { state: 'failed', problem: 'problem.internal' } }), note: 'A failed check says so with Try again; the other points keep their state.' },
    {
      id: 'no-rights',
      label: 'A person with one right only',
      model: model({
        ...FACTS,
        setup: ok({ numbers: { companies: [{ ...EMPTY_SETUP.numbers!.companies[0]!, may: false }] }, sizes: { ...EMPTY_SETUP.sizes!, may: false }, departments: { ...EMPTY_SETUP.departments!, may: false }, baskets: EMPTY_SETUP.baskets, places: null, morningRun: null, helpCalls: null, machines: null, cartons: null, packages: null, products: null, prices: null, customers: null, teams: null, floorNames: null, languages: null }),
        identities: { state: 'no-right', need: 'email.send' },
        privacy: { state: 'no-right', need: 'privacy.view' },
        accounts: { state: 'no-right', need: 'integrations.view' },
      }),
      note: 'A read the person may not make is "Not checked" with the right it needs, never a guess. "Fill in" makes only their part.',
    },
    { id: 'made', label: 'After "Fill in"', model: { ...started, notice: { kind: 'made', answer: { made: { numbers: START_KINDS.length, sizes: 2, departments: 6, workCentres: 6, stations: 6, baskets: 1, places: 4, morningRun: 1, helpCalls: USUAL_CALLS.length, machines: 14, cartons: 3 }, helpCalls: [{ siteId: plant.siteId, name: plant.name, added: NAMED_CALLS, safetyOn: false }], left: [] } } } },
    { id: 'packages-on', label: 'The customers can ask for a package: switched on here, and back with one press', model: { ...started, notice: { kind: 'packages', on: true, companyId: COMPANIES[0]!.id, name: 'Officina Demo' } } },
    { id: 'made-part', label: 'After "Fill in": a part was left', model: { ...started, notice: { kind: 'made', answer: { made: { numbers: 0, sizes: 2, departments: 0, workCentres: 0, stations: 0, baskets: 0, places: 0, morningRun: 0, helpCalls: 0, machines: 0, cartons: 0 }, helpCalls: [], left: ['numbers', 'departments'] } } } },
    { id: 'refused', label: 'A department that cannot be closed now', model: { ...wrongKind, notice: { kind: 'said', tone: 'danger', key: 'refusal.WORK_BASKETS', params: { names: 'B-0001' } } } },
    { id: 'window-fill', label: 'The list of "Fill in"', model: { ...model(FACTS), open: 'fill' } },
    { id: 'window-calls', label: 'The list of "Fill in": a site with four help calls, one with SAFETY switched off', model: { ...callsShort, open: 'fill' }, note: 'What a site has stays; the calls it lacks are named, SAFETY first. Only a SAFETY call that is off is switched on again, and the window says so.' },
    { id: 'window-another', label: 'Another department', model: { ...model(FACTS), open: { kind: 'new' } } },
    { id: 'window-work', label: 'What happens here?', model: { ...wrongKind, open: { kind: 'work', tick: wrongKind.departments!.rows.find((tick) => tick.wrong)! } } },
    { id: 'all-done', label: 'Every point done', model: allReady, note: 'The two lists fold to one line; "Show the points" brings them back.' },
    { id: 'all-done-open', label: 'Every point done, shown', model: { ...allReady, showAll: true } },
    { id: 'attention', label: 'Needs attention: what went wrong since', model: { ...allReady, attention: { state: 'ok', value: ATTENTION } }, note: 'W2a (B-W2a-36): each row opens the page that fixes it; Enter on a row too.' },
    { id: 'attention-empty', label: 'Needs attention: nothing', model: { ...allReady, attention: { state: 'ok', value: { ...ATTENTION, items: [] } } } },
    { id: 'attention-partial', label: 'Needs attention: some facts not yours to read', model: { ...allReady, attention: { state: 'ok', value: { ...ATTENTION, items: ATTENTION.items.slice(3), unread: ['integrationFailing', 'mailDomain', 'tabletUnseen'] } } } },
    { id: 'attention-loading', label: 'Needs attention: loading', model: { ...allReady, attention: { state: 'loading' } } },
    { id: 'attention-error', label: 'Needs attention: could not be read', model: { ...allReady, attention: { state: 'failed', problem: 'problem.unavailable' } }, note: 'The two lists keep working.' },
  ],
})
