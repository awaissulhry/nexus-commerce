import { createElement } from 'react'
import { START_KINDS } from '@nexus/factory-domain/numbering/start'
import { USUAL_PLACES } from '@nexus/factory-domain/inventory/locations/usual'
import { defineDesignScreen } from '../../../lib/design/design-screen'
import { WithMessages } from '../../../record-panels/i18n'
import { inShell } from '../shared/fixtures'
import type { CompanyStart, MadeCompany, NewCompanyFacts } from './api'
import { blankDraft, draftProblems, NS, startRows, type NewCompanyDraft } from './model'
import { CompanyReadyView, type CompanyReadyModel } from './view/CompanyReadyView'
import { NewCompanyView, type NewCompanyModel } from './view/NewCompanyView'
import { PutAwayView, type PutAwayModel } from './view/PutAwayView'

/** The design cases of "New company", its window after the press, and "Put it away": made-up names. */

const FIRST = '0190f0e2-3300-7000-8000-000000000001'
const NEXT = '0190f0e2-3300-7000-8000-000000000002'
export const FACTS: NewCompanyFacts = {
  companyCodes: ['SA'],
  siteCodes: ['SA1'],
  beside: { id: FIRST, name: 'Seed A', currency: 'EUR', timezone: 'Europe/Rome', looks: 1 },
  numbers: START_KINDS.length,
  departments: 6,
  places: USUAL_PLACES.length,
  may: { numbers: true, places: true, looks: true },
}
/** An Administrator keeps neither the numbers nor the places. */
export const ADMINISTRATOR: NewCompanyFacts = { ...FACTS, may: { numbers: false, places: false, looks: true } }
export const DRAFT: NewCompanyDraft = { ...blankDraft(), name: 'Seed B', country: 'PK', street: '12 Mill Road', postalCode: '51310', city: 'Sialkot' }

export const MADE: MadeCompany = {
  company: { id: NEXT, code: 'SB', name: 'Seed B', version: 1 },
  site: { id: '0190f0e2-3300-7000-8000-000000000003', code: 'SB1', name: 'Seed B, Sialkot', kind: 'PLANT' },
  made: { numbers: START_KINDS.length, places: USUAL_PLACES.length, helpCalls: 8, workCentres: 6, departments: 6, looks: 1 },
  looksOf: 'Seed A',
  left: [],
}
export const START: CompanyStart = {
  company: { id: NEXT, code: 'SB', name: 'Seed B', country: 'PK', status: 'ACTIVE', version: 1 },
  sites: [{ id: MADE.site.id, name: MADE.site.name, kind: 'PLANT', status: 'ACTIVE' }],
  takesOrders: true,
  lawNumbers: 'THERE',
  numbers: { missing: 0, may: true },
  papers: { missing: ['vatNumber'], may: true },
  invoices: { missing: [] },
  bank: { set: false, may: true },
  mail: 'NONE',
  letter: { set: false, may: true },
  portalTerms: { set: false, may: true },
  workers: 0,
  putAway: { may: true, last: false, standing: [] },
}
const everything = () => true

const form = (over: Partial<NewCompanyModel> = {}): NewCompanyModel => {
  const draft = over.draft ?? DRAFT
  const facts = over.facts === undefined ? FACTS : over.facts
  return { open: true, draft, facts, problems: draftProblems(draft, facts), tried: false, refused: null, busy: false, ...over }
}
/** Who may do what the Administrator may not. */
export const WHO = { numbers: [{ id: 'u1', name: 'Otto Demo' }], places: [{ id: 'u1', name: 'Otto Demo' }, { id: 'u2', name: 'Wanda Esempio' }], looks: [], bank: [], notices: [] }
const ready = (over: Partial<CompanyReadyModel> = {}): CompanyReadyModel => {
  const made = over.made ?? MADE
  const start = over.start === undefined ? START : over.start
  return { open: true, made, start, rows: start ? startRows(start, everything, made) : [], failed: false, undoing: false, problem: null, ...over }
}
const away = (over: Partial<PutAwayModel> = {}): PutAwayModel => ({ name: 'Seed B', start: START, failed: false, busy: false, problem: null, leaveTo: null, may: everything, ...over })

type Case = { readonly form: NewCompanyModel } | { readonly ready: CompanyReadyModel } | { readonly away: PutAwayModel }
function NewCompanyDesign({ model }: { model: Case }) {
  const window = 'form' in model ? createElement(NewCompanyView, { model: model.form }) : 'ready' in model ? createElement(CompanyReadyView, { model: model.ready }) : createElement(PutAwayView, { model: model.away })
  return inShell('/admin', createElement(WithMessages, { namespaces: [NS, 'parties', 'settings-page'] }, window))
}

export const designScreen = defineDesignScreen<Case>({
  screen: 'SCR-008-new-company',
  title: 'New company',
  view: NewCompanyDesign,
  cases: [
    { id: 'blank', label: 'Opened: nothing typed yet', model: { form: form({ draft: blankDraft() }) } },
    { id: 'filled', label: 'A second company in Pakistan', model: { form: form() }, note: 'The line says what the app makes; nobody is asked for a code or a time zone.' },
    { id: 'italy', label: 'In Italy: the VAT number at once', model: { form: form({ draft: { ...DRAFT, country: 'IT', city: 'Milano', postalCode: '20121', province: 'MI', taxNumber: '12345670009' } }) } },
    { id: 'change', label: 'Change… open', model: { form: form({ changing: true }) } },
    { id: 'administrator', label: 'The Administrator: the Owner makes the numbers', model: { form: form({ facts: ADMINISTRATOR }) } },
    { id: 'tried', label: 'Pressed with fields missing', model: { form: form({ draft: { ...blankDraft(), taxNumber: '123', invoice: '' }, tried: true }) } },
    { id: 'code-taken', label: 'The code was taken in the same moment', model: { form: form({ draft: { ...DRAFT, code: 'SB' }, refused: { field: 'code', key: 'wrong.codeTaken' } }) } },
    { id: 'ready', label: 'Made: what is still missing, each with its button', model: { ready: ready() } },
    { id: 'ready-reading', label: 'Made: the rest is being read', model: { ready: ready({ start: null }) } },
    { id: 'ready-administrator', label: 'Made by the Administrator: somebody else makes the numbers of its invoices', model: { ready: ready({ made: { ...MADE, made: { ...MADE.made, numbers: 0, places: 0 }, left: ['numbers', 'places'] }, start: { ...START, lawNumbers: 'MISSING', numbers: { missing: START_KINDS.length, may: false } } }) } },
    { id: 'ready-asked', label: 'Who can do it, named; one thing is on their Today', model: { ready: ready({ made: { ...MADE, made: { ...MADE.made, numbers: 0, places: 0 }, left: ['numbers', 'places'] }, start: { ...START, lawNumbers: 'MISSING', numbers: { missing: 18, may: false }, who: WHO }, mayAsk: true, asked: new Set(['numbers']) }) } },
    { id: 'ready-floor', label: 'The mail works in test, the signed paper and the reason for names are missing; two things they may not see', model: { ready: ready({ start: { ...START, mail: 'TEST', bank: null, dataPaper: { set: false, may: true }, basis: { sites: ['Seed B, Sialkot'], may: true }, unseen: ['bank', 'people'], workers: null } }) } },
    { id: 'ready-nothing', label: 'Made: nothing is missing', model: { ready: ready({ start: { ...START, papers: { missing: [], may: true }, bank: { set: true, may: true }, mail: 'WORKS', letter: { set: true, may: true }, portalTerms: { set: true, may: true }, workers: 2 } }) } },
    { id: 'away', label: 'Put it away', model: { away: away({ leaveTo: 'Seed A' }) } },
    { id: 'away-standing', label: 'Put it away: orders are open', model: { away: away({ start: { ...START, putAway: { may: true, last: false, standing: [{ what: 'orders', count: 7, names: ['SO-2026-0001', 'SO-2026-0002', 'SO-2026-0003', 'SO-2026-0004', 'SO-2026-0005'] }, { what: 'workers', count: 1, names: ['Seed Worker'] }, { what: 'invoices', count: 2, names: [] }] } } }) } },
    { id: 'away-last', label: 'Put it away: the only company stays', model: { away: away({ start: { ...START, putAway: { may: true, last: true, standing: [] } } }) } },
  ],
})
