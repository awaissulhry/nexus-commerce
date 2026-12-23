import { describe, expect, it } from 'vitest'
import { destinationClassOf, euLawHolds, homeCountryOf, ownCustomsRules } from '../customs/rules'
import { askable, askWords, papersNeeded, stopping, type NeedFacts, type PaperNeed } from './rules'

/** Which papers a shipment needs, who makes them, and from which country it leaves. Made-up data. */

const facts = (more: Partial<NeedFacts> = {}, customs: Partial<NeedFacts['customs']> = {}): NeedFacts => ({
  status: 'DRAFT',
  lawStops: true,
  note: { required: true, number: null },
  products: [],
  customs: { destination: 'DOMESTIC', by: 'AGENT', fromEu: true, invoice: false, postalForm: null, entry: null, ...customs },
  may: { note: true, law: false, customs: true, entry: true },
  ...more,
})
const gloves = { styleId: 'style-1', code: 'DEMO-GLV-01', name: 'Rider gloves', revision: 2, declaration: false, leaflet: true }
const said = (needs: readonly PaperNeed[]) => needs.map((need) => `${need.paper} ${need.state} ${need.by}${need.stops ? ' stops' : ''}${need.mine ? ' mine' : ''}`)

describe('the country a box leaves', () => {
  it('is the site’s own, else the sender on its papers, else the company’s — and then it is said that nobody said it', () => {
    expect(homeCountryOf({ address: { country: 'pk' }, sender: { country: 'IT' } })).toEqual({ country: 'PK', said: true, other: null })
    expect(homeCountryOf({ address: null, sender: { country: 'PK' } })).toEqual({ country: 'PK', said: true, other: null })
    expect(homeCountryOf({ address: { country: 'Pakistan' }, company: 'PK' })).toEqual({ country: 'PK', said: false, other: null })
    expect(homeCountryOf({ company: 'IT' })).toEqual({ country: 'IT', said: false, other: null })
    // A site is made with Italy: where the company stands elsewhere, both are said and the site's is taken.
    expect(homeCountryOf({ address: { country: 'IT' }, company: 'PK' })).toEqual({ country: 'IT', said: true, other: 'PK' })
    expect(homeCountryOf({ address: { country: 'PK' }, company: 'IT' })).toEqual({ country: 'PK', said: true, other: null })
  })
  it('the law on protective clothing holds in the EU and beside it, not further', () => {
    expect(['IT', 'DE', 'NO', 'IS', 'LI', null, '??'].map((country) => euLawHolds(country))).toEqual([true, true, true, true, true, true, true])
    expect(['US', 'CH', 'GB', 'PK'].map((country) => euLawHolds(country))).toEqual([false, false, false, false])
  })
  it('Pakistan to Germany crosses a border; Italy to Germany does not; Pakistan to Italy does', () => {
    expect(destinationClassOf('DE', 'PK')).toBe('EXPORT')
    expect(destinationClassOf('IT', 'PK')).toBe('EXPORT')
    expect(destinationClassOf('PK', 'PK')).toBe('DOMESTIC')
    expect(destinationClassOf('DE', 'IT')).toBe('EU')
    expect(destinationClassOf('CH', 'IT')).toBe('EXPORT')
    expect(destinationClassOf('IT', 'IT', { postalCode: '23041', city: 'Livigno' })).toBe('EXPORT')
    expect(destinationClassOf('DE', 'IT')).toBe('EU')
  })
})

describe('the law of the product and the customs border are two questions', () => {
  // from, to, the place; where it goes for customs; whether the law on protective clothing holds; whether the agent is asked about the place.
  it.each([
    ['IT', 'IT', {}, 'DOMESTIC', true, false],
    ['IT', 'PK', {}, 'EXPORT', false, false],
    ['PK', 'IT', {}, 'EXPORT', true, false],
    ['PK', 'PK', {}, 'DOMESTIC', false, false],
    ['IT', 'NO', {}, 'EXPORT', true, false],
    ['IT', 'CH', {}, 'EXPORT', false, false],
    ['PK', 'NO', {}, 'EXPORT', true, false],
    ['IT', 'GB', { postalCode: 'BT1 1AA' }, 'EXPORT', true, true],
    ['IT', 'GB', { postalCode: 'SW1A 1AA' }, 'EXPORT', false, false],
    ['IT', 'SM', {}, 'EXPORT', false, true],
    ['IT', 'MC', {}, 'EU', true, true],
    ['IT', 'RE', {}, 'EXPORT', true, true],
    ['IT', 'GP', {}, 'EXPORT', true, true],
    ['IT', 'MQ', {}, 'EXPORT', true, true],
    ['IT', 'ES', { postalCode: '35001' }, 'EXPORT', true, true],
    ['IT', 'IT', { postalCode: '23041', city: 'Livigno' }, 'EXPORT', true, true],
  ] as const)('%s to %s %o', (from, to, place, border, law, agent) => {
    expect([destinationClassOf(to, from, place), euLawHolds(to, place), ownCustomsRules(to, place)]).toEqual([border, law, agent])
  })
  it('takes nobody’s home for granted', () => {
    expect([destinationClassOf('IT', null), destinationClassOf('IT', undefined), destinationClassOf('IT', '')]).toEqual([null, null, null])
  })
})

describe('before the packing', () => {
  it('the usual box needs its delivery note, and the packing makes it', () => {
    expect(said(papersNeeded(facts()))).toEqual(['NOTE AFTER PACKING mine'])
    expect(papersNeeded(facts({ note: { required: false, number: null } }))).toEqual([])
  })
  it('a paper of the law that is missing stops it, and is Quality’s: who may not make it asks', () => {
    const needs = papersNeeded(facts({ products: [gloves] }))
    expect(said(needs)).toEqual(['DECLARATION MISSING QUALITY stops', 'LEAFLET THERE QUALITY', 'NOTE AFTER PACKING mine'])
    expect(stopping(needs)).toBe(1)
    expect(needs.filter(askable).map((need) => need.product?.name)).toEqual(['Rider gloves'])
    expect(papersNeeded(facts({ products: [gloves], may: { note: true, law: true, customs: false, entry: false } }))[0]).toMatchObject({ mine: true, stops: true })
  })
})

describe('over a customs border', () => {
  it('outside the EU a paper of its law does not stop: it goes without it when a person says why', () => {
    const needs = papersNeeded(facts({ products: [gloves], lawStops: false }, { destination: 'EXPORT' }))
    expect(needs[0]).toMatchObject({ paper: 'DECLARATION', state: 'MISSING', stops: false, passable: true })
    expect(needs[1]).toMatchObject({ paper: 'LEAFLET', state: 'THERE', passable: false })
    expect(stopping(needs)).toBe(0)
    expect(papersNeeded(facts({ status: 'SHIPPED', products: [gloves], lawStops: false }))[0]!.passable).toBe(false)
  })
  it('our agent makes the customs papers: ours to give is the commercial invoice; nothing of it stops the box here', () => {
    const needs = papersNeeded(facts({}, { destination: 'EXPORT' }))
    expect(said(needs)).toEqual(['NOTE AFTER PACKING mine', 'CUSTOMS_INVOICE MISSING CUSTOMS mine', 'EXPORT_ENTRY AGENT AGENT'])
    expect(stopping(needs)).toBe(0)
  })
  it('we make them here: the postal form after the packing, and from the EU the export declaration', () => {
    const packed = facts({ status: 'PACKED', note: { required: true, number: 'DDT 7' } }, { destination: 'EXPORT', by: 'US', invoice: true })
    expect(said(papersNeeded(packed))).toEqual(['NOTE THERE PACKING', 'CUSTOMS_INVOICE THERE CUSTOMS', 'POSTAL_FORM MISSING CUSTOMS mine', 'EXPORT_ENTRY MISSING CUSTOMS mine'])
    expect(said(papersNeeded(facts({}, { destination: 'EXPORT', by: 'US' })))).toContain('POSTAL_FORM AFTER CUSTOMS')
    // Outside the EU the declaration is made in the country's own system, by the agent there.
    expect(said(papersNeeded(facts({}, { destination: 'EXPORT', by: 'US', fromEu: false })))).toContain('EXPORT_ENTRY AGENT AGENT')
  })
  it('there, with its number; and nothing stops what left', () => {
    const left = papersNeeded(facts({ status: 'SHIPPED', products: [gloves] }, { destination: 'EXPORT', by: 'US', postalForm: 'CN23', entry: { mrn: '26IT000000000000A1' } }))
    expect(left.find((need) => need.paper === 'POSTAL_FORM')).toMatchObject({ state: 'THERE', number: 'CN 23' })
    expect(left.find((need) => need.paper === 'EXPORT_ENTRY')).toMatchObject({ state: 'THERE', number: '26IT000000000000A1' })
    expect(stopping(left)).toBe(0)
  })
})

describe('the task of "Ask Quality…"', () => {
  it('says which paper, of what, for which box, in the asked person’s language', () => {
    expect(askWords('en', { paper: 'DECLARATION', product: 'Rider gloves', box: 'SH-1', customer: 'Demo Shop' })).toEqual({ title: 'Missing: EU declaration of conformity of Rider gloves', description: 'The shipment SH-1 to Demo Shop waits for this paper.' })
    expect(askWords('it-IT', { paper: 'LEAFLET', product: 'Guanti', box: 'SH-1', customer: 'Demo Shop' }).title).toBe('Manca: nota informativa per l’utente di Guanti')
  })
})
