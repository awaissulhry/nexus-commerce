import { createElement } from 'react'
import { defineDesignScreen } from '../../../../lib/design/design-screen'
import { WithMessages } from '../../../../record-panels/i18n'
import { inShell } from '../../../parties/_shared/fixtures'
import { rulesOf } from '../new-brand/fixtures'
import { NS as NEW_BRAND_NS, type RulesMissing } from '../new-brand/model'
import type { Login, LoginBrand, Logins } from './api'
import { draftFor, draftProblems, filterCounts, NS, shownBrands, type Filter, type LoginWindow } from './model'
import { ActWindowView, type ActWindowModel } from './view/ActWindowView'
import { LoginsCardView, LoginsListView, type LoginsCardModel, type LoginsListModel } from './view/LoginsView'

/** The design cases of the logins: made-up brands and people, example.com addresses, one fixed day. */

export const NOW = '2026-12-22T09:30:00.000Z'
export const TODAY = '2026-12-22'
const MAY = { invite: true, manage: true, preview: true }

export const login = (over: Partial<Login> & Pick<Login, 'id' | 'displayName'>): Login => ({
  email: `${over.displayName.split(' ')[0]!.toLowerCase()}@people.example.com`,
  phone: null,
  locale: 'it',
  kind: 'CUSTOMER',
  status: 'ACTIVE',
  state: 'SIGNS_IN',
  roleKey: 'customer-buyer',
  seesPrices: true,
  admin: false,
  capabilities: ['comment'],
  since: '2026-11-12T09:00:00.000Z',
  invitedAt: '2026-11-10T09:00:00.000Z',
  last: { at: '2026-12-22T08:12:00.000Z', device: 'iPhone', place: 'Milan' },
  link: null,
  askedAt: null,
  paused: null,
  accessUntil: null,
  heldBy: null,
  way: 'PASSWORD',
  version: 3,
  ...over,
})
export const brand = (id: string, name: string, people: Login[], over: Partial<LoginBrand> = {}): LoginBrand => ({
  party: { id, code: name.toUpperCase().replace(/\s+/g, '-'), name, country: 'IT' },
  kinds: ['CUSTOMER'],
  customer: true,
  closed: false,
  portalOn: people.length > 0,
  settingsVersion: people.length > 0 ? 1 : 0,
  may: MAY,
  rulesMissingAt: null,
  contact: null,
  nobodyGetsOrders: false,
  people,
  ...over,
})

export const PAOLO = login({ id: 'u1', displayName: 'Paolo Prova', status: 'INVITED', state: 'LINK_WAITS', roleKey: 'customer-admin', admin: true, since: null, last: null, link: { kind: 'INVITATION', sentAt: '2026-12-22T07:00:00.000Z', by: 'Sam Sales', expiresAt: '2026-12-29T07:00:00.000Z' }, way: 'INVITATION' })
export const ANNA = login({ id: 'u2', displayName: 'Anna Alberti', admin: true, roleKey: 'customer-admin' })
export const DARIO = login({ id: 'u3', displayName: 'Dario Disegno', status: 'SUSPENDED', state: 'PAUSED', roleKey: 'customer-designer', seesPrices: false, paused: { since: '2026-12-19T09:00:00.000Z', by: 'Otto Owner' }, way: null })
export const VERA = login({ id: 'u4', displayName: 'Vera de Vries', state: 'ASKS', askedAt: '2026-12-22T07:50:00.000Z', phone: '+31 6 555 0100' })
export const VITO = login({ id: 'u5', displayName: 'Vito Viewer', state: 'ENDS_SOON', roleKey: 'customer-viewer', seesPrices: false, accessUntil: '2026-12-27T09:00:00.000Z' })
export const FIONA = login({ id: 'u7', displayName: 'Fiona Finanza', state: 'NEVER_IN', roleKey: 'customer-finance', since: null, invitedAt: null, last: null })
export const TINA = login({ id: 'u6', displayName: 'Tina Tannery', kind: 'SUPPLIER', roleKey: 'supplier-orders', seesPrices: false, way: 'SIGN_IN' })

export const MOTO = brand('p1', 'Seed Moto', [PAOLO, ANNA, DARIO])
export const APEX = brand('p3', 'Apex Moto Club', [], { contact: { name: 'Lars Apex', email: 'lars@apex.example.com', phone: null, language: 'en' }, party: { id: 'p3', code: 'APEX', name: 'Apex Moto Club', country: 'DE' } })
export const BRANDS: LoginBrand[] = [APEX, MOTO, brand('p2', 'Volta Riders', [VERA, VITO, FIONA]), brand('p4', 'Seed Tannery', [TINA], { customer: false, kinds: ['SUPPLIER'] })]

export const list = (over: { readonly brands?: LoginBrand[]; readonly filter?: Filter; readonly query?: string; readonly answer?: Logins | null; readonly problem?: string | null; readonly mailReady?: boolean; readonly rules?: readonly RulesMissing[] } = {}): LoginsListModel => {
  const all = over.brands ?? BRANDS
  const filter = over.filter ?? 'ALL'
  return { answer: over.answer === undefined ? { mailReady: over.mailReady ?? false, codeUntil: null, rulesMissing: [], brands: all } : over.answer, problem: over.problem ?? null, now: NOW, filter, filters: filterCounts(all), query: over.query ?? '', brands: shownBrands(all, filter, over.query ?? ''), shown: 40, hrefOf: (entry) => `/w/DEMO/sales/customers/${entry.party.id}?tab=people`, newBrand: true, rules: over.rules ?? [] }
}
export const card = (over: Partial<LoginsCardModel> = {}): LoginsCardModel => ({ brand: MOTO, rules: null, problem: null, now: NOW, ...over })
export const act = (window: LoginWindow, over: Partial<ActWindowModel> = {}): ActWindowModel => {
  const draft = over.draft ?? draftFor(window, TODAY)
  return { window, draft, problems: {}, refused: null, asksCode: false, code: '', codeProblem: null, busy: false, today: TODAY, mailReady: false, rules: null, ...over }
}

type Case = { readonly list: LoginsListModel } | { readonly card: LoginsCardModel } | { readonly act: ActWindowModel }

function LoginsDesign({ model }: { model: Case }) {
  const view = 'list' in model ? createElement(LoginsListView, { model: model.list }) : 'card' in model ? createElement(LoginsCardView, { model: model.card }) : createElement(ActWindowView, { model: model.act })
  return inShell('/sales/customers', createElement(WithMessages, { namespaces: [NS, NEW_BRAND_NS, 'portal-access'] }, view))
}

const invite: LoginWindow = { kind: 'invite', brand: APEX, person: null }
/** The same brand behind a closed door: nobody comes in, whatever their own login says; a pause stays a pause. */
const shut: LoginBrand = { ...MOTO, portalOn: false, people: MOTO.people.map((person) => (person.state === 'PAUSED' ? person : { ...person, state: 'DOOR_CLOSED' as const, way: person.way === 'INVITATION' ? ('INVITATION' as const) : null })) }

export const designScreen = defineDesignScreen<Case>({
  screen: 'SCR-032-logins',
  title: 'Customers › Logins',
  view: LoginsDesign,
  cases: [
    { id: 'list', label: 'Every brand, mail not connected', model: { list: list() }, note: 'A brand where nobody can sign in stands here too, with the person to invite.' },
    { id: 'list-mail', label: 'Every brand, mail connected', model: { list: list({ mailReady: true }) } },
    { id: 'list-asks', label: 'Only who asks for a link', model: { list: list({ filter: 'ASKS' }) } },
    { id: 'list-search', label: 'A search with nobody', model: { list: list({ query: 'nobody like this' }) } },
    { id: 'list-empty', label: 'No customer yet', model: { list: list({ brands: [] }) } },
    { id: 'list-reading', label: 'Reading', model: { list: list({ answer: null }) } },
    { id: 'list-failed', label: 'Could not be read', model: { list: list({ answer: null, problem: 'The server did not answer. Try again in a moment.' }) } },
    { id: 'list-rules', label: 'A new company: the portal rules are missing, the Owner writes them', model: { list: list({ brands: [], rules: [rulesOf(true)] }) }, note: 'Said before anybody types a name. The button opens the window with a sample text.' },
    { id: 'list-rules-ask', label: 'The portal rules are missing: ask who may write them', model: { list: list({ brands: [APEX], rules: [rulesOf(false, { id: 'o1', name: 'Otto Owner' }, { at: 'Seed Factory A' })] }) } },
    { id: 'card', label: 'One customer: link waits, signs in, paused', model: { card: card() } },
    { id: 'card-nobody', label: 'One customer: nobody yet', model: { card: card({ brand: APEX }) } },
    { id: 'card-shut', label: 'One customer: the door is closed', model: { card: card({ brand: shut }) } },
    { id: 'card-blocked', label: 'One customer: blocked', model: { card: card({ brand: { ...shut, closed: true, people: shut.people.map((person) => ({ ...person, way: null })) } }) } },
    { id: 'card-asks-mail', label: 'One customer: asks for a link while mail works', model: { card: card({ brand: { ...BRANDS[2]!, people: [{ ...VERA, way: null }] } }) } },
    { id: 'card-read-only', label: 'One customer: a reader who only looks', model: { card: card({ brand: { ...MOTO, may: { invite: false, manage: false, preview: false } } }) } },
    { id: 'card-supplier', label: 'One supplier (its people see no prices)', model: { card: card({ brand: BRANDS[3]! }) } },
    { id: 'invite', label: 'Window: a login for the contact of a brand', model: { act: act(invite, { asksCode: true }) } },
    { id: 'card-rules', label: 'One customer: nobody yet, and the portal rules are missing', model: { card: card({ brand: APEX, rules: rulesOf(true) }) } },
    { id: 'invite-rules', label: 'Window: an invitation waits for the portal rules', model: { act: act(invite, { asksCode: true, rules: rulesOf(true) }) } },
    { id: 'invite-problems', label: 'Window: pressed with fields missing', model: { act: act({ kind: 'invite', brand: MOTO, person: null }, { problems: draftProblems('invite', draftFor({ kind: 'invite', brand: MOTO, person: null }, TODAY), TODAY) }) } },
    { id: 'new-link', label: 'Window: new link for the first visit', model: { act: act({ kind: 'newLink', brand: MOTO, person: PAOLO }, { asksCode: true, code: '4819' }) } },
    { id: 'new-password', label: 'Window: new link for somebody who was here', model: { act: act({ kind: 'newLink', brand: BRANDS[2]!, person: VERA }) } },
    { id: 'new-link-shut', label: 'Window: new link while the door is closed', model: { act: act({ kind: 'newLink', brand: shut, person: PAOLO }) } },
    { id: 'pause', label: 'Window: pause', model: { act: act({ kind: 'pause', brand: BRANDS[2]!, person: VITO }) } },
    { id: 'stop-link', label: 'Window: stop the link (only the code is asked)', model: { act: act({ kind: 'stopLink', brand: MOTO, person: PAOLO }, { asksCode: true, codeProblem: 'That code is wrong or was already used. Type the next one.' }) } },
    { id: 'longer', label: 'Window: a later last day', model: { act: act({ kind: 'longer', brand: BRANDS[2]!, person: VITO }) } },
    { id: 'change', label: 'Window: what they may do', model: { act: act({ kind: 'change', brand: MOTO, person: ANNA }) } },
    { id: 'take-away', label: 'Window: take away the login', model: { act: act({ kind: 'takeAway', brand: MOTO, person: ANNA }) } },
    { id: 'close-door', label: 'Window: close the door for all', model: { act: act({ kind: 'closeDoor', brand: MOTO, person: null }) } },
    { id: 'refused', label: 'Window: the server said no', model: { act: act(invite, { refused: 'This address belongs to a person of the office. A portal account needs another address.' }) } },
    { id: 'already', label: 'Window: this address was invited already', model: { act: act(invite, { already: { name: 'Lars Apex', role: 'customer-buyer', again: true } }) }, note: 'Their link still works: a new link with the same rights, or invite anew; both stop the old one.' },
  ],
})
