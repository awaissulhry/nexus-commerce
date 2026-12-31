import type { PhonesLine } from '../../production/calls/phones/model'
import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { START_FISCAL_KINDS, START_KINDS } from '@nexus/factory-domain/numbering/start'
import { READY_DEPARTMENTS } from '@nexus/factory-domain/production/departments/ready'
import { LOCALES } from '../../../lib/i18n/locales'
import { CATALOGUE, createTranslator, messagesFor, placeholdersOf } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { OFFICE_PAGES } from '../../../shell/nav/office-nav'
import { COMPANIES, PREFIX, SITES } from '../shared/fixtures'
import { numberHeld } from '../shared/emergency/emergency'
import type { SetupAnswer } from './api'
import { badEnds, badStarts, departmentTicks, emptyBody, endsOf, fillBodyOf, fillPlanOf, firstDraft, firstTicks, madeCallsWords, nothingToFill, partsOf, PLAN_PARTS, readyOffers, startKey, startValueOf, whichHour, whyNothing } from './fill'
import { NO_PHONES, departmentRow, designScreen, EMPTY_SETUP, FULL_SETUP, NAMED_CALLS, NO_SITES, SHORT_OF_CALLS, SIX } from './fixtures'
import { ReadyCard } from './view/ReadyCard'
import { doneCount, ONE_MORE, opensByItself, PAPER_FIELDS, POINT_IDS, readyLists, ROAD_IDS, roadOpen, roadStep, type OverviewFacts, type Point, type PointId, type Read } from './model'

/** "Get the factory ready": every point from a read, the plan of "Fill in", the department ticks, and every word in it and en. */

const ok = <T,>(value: T): Read<T> => ({ state: 'ok', value })
const company = COMPANIES[0]!
const EMPTY: OverviewFacts = {
  companies: ok([company]),
  setup: ok(EMPTY_SETUP),
  identities: ok([]),
  devices: ok([]),
  printers: ok([]),
  printing: ok(true),
  privacy: ok([{ company: { id: company.id, name: 'Officina Demo' }, duties: [{ key: 'portalTerms', done: false }, { key: 'workerNotice', done: false }, { key: 'dpia', done: false }] }]),
  accounts: ok([]),
  workers: ok([]),
  phones: ok({ switchedOn: true, line: NO_PHONES }),
  later: ok({ ids: [], may: true }),
}
/** Past the road: the points of the two lists all stand there. */
const PRINTED = { printed: true, alone: false, may: true, order: null }
const lists = (over: Partial<OverviewFacts> = {}, picked = 6) => readyLists({ ...EMPTY, ...over }, picked, PREFIX, OFFICE_PAGES)
const point = (id: PointId, over: Partial<OverviewFacts> = {}, picked = 6): Point => {
  const both = lists(over, picked)
  return [...both.road, ...both.order, ...both.floor, ...both.later].find((each) => each.id === id)!
}
const setup = (over: Partial<SetupAnswer>): Partial<OverviewFacts> => ({ setup: ok({ ...EMPTY_SETUP, ...over }) })

describe('the two lists', () => {
  it('a company in Italy has the tax data and the e-invoice; one outside Italy has neither; opening stock is on no list', () => {
    expect(lists(setup({ firstBasket: PRINTED })).order.map((each) => each.id)).toEqual(['company', 'site', 'tax', 'numbers', 'sizes', 'departments', 'product', 'price', 'portalRules', 'customer', 'packages', 'mail'])
    expect(lists().later.map((each) => each.id)).toEqual(['einvoice'])
    expect(lists().floor.map((each) => each.id)).toEqual(['baskets', 'places', 'morningRun', 'helpCalls', 'phones', 'shiftEnds', 'emergency', 'cartons', 'letter', 'workData', 'floorNames', 'device', 'printer', 'people', 'languages', 'team'])
    const abroad = lists({ ...setup({ firstBasket: PRINTED }), companies: ok([{ ...company, country: 'DE' }]) })
    expect(abroad.order.map((each) => each.id)).toEqual(['company', 'site', 'numbers', 'sizes', 'departments', 'product', 'price', 'portalRules', 'customer', 'packages', 'mail'])
    expect(doneCount(abroad)).toEqual({ done: 2, total: 26 })
    expect([...POINT_IDS]).not.toContain('stock')
  })

  it('what nobody of the office can do stands apart and is not counted: the tax office and the keys of the server; so an Owner alone can reach the last point', () => {
    const line = { ...NO_PHONES, count: 1 }
    const without = lists({ phones: ok({ switchedOn: false, line }) })
    expect(without.later.map((each) => [each.id, each.state, each.action])).toEqual([['einvoice', 'waiting', undefined], ['phones', 'waiting', undefined]])
    expect(without.floor.map((each) => each.id)).not.toContain('phones')
    const live = { accounts: ok([{ provider: 'SDI', companyId: company.id, mode: 'LIVE', status: 'ACTIVE' }]), phones: ok({ switchedOn: true, line }) }
    expect(lists(live).later).toEqual([])
    // Connected, they are points as every other one, and done.
    expect(doneCount(lists(live))).toEqual({ done: doneCount(without).done + 2, total: doneCount(without).total + 2 })
    const html = (locale: 'en' | 'it') => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['factory-setup', 'admin']) }, createElement(ReadyCard, { lists: without, plan: null })))
    expect(html('en')).toContain('Done at going live')
    expect(html('it')).toContain('Si fa all’avvio')
  })

  it('a factory without a company: the company first, what needs it says so, nothing is called done', () => {
    const none = lists({ companies: ok([]), privacy: ok([]), setup: ok({ ...EMPTY_SETUP, numbers: { companies: [] }, cartons: { companies: [] }, packages: { companies: [] }, firstBasket: PRINTED, ...NO_SITES }) })
    const state = Object.fromEntries([...none.order, ...none.floor].map((each) => [each.id, each.state]))
    expect(state).toEqual({ company: 'open', site: 'blocked', numbers: 'blocked', sizes: 'open', departments: 'open', product: 'open', price: 'blocked', portalRules: 'blocked', customer: 'open', mail: 'open', baskets: 'blocked', places: 'blocked', morningRun: 'blocked', helpCalls: 'blocked', phones: 'open', shiftEnds: 'blocked', emergency: 'blocked', cartons: 'blocked', letter: 'blocked', workData: 'blocked', floorNames: 'blocked', device: 'open', printer: 'open', people: 'open', languages: 'blocked', team: 'blocked' })
    expect(none.order[0]!.action).toEqual({ label: 'add', href: `${PREFIX}/admin?new=company` })
    expect(doneCount(none).done).toBe(0)
  })

  it('the phones that ring for help: not switched on, nobody has one, some cannot ring (whose), all can', () => {
    const phones = (over: Partial<PhonesLine>, switchedOn = true) => point('phones', { phones: ok({ switchedOn, line: { ...NO_PHONES, ...over } }) })
    expect(phones({}, false)).toMatchObject({ state: 'waiting', detail: { key: 'detail.phones.off' } })
    expect(phones({})).toMatchObject({ state: 'open', action: { label: 'connect' } })
    expect(phones({ count: 12, broken: 5, names: ['Seed A', 'Seed B', 'Seed C'], more: 2 })).toMatchObject({ state: 'open', detail: { key: 'detail.phones.some', params: { broken: 5, count: 12, names: 'Seed A, Seed B, Seed C +2' } }, action: { label: 'open', href: `${PREFIX}/production/calls` } })
    expect(phones({ count: 12 })).toMatchObject({ state: 'done', detail: { params: { count: 12 } } })
    expect(point('phones', { phones: { state: 'no-right', need: 'production.calls.manage' } }).state).toBe('unknown')
  })

  it('the company and its site: an address and a plant are asked for', () => {
    expect(point('company').state).toBe('done')
    expect(point('company', { companies: ok([{ ...company, address: null }]) })).toMatchObject({ state: 'open', detail: { key: 'detail.company.missing', fields: [{ key: 'address' }] }, action: { label: 'write' } })
    expect(point('site').state).toBe('done')
    expect(point('site', { companies: ok([{ ...company, sites: [] }]) })).toMatchObject({ state: 'open', detail: { key: 'detail.site.none' }, action: { label: 'add', href: `${PREFIX}/admin/companies?new=site&company=${company.id}` } })
    expect(point('site', { companies: ok([{ ...company, sites: [{ ...SITES[1]!, kind: 'WAREHOUSE' }] }]) }).detail.key).toBe('detail.site.noPlant')
  })

  it('what the papers need is said on the first day: each missing thing by name, with the very field that takes it', () => {
    const at = (field: string) => `${PREFIX}/admin/companies/${company.id}?tab=legal&field=${field}`
    const of = (over: Partial<typeof company>) => point('company', { companies: ok([{ ...company, ...over }]) })
    // A company in Pakistan: its name, its address and one tax number are enough, and no Italian word is asked for.
    const pakistan = { country: 'PK', address: { line1: '1 Seed Road', postalCode: '', city: 'Lahore', province: null, country: 'PK' }, vatNumber: null, fiscalCode: '1234567-8', reaOffice: null, reaNumber: null, shareCapital: null, currency: 'PKR' }
    expect(of(pakistan).state).toBe('done')
    expect(of({ ...pakistan, fiscalCode: null })).toMatchObject({ state: 'open', detail: { fields: [{ key: 'taxNumber', href: at('vatNumber') }] } })
    // A company in Italy without its REA number: that one field, by its word.
    expect(of({ reaNumber: null })).toMatchObject({ state: 'open', detail: { key: 'detail.company.missing', fields: [{ key: 'register', href: at('reaNumber') }] }, action: { label: 'write', href: at('reaNumber') } })
    // Several: each has its own link; an address that is there in part opens at the part that is missing.
    expect(of({ vatNumber: ' ', fiscalCode: null, address: { ...company.address!, postalCode: '' } }).detail.fields).toEqual([{ key: 'address', href: at('postalCode') }, { key: 'vatNumber', href: at('vatNumber') }, { key: 'fiscalCode', href: at('fiscalCode') }])
  })

  it('a company with no box in use: a press makes the usual ones; with one of its own nothing is proposed', () => {
    expect(point('cartons')).toMatchObject({ state: 'open', detail: { key: 'detail.cartons.open', params: { name: 'Officina Demo', count: 3 } } })
    const own = EMPTY_SETUP.cartons!.companies[0]!
    expect(point('cartons', setup({ cartons: { companies: [{ ...own, boxes: 1, missing: [] }] } })).state).toBe('done')
    expect(point('cartons', setup({ cartons: { companies: [{ ...own, missing: [] }] } }))).toMatchObject({ state: 'open', detail: { key: 'detail.cartons.off' }, action: { href: `${PREFIX}/warehouse/shipping` } })
    expect(point('cartons', setup({ cartons: { companies: [{ ...own, may: false }] } })).detail.key).toBe('detail.cartons.notMine')
    expect(point('cartons', setup({ cartons: null })).state).toBe('unknown')
  })

  it('the e-invoice is done only when every company in Italy sends for real', () => {
    const account = (mode: string, status: string) => ({ accounts: ok([{ provider: 'SDI', companyId: company.id, mode, status }]) })
    expect(point('einvoice')).toMatchObject({ state: 'waiting', later: true, detail: { key: 'detail.einvoice.none' } })
    expect(point('einvoice', account('FAKE', 'ACTIVE'))).toMatchObject({ state: 'waiting', later: true, detail: { key: 'detail.einvoice.test' } })
    expect(point('einvoice', account('LIVE', 'PAUSED'))).toMatchObject({ state: 'open', detail: { key: 'detail.einvoice.paused' } })
    expect(point('einvoice', account('LIVE', 'ACTIVE')).state).toBe('done')
    // Two companies: the one whose connection somebody paused is a point to do; that the other has none does not hide it.
    const second = { ...company, id: '0190f0e2-1111-7000-8000-00000000000b', code: 'TWO', legalName: 'Seed Two S.r.l.', tradeName: null }
    const both = { companies: ok([second, company]), ...account('LIVE', 'PAUSED') }
    expect(point('einvoice', both)).toMatchObject({ state: 'open', detail: { key: 'detail.einvoice.paused' } })
    expect(lists(both).later).toEqual([])
  })

  it('numbers, sizes, departments and baskets come from the set-up read', () => {
    expect(point('numbers')).toMatchObject({ state: 'open', detail: { key: 'detail.numbers.open', params: { have: 0, needed: START_KINDS.length } } })
    expect(point('sizes').state).toBe('open')
    expect(point('departments')).toMatchObject({ state: 'open', detail: { key: 'detail.departments.picked', params: { count: 6 } } })
    expect(point('departments', {}, 0).detail.key).toBe('detail.departments.none')
    expect(point('baskets')).toMatchObject({ state: 'open', detail: { key: 'detail.baskets.open' } })
    const full = lists({ setup: ok(FULL_SETUP) })
    for (const id of ['numbers', 'sizes', 'departments', 'baskets', 'places', 'morningRun', 'helpCalls', 'shiftEnds', 'emergency', 'cartons', 'product', 'price', 'customer', 'floorNames', 'languages', 'team']) expect([...full.order, ...full.floor].find((each) => each.id === id)!.state, id).toBe('done')
  })

  it('sizes that still say the usual body measures are not done: one press opens the list where somebody says that they are right', () => {
    const look = [{ id: 's-1', name: 'Seed 44 to 60' }, { id: 's-2', name: 'Seed S to XXL' }]
    const of = (sizes: Partial<NonNullable<typeof FULL_SETUP.sizes>>) => point('sizes', { setup: ok({ ...FULL_SETUP, sizes: { ...FULL_SETUP.sizes!, ...sizes } }) })
    expect(of({ look })).toMatchObject({ state: 'open', detail: { key: 'detail.sizes.look', params: { names: 'Seed 44 to 60, Seed S to XXL' } }, action: { label: 'look', href: `${PREFIX}/products/sizes/s-1` } })
    // Who may not say it reads who does, without a button.
    expect(of({ look, may: false })).toMatchObject({ state: 'open', detail: { key: 'detail.sizes.lookNotMine' } })
    expect(of({ look, may: false }).action).toBeUndefined()
    expect(of({ look: [] }).state).toBe('done')
  })

  it('packages the customers may ask for: off is a choice with one press, never a point that holds the list back', () => {
    const own = EMPTY_SETUP.packages!.companies[0]!
    const of = (...companies: Partial<typeof own>[]) => setup({ packages: { companies: companies.map((each) => ({ ...own, ...each })) } })
    expect(point('packages')).toMatchObject({ state: 'off', detail: { key: 'detail.packages.off' }, switchOn: { companyId: own.companyId, name: 'Officina Demo' }, href: `${PREFIX}/warehouse/shipping` })
    expect(doneCount(lists()).total).toBe(doneCount(lists(setup({ packages: null }))).total)
    expect(point('packages', of({ on: true }))).toMatchObject({ state: 'done', detail: { key: 'detail.packages.done' } })
    // Who may not switch it reads that it is off; a company of theirs comes first.
    expect(point('packages', of({ may: false })).switchOn).toBeUndefined()
    expect(point('packages', of({ may: false }, { companyId: 'two', name: 'Seed Two' }))).toMatchObject({ detail: { key: 'detail.packages.offAt', params: { name: 'Seed Two' } }, switchOn: { companyId: 'two' } })
    // Not the person's to see, or no company yet: it is not on the list.
    expect([point('packages', setup({ packages: null })), point('packages', of())]).toEqual([undefined, undefined])
  })

  it('the first delivery, what to buy and the help buttons: each says what is there, and what a press makes', () => {
    expect(point('places')).toMatchObject({ state: 'open', detail: { key: 'detail.places.open', params: { name: SITES[0]!.name, places: 'Goods in, On hold, Store, Finished goods' } }, href: `${PREFIX}/warehouse/locations` })
    expect(point('morningRun')).toMatchObject({ state: 'open', detail: { key: 'detail.morningRun.open', params: { time: '05:00' } }, href: `${PREFIX}/planning/settings` })
    expect(point('helpCalls')).toMatchObject({ state: 'open', detail: { key: 'detail.helpCalls.none.fill' }, href: `${PREFIX}/production/settings?tab=calls` })
    expect(point('places', setup({ places: { sites: [{ ...EMPTY_SETUP.places!.sites[0]!, may: false }] } })).detail.key).toBe('detail.places.notMine')
    expect(point('morningRun', setup({ morningRun: null })).state).toBe('unknown')
  })

  it('the ends of the shifts: none, and an own phone stays signed in for 12 hours; each site has its own page to change them', () => {
    const site = EMPTY_SETUP.shiftEnds!.sites[0]!
    expect(point('shiftEnds')).toMatchObject({ state: 'open', detail: { key: 'detail.shiftEnds.open', params: { names: site.name } }, href: `${PREFIX}/admin/companies/${site.companyId}/sites/${site.siteId}` })
    expect(point('shiftEnds', setup({ shiftEnds: { sites: [{ ...site, may: false }] } }))).toMatchObject({ state: 'open', detail: { key: 'detail.shiftEnds.notMine' } })
    expect(point('shiftEnds', setup({ shiftEnds: { sites: [{ ...site, ends: ['14:00', '22:00'] }] } }))).toMatchObject({ state: 'done', detail: { key: 'detail.shiftEnds.done', params: { times: '14:00, 22:00' } } })
    expect(point('shiftEnds', setup({ shiftEnds: { sites: [{ ...site, ends: ['17:00'] }, { ...site, siteId: 's-2', name: 'Seed store', ends: ['18:00'] }] } }))).toMatchObject({ state: 'done', detail: { key: 'detail.shiftEnds.doneMany' } })
    // One of two has none: it is named, the other is not.
    expect(point('shiftEnds', setup({ shiftEnds: { sites: [{ ...site, ends: ['17:00'] }, { ...site, siteId: 's-2', name: 'Seed store' }] } })).detail.params).toEqual({ names: 'Seed store' })
    expect(point('shiftEnds', setup({ shiftEnds: null })).state).toBe('unknown')
  })

  it('the ends as a person types them; what is no time is said before the press, an empty field is for later', () => {
    expect(['17:00', '17', '17.30', '8:00', '22:00, 14:00', '14:00;22:00 6:00', '14:00, 14:00'].map(endsOf)).toEqual([['17:00'], ['17:00'], ['17:30'], ['08:00'], ['14:00', '22:00'], ['06:00', '14:00', '22:00'], ['14:00']])
    // "5" is the morning or the afternoon: asked, never guessed.
    expect(['5', '14:00, 6', '11'].map((typed) => [endsOf(typed), whichHour(typed)])).toEqual([[null, { morning: '05:00', afternoon: '17:00' }], [null, { morning: '06:00', afternoon: '18:00' }], [null, { morning: '11:00', afternoon: '23:00' }]])
    expect(['5:00', '12', '22:00', 'five'].map(whichHour)).toEqual([null, null, null, null])
    expect(['25:00', '17:61', 'five', '17:00 to 18:00', '1700'].map(endsOf)).toEqual([null, null, null, null, null])
    expect(endsOf('  ')).toBe('later')
    const plan = fillPlanOf(EMPTY_SETUP, [])
    const draft = firstDraft(plan)
    const siteId = plan.shiftEnds[0]!.siteId
    expect(draft.ends).toEqual({ [siteId]: '17:00' })
    expect(fillBodyOf(plan, { ...draft, ends: { [siteId]: '14:00, 22:00' } }).shiftEnds).toEqual([{ siteId, ends: ['14:00', '22:00'] }])
    expect(fillBodyOf(plan, { ...draft, ends: { [siteId]: '' } }).shiftEnds).toBeUndefined()
    expect(fillBodyOf(plan, { ...draft, off: ['shiftEnds'] }).shiftEnds).toBeUndefined()
    expect([badEnds({ ...draft, ends: { [siteId]: 'five' } }), badEnds({ ...draft, off: ['shiftEnds'], ends: { [siteId]: 'five' } })]).toEqual([[siteId], []])
  })

  it('the number to call when someone is badly hurt is a question, answered in one press; it is never part of "Fill in"', () => {
    const site = EMPTY_SETUP.emergency!.sites[0]!
    expect(point('emergency')).toMatchObject({ state: 'open', detail: { key: 'detail.emergency.open', params: { name: site.name, number: '112' } }, emergency: site })
    // The site the reader may answer comes first; without the right nothing is pressed.
    const far = { ...site, siteId: 'far', name: 'Seed far plant', number: '1122', start: '1122', may: false }
    expect(point('emergency', setup({ emergency: { sites: [far, site] } })).emergency?.siteId).toBe(site.siteId)
    expect(point('emergency', setup({ emergency: { sites: [far] } }))).toMatchObject({ state: 'open', detail: { key: 'detail.emergency.notMine' } })
    expect(point('emergency', setup({ emergency: { sites: [far] } })).emergency).toBeUndefined()
    // Answered: done, and still to be changed.
    const right = { ...site, confirmed: true }
    expect(point('emergency', setup({ emergency: { sites: [right] } }))).toMatchObject({ state: 'done', detail: { key: 'detail.emergency.done', params: { number: '112' } }, emergency: right })
    expect(point('emergency', setup({ emergency: { sites: [right, { ...far, confirmed: true }] } }))).toMatchObject({ state: 'done', detail: { key: 'detail.emergency.doneMany' } })
    expect(point('emergency', setup({ emergency: null })).state).toBe('unknown')
    expect(numberHeld('115')).toBeNull()
    expect(numberHeld('0300 1234567')).toBeNull()
    for (const typed of ['', '1', 'ask me', '112 / 118']) expect(numberHeld(typed), typed).toBe('emergency.bad')
  })

  it('help buttons are ready only where a person who is hurt can call and no usual one is missing; the worst is said first', () => {
    type Site = NonNullable<SetupAnswer['helpCalls']>['sites'][number]
    const full = FULL_SETUP.helpCalls!.sites[0]!
    const at = (...sites: Partial<Site>[]) => point('helpCalls', setup({ helpCalls: { sites: sites.map((site, index) => ({ ...full, name: `Seed plant ${index + 1}`, ...site })) } }))
    const without = NAMED_CALLS.filter((call) => call.code !== 'SAFETY')
    expect(at({}).state).toBe('done')
    // Four calls of eighteen, and one that has every other call: neither is ready.
    expect(at({ calls: 4, safety: 'NONE', missing: NAMED_CALLS.slice(0, 14) })).toMatchObject({ state: 'open', detail: { key: 'detail.helpCalls.noSafety.fill', params: { names: 'Seed plant 1' } } })
    expect(at({}, { calls: 17, safety: 'NONE', missing: NAMED_CALLS.slice(0, 1) })).toMatchObject({ state: 'open', detail: { key: 'detail.helpCalls.noSafety.fill', params: { names: 'Seed plant 2' } } })
    // Switched off on purpose or not: a site without a working SAFETY is never ready.
    expect(at({ safety: 'OFF' })).toMatchObject({ state: 'open', detail: { key: 'detail.helpCalls.safetyOff.fill' } })
    expect(at({ calls: 15, missing: without.slice(0, 3) })).toMatchObject({ state: 'open', detail: { key: 'detail.helpCalls.some.fill', params: { count: 3 } } })
    expect(at({ calls: 15, missing: without.slice(0, 3) }, { safety: 'OFF' }).detail).toMatchObject({ key: 'detail.helpCalls.safetyOff.fill', params: { names: 'Seed plant 2' } })
    expect(at({ safety: 'OFF', may: false }).detail.key).toBe('detail.helpCalls.safetyOff.notMine')
    expect(point('helpCalls', setup({ helpCalls: null })).state).toBe('unknown')
  })

  it('departments are ready with a packing department and every work centre; without packing the point says why', () => {
    const own = (departments: SetupAnswer['departments']) => setup({ departments })
    expect(point('departments', own({ may: true, departments: SIX.slice(0, 5), missingCentres: [], missingStations: [] }), 0).detail.key).toBe('detail.departments.noPacking')
    expect(point('departments', own({ may: true, departments: SIX, missingCentres: [{ siteId: SITES[0]!.id, siteCode: 'DN1', kind: 'SEWING' }], missingStations: [] }), 0)).toMatchObject({ state: 'open', detail: { key: 'detail.departments.noCentre', params: { count: 1, sites: 'DN1' } } })
    // Departments and work centres, and no station: nobody can stand there on a phone. The point says it, and one press makes it.
    const lone: SetupAnswer = { ...EMPTY_SETUP, departments: { may: true, departments: SIX, missingCentres: [], missingStations: [{ siteId: SITES[0]!.id, siteCode: 'DN1', kind: 'SEWING', name: 'Cucitura' }] } }
    expect(point('departments', setup(lone), 0)).toMatchObject({ state: 'open', detail: { key: 'detail.departments.noStation', params: { count: 1, sites: 'DN1' } } })
    const plan = fillPlanOf(lone, [])
    expect(partsOf(plan)).toContain('stations')
    // The window says a work centre by the name that the server makes it with, as it says a station.
    const both: SetupAnswer = { ...lone, departments: { ...lone.departments!, missingCentres: [{ siteId: SITES[0]!.id, siteCode: 'DN1', kind: 'SEWING', name: 'Cucitura' }] } }
    expect(fillPlanOf(both, []).centres.map((row) => row.name)).toEqual(fillPlanOf(both, []).stations.map((row) => row.name))
    expect(fillBodyOf(plan, firstDraft(plan))).toMatchObject({ stations: true })
    expect(fillBodyOf(plan, { ...firstDraft(plan), off: ['stations'] })).not.toHaveProperty('stations')
    expect(point('departments', own({ may: false, departments: [], missingCentres: [], missingStations: [] }), 6).detail.key).toBe('detail.departments.notMine')
  })

  it('the two papers of the law open the privacy pages of the company that lacks them', () => {
    expect(point('letter')).toMatchObject({ state: 'open', action: { label: 'open', href: `${PREFIX}/admin/privacy?company=${company.id}&write=WORKER_FLOOR` }, href: `${PREFIX}/admin/privacy?company=${company.id}&view=notices` })
    expect(point('workData')).toMatchObject({ state: 'open', action: { label: 'open', href: `${PREFIX}/admin/privacy?company=${company.id}&view=dpia&card=paper` } })
    const signed = ok([{ company: { id: company.id, name: 'Officina Demo' }, duties: [{ key: 'workerNotice', done: true }, { key: 'dpia', done: false }] }])
    expect(point('letter', { privacy: signed }).state).toBe('done')
    expect(point('workData', { privacy: signed }).state).toBe('open')
  })

  it('without the rules of the portal nobody can be invited: the point opens the window that writes them', () => {
    expect(point('portalRules')).toMatchObject({ state: 'open', detail: { key: 'detail.portalRules.open' }, action: { label: 'open', href: `${PREFIX}/admin/privacy?company=${company.id}&write=PORTAL_TERMS` } })
    const published = ok([{ company: { id: company.id, name: 'Officina Demo' }, duties: [{ key: 'portalTerms', done: true }] }])
    expect(point('portalRules', { privacy: published }).state).toBe('done')
    expect(point('portalRules', { privacy: { state: 'no-right', need: 'privacy.view' } }).state).toBe('unknown')
  })

  it('the floor of a site waits for the legal basis also after the letter and the paper: the point says so and opens that site', () => {
    const papers = ok([{ company: { id: company.id, name: 'Officina Demo' }, duties: [{ key: 'workerNotice', done: true }, { key: 'dpia', done: true }] }])
    expect(point('floorNames', { privacy: papers })).toMatchObject({ state: 'open', detail: { key: 'detail.floorNames.open' }, action: { label: 'choose', href: `${PREFIX}/production/settings?site=${SITES[0]!.id}&card=names` } })
    const own = EMPTY_SETUP.floorNames!.sites[0]!
    // Outside Italy it asks one thing in plain words: when did the workers get the letter?
    expect(point('floorNames', setup({ floorNames: { sites: [{ ...own, inItaly: false }] } })).detail.key).toBe('detail.floorNames.letter')
    expect(point('floorNames', setup({ floorNames: { sites: [{ ...own, state: 'STATION' }] } }))).toMatchObject({ state: 'done', detail: { key: 'detail.floorNames.station' } })
    expect(point('floorNames', setup({ floorNames: { sites: [{ ...own, may: false }] } }))).toMatchObject({ state: 'open', detail: { key: 'detail.floorNames.notMine' } })
    expect(point('floorNames', setup({ floorNames: null })).state).toBe('unknown')
  })

  it('a language somebody reads: with no letter in it the button opens the letter, else the page of the languages', () => {
    const own = EMPTY_SETUP.languages!.sites[0]!
    expect(point('languages')).toMatchObject({ state: 'open', detail: { key: 'detail.languages.letter', params: { count: 3 }, languages: ['ur'] }, action: { href: `${PREFIX}/admin/privacy?company=${own.companyId}&write=WORKER_FLOOR` } })
    expect(point('languages', setup({ languages: { sites: [{ ...own, waiting: [{ locale: 'ur', workers: 3, letter: true }] }] } }))).toMatchObject({ detail: { key: 'detail.languages.off' }, action: { href: `${PREFIX}/admin/languages` } })
    expect(point('languages', setup({ languages: { sites: [{ ...own, waiting: [] }] } }))).toMatchObject({ state: 'done', detail: { languages: ['it', 'en'] } })
  })

  it('a first customer: the button opens "New brand"', () => {
    expect(point('customer')).toMatchObject({ state: 'open', action: { label: 'add', href: `${PREFIX}/sales/customers?new=1` } })
    expect(point('customer', setup({ customers: { may: true, count: 1 } })).state).toBe('done')
    expect(point('customer', setup({ customers: { may: false, count: 0 } })).detail.key).toBe('detail.customer.notMine')
  })

  it('a team, a first product and its price open the window that makes them; a price waits for the product', () => {
    expect(point('team')).toMatchObject({ state: 'open', action: { label: 'add', href: `${PREFIX}/people/structure?new=team` } })
    expect(point('product')).toMatchObject({ state: 'open', action: { label: 'add', href: `${PREFIX}/products/styles?new=1` } })
    expect(point('price')).toMatchObject({ state: 'blocked', detail: { key: 'detail.blocked.product' } })
    const with1 = { products: { may: true, count: 1, ready: true, stopped: null } }
    expect(point('price', setup(with1))).toMatchObject({ state: 'open', action: { label: 'add', href: `${PREFIX}/sales/price-lists?price=1` } })
    // In force, and nobody has it: no order gets this price, so it is not done.
    const lone = { id: 'l1', name: 'Seed list' }
    expect(point('price', setup({ ...with1, prices: { may: true, ready: false, draft: false, lone } }))).toMatchObject({ state: 'open', detail: { key: 'detail.price.lone', params: { name: 'Seed list' } }, action: { label: 'open', href: `${PREFIX}/sales/price-lists/l1?tab=customers` } })
    expect(point('price', setup({ ...with1, prices: { may: false, ready: false, draft: false, lone } }))).toMatchObject({ state: 'open', detail: { key: 'detail.price.loneNotMine' } })
    expect(point('price', setup({ ...with1, prices: { may: true, ready: false, draft: true } }))).toMatchObject({ state: 'waiting', action: { label: 'open', href: `${PREFIX}/sales/price-lists` } })
    expect(point('price', setup({ ...with1, prices: { may: false, ready: false, draft: false } })).detail.key).toBe('detail.price.notMine')
    expect(point('product', setup({ products: { may: false, count: 0, ready: false, stopped: null } }))).toMatchObject({ state: 'open', detail: { key: 'detail.product.notMine' } })
    expect(point('team', setup({ teams: null })).state).toBe('unknown')
  })

  it('the mail opens the page where the mailbox is connected; only the records of a web address are the technician’s', () => {
    const one = { domain: 'seed-a.example', ready: false, status: 'ACTIVE' }
    const box = { ...one, domain: 'mail.example', ownMailbox: true, fromAddress: 'orders@seed-a.example' }
    const page = `${PREFIX}/admin/connections#mail`
    expect(point('mail', { identities: ok([]) })).toMatchObject({ state: 'open', href: page, action: { label: 'open', href: page } })
    expect(point('mail', { identities: ok([box]) })).toMatchObject({ state: 'waiting', detail: { key: 'detail.mail.mailbox', params: { address: 'orders@seed-a.example' } }, action: { href: page } })
    expect(point('mail', { identities: ok([{ ...box, ready: true }]) })).toMatchObject({ state: 'done', detail: { params: { domain: 'orders@seed-a.example' } }, href: page })
    // The mailbox leads: paused, a web address that is ready does not make the point done; working, its address is named.
    expect(point('mail', { identities: ok([{ ...one, ready: true }, box]) })).toMatchObject({ state: 'waiting', detail: { key: 'detail.mail.mailbox' } })
    expect(point('mail', { identities: ok([{ ...one, ready: true }, { ...box, ready: true }]) })).toMatchObject({ state: 'done', detail: { params: { domain: 'orders@seed-a.example' } } })
    expect(point('mail', { identities: ok([one]) })).toMatchObject({ state: 'waiting', detail: { key: 'detail.mail.waiting' }, action: { href: `${PREFIX}/admin/connections?view=technician#mail` } })
  })

  it('a read that failed, waits or is not the person’s is said so, never guessed', () => {
    expect(point('printer', { printers: { state: 'failed', problem: 'problem.unavailable' } })).toMatchObject({ state: 'failed', detail: { key: 'detail.failed', problem: 'problem.unavailable' } })
    expect(point('company', { companies: { state: 'checking' } }).state).toBe('checking')
    expect(point('mail', { identities: { state: 'no-right', need: 'email.send' } })).toMatchObject({ state: 'unknown', detail: { key: 'detail.noRight' } })
    expect(point('numbers', setup({ numbers: null })).state).toBe('unknown')
    expect(point('device', { devices: ok([{ status: 'PENDING' }]) }).state).toBe('waiting')
    // Where the floor writes the station only, a tablet without one is named, with one press to choose it; the point stays done.
    const own = EMPTY_SETUP.floorNames!.sites[0]!
    const tablet = { id: 'd1', name: 'Tablet 1', siteId: own.siteId, stationId: null, status: 'ACTIVE', mode: 'STATION' as const }
    const at = (state: 'STATION' | 'NAMES', devices: object[]) => point('device', { ...setup({ floorNames: { sites: [{ ...own, state }] } }), devices: ok(devices as (typeof tablet)[]) })
    expect(at('STATION', [tablet])).toMatchObject({ state: 'done', detail: { key: 'detail.device.bare', params: { count: 1, names: 'Tablet 1' } }, action: { label: 'station', href: `${PREFIX}/admin/devices/d1` } })
    expect(at('STATION', [tablet, { ...tablet, id: 'd2', name: 'Tablet 2' }]).action).toEqual({ label: 'station', href: `${PREFIX}/admin/devices` })
    expect(at('STATION', [{ ...tablet, stationId: 'st' }]).detail.key).toBe('detail.device.done')
    expect(at('NAMES', [tablet]).detail.key).toBe('detail.device.done')
    // The office said that it stands at the warehouse: nobody asks again.
    expect(at('STATION', [{ ...tablet, atWarehouse: true }]).detail.key).toBe('detail.device.done')
    expect(at('STATION', [{ ...tablet, atWarehouse: true }, { ...tablet, id: 'd2', name: 'Tablet 2' }]).detail.params).toEqual({ count: 1, names: 'Tablet 2' })
    // A person who left does not count as somebody on the floor.
    const worker = (over: object) => ({ workers: ok([{ status: 'ACTIVE', hasPin: false, badge: { id: 'b' }, roles: [{}], displayName: 'Seed One', ...over }]) })
    expect(point('people', worker({ status: 'INACTIVE' })).state).toBe('open')
    // Nor one who cannot sign in there: no role, or neither a badge nor a PIN.
    expect(point('people', worker({})).state).toBe('done')
    expect(point('people', worker({ badge: null, hasPin: true })).state).toBe('done')
    expect(point('people', worker({ badge: null }))).toMatchObject({ state: 'open', detail: { key: 'detail.people.cannot', params: { name: 'Seed One' } } })
    expect(point('people', worker({ roles: [] })).state).toBe('open')
  })
})

describe('where the plant is', () => {
  /** The point on the list of a factory that works already: the road to the first basket is behind it. */
  const listed = (sites: typeof company.sites) => lists({ ...setup({ firstBasket: PRINTED }), companies: ok([{ ...company, sites }]) }).order.find((each) => each.id === 'site')!
  const at = (over: Partial<(typeof company.sites)[number]>) => listed([{ ...company.sites[0]!, ...over }])

  it('a place that takes deliveries and has no address is not done: its page opens with the window', () => {
    const site = company.sites[0]!
    expect(at({ address: null })).toMatchObject({ state: 'open', detail: { key: 'detail.site.noAddress', params: { name: site.name } }, action: { label: 'address', href: `${PREFIX}/admin/companies/${site.companyId}/sites/${site.id}?show=address` } })
    expect(at({}).state).toBe('done')
    // An office takes no delivery; a place that is closed waits for nothing.
    const two = (over: Partial<typeof site>) => listed([site, { ...site, id: SITES[1]!.id, address: null, ...over }]).state
    expect([two({}), two({ kind: 'OFFICE' }), two({ status: 'ARCHIVED' })]).toEqual(['open', 'done', 'done'])
    // On the road to the first basket it is the first step that is still open.
    expect(lists({ companies: ok([{ ...company, sites: [{ ...site, address: null }] }]) }).road[0]).toMatchObject({ id: 'site', state: 'open', action: { label: 'address' } })
  })
})

describe('"Fill in the usual things"', () => {
  it('an empty factory: every part, with the invoice and DDT numbers starting at 1 where a person sees them', () => {
    const plan = fillPlanOf(EMPTY_SETUP, firstTicks([]))
    expect(partsOf(plan)).toEqual(PLAN_PARTS.filter((part) => part !== 'centres' && part !== 'stations'))
    const draft = firstDraft(plan)
    expect(Object.keys(draft.starts).sort()).toEqual(START_FISCAL_KINDS.map((kind) => startKey(company.id, kind)).sort())
    expect(fillBodyOf(plan, draft)).toEqual({
      addresses: [SITES[0]!.id],
      numbers: [{ companyId: company.id, starts: START_FISCAL_KINDS.map((kind) => ({ kind, startValue: 1 })) }],
      sizes: true,
      departments: [1, 2, 3, 4, 5, 6],
      baskets: [SITES[0]!.id],
      places: [SITES[0]!.id],
      morningRun: [SITES[0]!.id],
      shiftEnds: [{ siteId: SITES[0]!.id, ends: ['17:00'] }],
      helpCalls: [SITES[0]!.id],
      machines: true,
      cartons: [company.id],
    })
  })

  it('the only place of a company gets the company’s address, seen before the press; a place of somebody else, or one nobody knows, is not in the plan', () => {
    const site = EMPTY_SETUP.addresses!.sites[0]!
    const plan = (over: Partial<typeof site>) => fillPlanOf({ ...FULL_SETUP, addresses: { sites: [{ ...site, ...over }] } }, firstTicks(SIX))
    expect(plan({}).addresses).toEqual([{ siteId: site.siteId, name: site.name, address: 'Via Esempio 1, 00000 Demoville MI' }])
    expect(fillBodyOf(plan({}), firstDraft(plan({})))).toEqual({ addresses: [site.siteId] })
    for (const over of [{ may: false }, { usual: null }, { written: true }]) expect(nothingToFill(plan(over)), JSON.stringify(over)).toBe(true)
  })

  it('a ready factory: nothing to fill, so no band', () => {
    const plan = fillPlanOf(FULL_SETUP, firstTicks(SIX))
    expect(nothingToFill(plan)).toBe(true)
    expect(partsOf(plan)).toEqual([])
  })

  it('its window opened by the address when nothing is left: "all there" only when all of it is, never where a part is somebody else\'s or not theirs to read', () => {
    expect(whyNothing(FULL_SETUP, firstTicks(SIX))).toBe('allThere')
    const notMine = { ...EMPTY_SETUP, numbers: { companies: EMPTY_SETUP.numbers!.companies.map((company) => ({ ...company, may: false })) } }
    expect(whyNothing({ ...FULL_SETUP, numbers: notMine.numbers }, firstTicks(SIX))).toBe('notYours')
    expect(whyNothing({ ...FULL_SETUP, cartons: null }, firstTicks(SIX))).toBe('notYours')
  })

  it('a site with some help calls gets those it lacks, SAFETY first; one whose SAFETY is off gets it back; a ready one is not touched', () => {
    const plan = fillPlanOf(SHORT_OF_CALLS, [])
    expect(partsOf(plan)).toEqual(['helpCalls'])
    expect(plan.helpCalls.map((site) => [site.siteId, site.missing.length, site.missing[0]?.code, site.safetyOff])).toEqual([[SITES[0]!.id, 14, 'SAFETY', false], [SITES[1]!.id, 0, undefined, true]])
    expect(fillBodyOf(plan, firstDraft(plan))).toEqual({ helpCalls: [SITES[0]!.id, SITES[1]!.id] })
    expect(fillPlanOf(FULL_SETUP, []).helpCalls).toEqual([])
  })

  it('says which help buttons it made: three by name, the rest counted', () => {
    const t = createTranslator('en', CATALOGUE.en['factory-setup']!)
    expect(madeCallsWords(NAMED_CALLS, 'en', t)).toBe('Safety, Team leader, Machine problem and 15 more')
    expect(madeCallsWords(NAMED_CALLS.slice(0, 2), 'en', t)).toBe('Safety and Team leader')
    expect(madeCallsWords(NAMED_CALLS, 'it', createTranslator('it', CATALOGUE.it['factory-setup']!))).toBe('Sicurezza, Capo squadra, Problema alla macchina e altri 15')
  })

  it('a person with one right fills their part only', () => {
    const plan = fillPlanOf(
      { numbers: { companies: [{ ...EMPTY_SETUP.numbers!.companies[0]!, may: false }] }, addresses: null, shiftEnds: null, emergency: null, sizes: { ...EMPTY_SETUP.sizes!, may: false }, departments: { ...EMPTY_SETUP.departments!, may: false }, baskets: EMPTY_SETUP.baskets, places: null, morningRun: { usual: '05:00', sites: [{ ...EMPTY_SETUP.morningRun!.sites[0]!, may: false }] }, helpCalls: null, machines: null, cartons: null, packages: null, products: null, prices: null, customers: null, firstBasket: null, teams: null, floorNames: null, languages: null },
      [1, 2, 3, 4, 5, 6],
    )
    expect(partsOf(plan)).toEqual(['baskets'])
    expect(fillBodyOf(plan, firstDraft(plan))).toEqual({ baskets: [SITES[0]!.id] })
  })

  it('a first number: whole and from 1; empty leaves the series for later; a part left out is not sent', () => {
    expect([startValueOf(' 25 '), startValueOf(''), startValueOf('0'), startValueOf('1.5'), startValueOf('x')]).toEqual([25, 'later', null, null, null])
    const plan = fillPlanOf(EMPTY_SETUP, [])
    const invoice = startKey(company.id, 'INVOICE')
    const draft = firstDraft(plan)
    expect(badStarts({ ...draft, starts: { ...draft.starts, [invoice]: '0' } })).toEqual([invoice])
    expect(badStarts({ off: ['numbers'], starts: { [invoice]: '0' }, ends: {} })).toEqual([])
    expect(fillBodyOf(plan, { ...draft, starts: { ...draft.starts, [invoice]: '' } }).numbers![0]!.starts.map((row) => row.kind)).toEqual(START_FISCAL_KINDS.filter((kind) => kind !== 'INVOICE'))
    expect(emptyBody(fillBodyOf(plan, { ...draft, off: [...PLAN_PARTS] }))).toBe(true)
    // Only the invoice numbers are missing and they are left for later: there is nothing to press for.
    const only = fillPlanOf({ ...FULL_SETUP, numbers: { companies: [{ ...EMPTY_SETUP.numbers!.companies[0]!, missing: EMPTY_SETUP.numbers!.companies[0]!.missing.filter((row) => row.kind === 'INVOICE') }] } }, [])
    expect(emptyBody(fillBodyOf(only, { off: [], starts: { [invoice]: '' }, ends: {} }))).toBe(true)
  })
})

describe('"Which departments do you have?"', () => {
  it('an empty factory ticks the six; one that has some ticks what it has', () => {
    expect(firstTicks([])).toEqual([1, 2, 3, 4, 5, 6])
    expect(firstTicks([SIX[1]!])).toEqual([])
    const rows = departmentTicks([SIX[1]!], [6], 'en')
    expect(rows.map((tick) => [tick.dept.no, tick.ticked, tick.fixed, tick.row !== null])).toEqual([
      [1, false, false, false],
      [2, true, true, true],
      [3, false, false, false],
      [4, false, false, false],
      [5, false, false, false],
      [6, true, false, false],
    ])
  })

  it('a hand-made one stands for the ready one of its name and says when its work is another; the rest follow, a closed one unticked', () => {
    const quality = departmentRow(READY_DEPARTMENTS[4], { id: 'own-quality', number: 11, name: 'Quality', shortName: 'Quality', nameI18n: null, workCentreKind: 'ASSEMBLY', floorReady: false })
    const washing = departmentRow(READY_DEPARTMENTS[8], { id: 'own-washing', number: 12, name: 'Washing', shortName: 'Washing', nameI18n: null, floorReady: false, status: 'CLOSED' })
    const rows = departmentTicks([quality, washing], [], 'en')
    expect(rows).toHaveLength(7)
    expect(rows[4]).toMatchObject({ ready: 5, wrong: true, ticked: true, fixed: false, sayable: true })
    expect(rows[6]).toMatchObject({ ready: null, ticked: false, wrong: false, sayable: false })
  })

  it('"Another one…" offers Molding until the factory has it', () => {
    expect(readyOffers([], 'en').map((offer) => offer.number)).toEqual([8])
    expect(readyOffers([departmentRow(READY_DEPARTMENTS[7])], 'en')).toEqual([])
  })
})

describe('the short road to the first basket', () => {
  const road = (over: Partial<SetupAnswer> = {}, facts: Partial<OverviewFacts> = {}) => lists({ ...setup(over), ...facts })
  const FILLED = { numbers: FULL_SETUP.numbers, departments: FULL_SETUP.departments, baskets: FULL_SETUP.baskets }
  const JACKET = { id: 's1', name: 'Seed jacket', may: true }
  const near = (state: 'DRAFT' | 'SENT' | 'WAITS' | 'CONFIRMED', kind: 'ORDER' | 'REQUEST' = 'REQUEST') => ({ firstBasket: { printed: false, alone: false, may: true, order: { kind, id: 'o1', state } } })
  const step = (over: Partial<SetupAnswer>, facts: Partial<OverviewFacts> = {}) => roadStep(road(over, facts))
  const draw = (locale: 'en' | 'it', id: string) => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(designScreen.view as ComponentType<{ model: unknown }>, { model: designScreen.cases.find((item) => item.id === id)!.model }))).replace(/<!-- -->/g, '')

  it('is six steps in their order, each with one press; the next one is the first that is not done', () => {
    expect(road().road.map((each) => each.id)).toEqual([...ROAD_IDS])
    expect(roadStep(lists({ companies: ok([]) }))).toMatchObject({ id: 'company', action: { label: 'add' } })
    expect(roadStep(lists({ companies: ok([{ ...company, sites: [] }]) }))).toMatchObject({ id: 'site', action: { label: 'add' } })
    expect(step({})).toMatchObject({ id: 'fill', action: { label: 'fill', href: `${PREFIX}/admin?show=fill` } })
    expect(step(FILLED)).toMatchObject({ id: 'product', action: { label: 'add' } })
    const made = { ...FILLED, products: FULL_SETUP.products }
    expect(step(made)).toMatchObject({ id: 'firstOrder', action: { label: 'newOrder', href: `${PREFIX}/sales/orders/new` } })
    expect(step({ ...made, ...near('DRAFT') })).toMatchObject({ id: 'firstOrder', action: { label: 'draft', href: `${PREFIX}/sales/orders/new?draft=o1&tab=lines` } })
    expect(step({ ...made, ...near('SENT') })).toMatchObject({ id: 'firstOrder', action: { label: 'confirm' } })
    expect(step({ ...made, ...near('WAITS', 'ORDER') })).toMatchObject({ id: 'firstOrder', state: 'waiting', action: { label: 'open', href: `${PREFIX}/sales/orders/o1` } })
    expect(step({ ...made, ...near('CONFIRMED', 'ORDER') })).toMatchObject({ id: 'print', action: { label: 'print', href: `${PREFIX}/sales/orders/o1` } })
  })

  it('asks for the company\'s VAT number and register before the first order; who has not got the paper at hand takes the order first', () => {
    const made = { ...FILLED, products: FULL_SETUP.products }
    const bare = { companies: ok([{ ...company, vatNumber: null, reaNumber: null }]) }
    expect(step({}, bare)).toMatchObject({ id: 'fill' })
    expect(step(made, bare)).toMatchObject({ id: 'company', state: 'open', detail: { key: 'detail.company.missing', fields: [{ key: 'vatNumber' }, { key: 'register' }] }, action: { label: 'write', href: `${PREFIX}/admin/companies/${company.id}?tab=legal&field=vatNumber` }, instead: { id: 'firstOrder', href: `${PREFIX}/sales/orders/new` } })
    // With the order taken, the cards of its basket need no VAT number: the print is not hidden behind a paper that takes days.
    expect(step({ ...made, ...near('CONFIRMED', 'ORDER') }, bare)).toMatchObject({ id: 'company', action: { label: 'write' }, instead: { id: 'print', href: `${PREFIX}/sales/orders/o1` } })
    // An order that waits for somebody's yes: nothing stands beside it.
    expect(step({ ...made, ...near('WAITS', 'ORDER') }, bare)?.instead).toBeUndefined()
    // It stands on the road and not twice; a printed basket ends the road, and the list goes on asking.
    expect(road(made, bare).order.some((each) => each.id === 'company')).toBe(false)
    expect(road({ ...made, firstBasket: PRINTED }, bare).order.find((each) => each.id === 'company')).toMatchObject({ state: 'open' })
    // The first page of Settings and Today draw both presses, in the reader's words.
    expect(draw('it', 'road-company')).toMatch(/ai suoi documenti serve ancora[\s\S]*la partita IVA[\s\S]*Prima l’ordine[\s\S]*Scrivi i dati…/)
    expect(draw('en', 'road-company')).toContain('Write them…')
  })

  it('says that two people are needed until two work on the floor, with the press that adds one', () => {
    const worker = (status: string) => ({ status, hasPin: false, badge: null, roles: [], displayName: 'Seed Worker' })
    const two = (workers: OverviewFacts['workers'], over: Partial<SetupAnswer> = {}) => road(over, { workers }).needsTwo
    expect(two(ok([]))).toEqual({ href: `${PREFIX}/admin/users?audience=floor&new=worker` })
    expect(two(ok([worker('ACTIVE'), worker('DEACTIVATED')]))).toBeDefined()
    expect(two(ok([worker('ACTIVE'), worker('ACTIVE')]))).toBeUndefined()
    expect(two(ok([]), { firstBasket: PRINTED })).toBeUndefined()
    // "When you are alone" is switched on: what is still true is said, and the press stays.
    expect(two(ok([]), { firstBasket: { printed: false, alone: true, may: true, order: null } })).toEqual({ href: `${PREFIX}/admin/users?audience=floor&new=worker`, alone: true })
    expect(draw('en', 'road-alone')).toMatch(/you may say yes to your own work\. A garment that protects its rider, or of which nobody said yet if it does, still needs a second person\./)
    expect(draw('it', 'road-alone')).toContain('Qui ci sei solo tu')
    // Who may not see how many there are is not told that somebody is missing.
    expect(two({ state: 'no-right', need: 'workers.view' })).toBeUndefined()
    expect(two({ state: 'failed', problem: 'problem.internal' })).toBeUndefined()
    expect(draw('it', 'road-company')).toContain('Servono almeno due persone: chi riceve la pelle non la rilascia, chi cuce non controlla.')
    expect(draw('en', 'road-company')).toContain('At least two people are needed')
  })

  it('is gone when a basket was printed, whatever changed since; who does not see the orders has none', () => {
    expect(roadOpen(road({ firstBasket: PRINTED }))).toBe(false)
    expect(roadOpen(road({ firstBasket: null }))).toBe(false)
    // While it is open its points stand on it and not twice; afterwards the lists hold them.
    expect(road().order.some((each) => each.id === 'site' || each.id === 'product')).toBe(false)
    expect(road({ firstBasket: PRINTED }).order.filter((each) => each.id === 'site' || each.id === 'product')).toHaveLength(2)
  })

  it('"done" is not said of a product whose print the law stops: it names the product and what is missing', () => {
    const stopped = (waits: 'CERTIFICATE' | 'PROTECTION', may = true) => ({ ...FILLED, products: { may: true, count: 1, ready: false, stopped: { ...JACKET, waits, may } } })
    expect(step(stopped('CERTIFICATE'))).toMatchObject({ id: 'product', state: 'open', detail: { key: 'detail.product.certificateOrder', params: { name: 'Seed jacket' } }, instead: { id: 'firstOrder', href: `${PREFIX}/sales/orders/new` }, action: { label: 'certificate', href: `${PREFIX}/compliance/status/missing?certificate=s1` } })
    expect(step(stopped('PROTECTION'))).toMatchObject({ detail: { key: 'detail.product.protection' }, action: { label: 'answer', href: `${PREFIX}/products/styles/s1` } })
    expect(step(stopped('CERTIFICATE', false))?.action).toBeUndefined()
    // With the order taken there is one way on: its certificate.
    expect(step({ ...stopped('CERTIFICATE'), ...near('CONFIRMED', 'ORDER') })).toMatchObject({ detail: { key: 'detail.product.certificate' } })
    expect(step({ ...stopped('CERTIFICATE'), ...near('CONFIRMED', 'ORDER') })?.instead).toBeUndefined()
    expect(step(stopped('PROTECTION'))?.instead).toBeUndefined()
  })

  it('a step somebody may not read is no step of theirs; what could not be read leaves the points in their lists', () => {
    expect(road({ ...FILLED, products: null }).road.map((each) => each.id)).toEqual(['site', 'fill', 'company', 'firstOrder', 'print'])
    expect(step({ ...FILLED, numbers: null, products: null })).toMatchObject({ id: 'firstOrder' })
    const failed = road({}, { companies: { state: 'failed', problem: 'problem.internal' } })
    expect([failed.road, failed.order.some((each) => each.id === 'site' && each.state === 'failed')]).toEqual([[], true])
  })

  it('nor of a team with nobody in it; an older server that does not say it changes nothing', () => {
    const team = (people: number | undefined) => point('team', setup({ teams: { sites: [{ ...EMPTY_SETUP.teams!.sites[0]!, teams: 1, people }] } }))
    expect(team(0)).toMatchObject({ state: 'open', detail: { key: 'detail.team.nobody' }, action: { label: 'open' } })
    expect([team(2).state, team(undefined).state]).toEqual(['done', 'done'])
  })
})

describe('Later', () => {
  const put = (ids: PointId[], over: Partial<OverviewFacts> = {}) => lists({ ...over, later: ok({ ids, may: true }) })
  it('a point put there is not counted and not in its list; done meanwhile it stands in its place; the road never waits', () => {
    expect(put(['mail', 'printer']).aside.map((each) => each.id)).toEqual(['mail', 'printer'])
    expect(put(['mail', 'printer']).order.some((each) => each.id === 'mail')).toBe(false)
    expect(doneCount(put(['mail', 'printer'])).total).toBe(doneCount(lists()).total - 2)
    expect(put(['price'], setup({ prices: FULL_SETUP.prices, products: FULL_SETUP.products })).aside).toEqual([])
    expect(put(['product']).road.map((each) => each.id)).toContain('product')
    expect(put(['product']).aside).toEqual([])
    // Not read, or it failed: every point stands where it was.
    expect(lists({ later: { state: 'failed', problem: 'problem.internal' } }).aside).toEqual([])
  })

  it('the last open points on Later do not make the factory ready: the line says how many wait', () => {
    const View = designScreen.view as ComponentType<{ model: unknown }>
    const done = designScreen.cases.find((item) => item.id === 'all-done')!.model
    const draw = (aside: readonly Point[]) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell']) }, createElement(View, { model: { ...done, lists: { ...done.lists, aside } } }))).replace(/<!-- -->/g, '')
    expect(draw([])).toContain('The factory is ready.')
    expect(draw([point('mail')])).toContain('All is done but 1 point that you put on Later.')
    expect(draw([point('mail')])).not.toContain('The factory is ready.')
  })

  it('each open point has its press, and one press brings it back; the last step of the road stands on top', () => {
    const View = designScreen.view as ComponentType<{ model: unknown }>
    const draw = (locale: 'en' | 'it', id: string) => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(View, { model: designScreen.cases.find((item) => item.id === id)!.model }))).replace(/<!-- -->/g, '')
    for (const [locale, back, title] of [['en', 'Bring it back', 'Your first basket'], ['it', 'Riportalo qui', 'Il tuo primo cesto']] as const) {
      expect(draw(locale, 'later')).toContain(back)
      expect(draw(locale, 'normal')).toContain(title)
      expect(draw(locale, 'normal')).not.toContain(back)
      expect(draw(locale, 'all-done')).not.toContain(title)
    }
    expect(draw('en', 'road-certificate')).toContain('Add the certificate…')
    expect(draw('en', 'road-certificate')).toContain('Order first')
    expect(draw('it', 'road-certificate')).toContain('Prima l’ordine')
    // "New brand…" is quiet while another press is the next step; what comes later stands behind one line.
    expect(draw('en', 'normal')).toMatch(/nds-btn[^"]*primary[^>]*>Fill in the usual things…/)
    expect(draw('en', 'normal')).not.toMatch(/primary[^>]*href="[^"]*customers\?new=1"/)
  })
})

describe('the words', () => {
  const en = CATALOGUE.en['factory-setup']!
  const it_ = CATALOGUE.it['factory-setup']!
  const has = (key: string) => key in en || (`${key}_one` in en && `${key}_other` in en)

  it('the same keys and placeholders in both languages', () => {
    expect(Object.keys(it_).sort()).toEqual(Object.keys(en).sort())
    for (const key of Object.keys(en)) expect(placeholdersOf(it_[key]!), key).toEqual(placeholdersOf(en[key]!))
  })

  it('every key built from a list has its words', () => {
    const built = [
      ...POINT_IDS.map((id) => `point.${id}`),
      ...PAPER_FIELDS.map((field) => `field.${field}`),
      ...['done', 'open', 'waiting', 'blocked', 'unknown', 'failed', 'checking', 'off'].map((state) => `state.${state}`),
      ...['address', 'connect', 'add', 'open', 'write', 'switchOn', 'look', 'setUp', 'fill', 'certificate', 'answer', 'newOrder', 'draft', 'confirm', 'print', 'later', 'back'].map((label) => `act.${label}`),
      ...ONE_MORE.map((label) => `next.more.${label}`),
      ...[...ROAD_IDS, 'company'].map((id) => `road.step.${id}`),
      ...['address', 'site', 'company', 'fill', 'product', 'certificate', 'answer', 'newOrder', 'draft', 'confirm', 'open', 'write', 'print'].map((label) => `road.press.${label}`),
      'road.press.orderFirst',
      'road.press.printFirst',
      'road.two',
      'road.twoAdd',
      ...PLAN_PARTS.flatMap((part) => [`fill.part.${part}`, `fill.short.${part}`]),
      ...['addresses', 'numbers', 'sizes', 'departments', 'workCentres', 'stations', 'baskets', 'places', 'morningRun', 'shiftEnds', 'helpCalls', 'machines', 'cartons'].map((part) => `made.${part}`),
      ...['none', 'noSafety', 'safetyOff', 'some'].flatMap((state) => [`detail.helpCalls.${state}.fill`, `detail.helpCalls.${state}.notMine`]),
      ...EMPTY_SETUP.sizes!.missing.map((scale) => `size.${scale.code}`),
    ]
    expect(built.filter((key) => !has(key))).toEqual([])
    const papers = createTranslator('en', CATALOGUE.en['admin-documents']!)
    for (const kind of START_KINDS) expect(papers(`docs.kind.${kind}`), kind).not.toBe(`docs.kind.${kind}`)
  })

  it('each word of what the papers still need is a link of its own', () => {
    const View = designScreen.view as ComponentType<{ model: unknown }>
    const html = renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell']) }, createElement(View, { model: designScreen.cases.find((item) => item.id === 'two-companies')!.model })))
    expect(html).toMatch(/its papers still need/)
    expect(html).toMatch(/<a[^>]*field=address[^>]*>the address<\/a>/)
    expect(html).toMatch(/<a[^>]*field=reaOffice[^>]*>the company register \(REA\)<\/a>/)
  })

  it('the switch for packages: one press in the list, and the message takes it back', () => {
    const View = designScreen.view as ComponentType<{ model: unknown }>
    const draw = (locale: 'en' | 'it', id: string) => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(View, { model: designScreen.cases.find((item) => item.id === id)!.model })))
    expect(draw('en', 'after')).toContain('Off: no customer sees “Packages” in the portal')
    expect(draw('en', 'after')).toMatch(/<button[^>]*>.*?Switch on/)
    expect(draw('it', 'after')).toContain('Spento: nessun cliente vede “Pacchi” nel portale')
    expect(draw('en', 'packages-on')).toContain('The customers of Officina Demo can ask for a package now.')
    expect(draw('it', 'packages-on')).toContain('Annulla')
  })

  it('names a language in the language of the page', () => {
    const View = designScreen.view as ComponentType<{ model: unknown }>
    const draw = (locale: 'en' | 'it', id: string) => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(View, { model: designScreen.cases.find((item) => item.id === id)!.model })))
    expect(draw('en', 'after')).toMatch(/3 people at [^<]* read Urdu\. It comes on with the letter/)
    expect(draw('it', 'after')).toMatch(/leggono: urdu\. Si attiva con la lettera/)
    expect(draw('en', 'all-done-open')).toContain('The screens speak Italian, English, and Urdu')
  })

  it('no design case leaves a key on the screen', () => {
    const left = /\b(?:detail|point|state|act|fill|made|lists|size|departments|manage|refusal|docs)\.[a-z][a-zA-Z]*(?:\.[a-zA-Z_]+)*\b/
    const View = designScreen.view as ComponentType<{ model: unknown }>
    for (const locale of LOCALES) {
      for (const item of designScreen.cases) {
        const html = renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(View, { model: item.model })))
        expect(html.match(left)?.[0] ?? null, `${item.id} (${locale})`).toBeNull()
      }
    }
  })
})

describe('Settings while it is read', () => {
  const page = (readsFirst: boolean) => {
    const of = designScreen.cases.find((item) => item.id === 'checking')!.model
    return renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell']) }, createElement(designScreen.view as ComponentType<{ model: unknown }>, { model: { ...(of as object), readsFirst } })))
  }

  it('grey rows stand in the place of the cards, never an empty page; afterwards nothing is held', () => {
    expect(page(true)).toContain('<div class="fw-stand-still fw-still-group is-first"><span hidden="" class="fw-first-read"></span><div class="fw-set-cards">')
    expect(page(false)).not.toContain('fw-first-read')
  })

  it('the long list of what is missing opens by itself, but never over cards that are seen already', () => {
    expect(opensByItself({ missing: true, reading: false, late: false })).toBe(true)
    expect(opensByItself({ missing: true, reading: true, late: false })).toBe(false)
    expect(opensByItself({ missing: true, reading: false, late: true })).toBe(false)
    expect(opensByItself({ missing: false, reading: false, late: false })).toBe(false)
  })
})
