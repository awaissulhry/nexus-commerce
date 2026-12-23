import { describe, expect, it } from 'vitest'
import { FACTORY_PERMISSIONS } from '@nexus/factory-domain/auth/permissions/catalogue'
import { CATALOGUE } from '../../lib/i18n/messages'
import { OFFICE_PAGES } from '../../shell/nav/office-nav'
import { designScreen as paletteScreen } from '../../shell/palette/fixtures'
import { searchRecords } from './api'
import { designScreen } from './fixtures'
import { areaKey, canSearchSomething, chipKey, numbersOf, readTerms, resultHref, SEARCH_BAR, SEARCH_TYPES, SEARCH_VIEW_PERMISSIONS, searchPageHref, STATUS_CODES, statusKey, statusTone, termsQuery, typeKey } from './model'

const place = {
  built: OFFICE_PAGES,
  companies: [
    { id: '0190f0e2-1111-7000-8000-000000000001', code: 'DEMO' },
    { id: '0190f0e2-1111-7000-8000-000000000002', code: 'ESEMPIO' },
  ],
  company: 'DEMO',
}
const result = (over: Partial<Parameters<typeof resultHref>[0]> = {}) => ({ recordType: 'SalesOrder', recordId: 'r1', number: 'ORD-1', title: 'Demo', companyId: null, siteId: null, area: 'sales', ...over })

describe('where a result opens (B-W2a-32)', () => {
  it("opens a record on its own page in its company's Office, else the screen's", () => {
    expect(resultHref(result(), place)).toBe('/w/DEMO/sales/orders/r1')
    expect(resultHref(result({ companyId: '0190f0e2-1111-7000-8000-000000000002' }), place)).toBe('/w/ESEMPIO/sales/orders/r1')
    expect(resultHref(result({ companyId: '0190f0e2-9999-7000-8000-000000000009' }), place)).toBe('/w/DEMO/sales/orders/r1')
  })

  it('opens a supplier on the buying side, a customer on the sales side', () => {
    expect(resultHref(result({ recordType: 'Party', area: 'purchasing' }), place)).toBe('/w/DEMO/purchasing/suppliers/r1')
    expect(resultHref(result({ recordType: 'Party', area: 'sales' }), place)).toBe('/w/DEMO/sales/customers/r1')
  })

  // B-W2b-274: a point of measure and a grade rule (B-W2b-224's indexers) open in their dialog on Sizes & measurements.
  it('opens a point of measure and a grade rule on their Sizes & measurements view', () => {
    expect(resultHref(result({ recordType: 'PointOfMeasure', area: 'products' }), place)).toBe('/w/DEMO/products/sizes?view=poms&open=r1')
    expect(resultHref(result({ recordType: 'GradeRule', area: 'products' }), place)).toBe('/w/DEMO/products/sizes?view=rules&open=r1')
    expect(SEARCH_TYPES).toEqual(expect.arrayContaining(['PointOfMeasure', 'GradeRule']))
  })

  // B-W2b-361: a product-safety report (B-W2b-351's indexer) is a search type with its words, and opens its page (B-W2b-357).
  it('opens a product-safety report on its page under the register, said as a report, never "Record"', () => {
    expect(resultHref(result({ recordType: 'ProductSafetyReport', area: 'sales' }), place)).toBe('/w/DEMO/compliance/register/accidents/reports/r1')
    expect(SEARCH_TYPES).toContain('ProductSafetyReport')
    expect(typeKey('ProductSafetyReport')).toBe('type.ProductSafetyReport')
    expect(SEARCH_VIEW_PERMISSIONS).toContain('sales.safety.view')
    expect(statusKey('ASSESSING')).not.toBeNull()
  })

  // B-W2b-383: a transfer between sites (its new indexer) is a search type with its words and statuses, and opens its page.
  it('opens a transfer on its page under Warehouse › Transfers, said as a transfer, with its statuses in words', () => {
    expect(resultHref(result({ recordType: 'TransferOrder', area: 'warehouse' }), place)).toBe('/w/DEMO/warehouse/transfers/r1')
    expect(typeKey('TransferOrder')).toBe('type.TransferOrder')
    expect(chipKey('TransferOrder')).toBe('chip.TransferOrder')
    for (const status of ['DRAFT', 'SHIPPED', 'PARTLY_RECEIVED', 'RECEIVED', 'CANCELLED']) expect(statusKey(status), status).not.toBeNull()
    expect(SEARCH_VIEW_PERMISSIONS).toContain('inventory.stock.view')
  })

  // B-TH-261 follow-up (B-TH-040's indexer, #1545): a catalogue order a customer sent from its portal is a search type with its words and
  // statuses, and opens beside the Incoming list with its thread (never "Record", never its panels).
  it('opens a catalogue order beside Sales › Incoming, said as a catalogue order, with its statuses in words', () => {
    expect(SEARCH_TYPES).toContain('PortalOrderRequest')
    expect(resultHref(result({ recordType: 'PortalOrderRequest', area: 'sales' }), place)).toBe('/w/DEMO/sales/incoming?tile=ALL&kind=CATALOGUE_ORDER&catalogue=r1')
    expect(typeKey('PortalOrderRequest')).toBe('type.PortalOrderRequest')
    expect(chipKey('PortalOrderRequest')).toBe('chip.PortalOrderRequest')
    for (const status of ['SENT', 'ACCEPTED', 'REFUSED', 'WITHDRAWN']) expect(statusKey(status), status).not.toBeNull()
    expect(statusTone('REFUSED')).toBe('danger')
    expect(SEARCH_VIEW_PERMISSIONS).toContain('orders.view')
    for (const locale of ['it', 'en'] as const) {
      expect(CATALOGUE[locale].search!['type.PortalOrderRequest'], locale).toBeTruthy()
      expect(CATALOGUE[locale].search!['status.REFUSED'], locale).toBeTruthy()
    }
  })

  it('opens a record type without a page of its own in its panels', () => {
    expect(resultHref(result({ recordType: 'Gizmo', number: 'GZ-1' }), place)).toBe('/w/DEMO/records/Gizmo/r1?label=GZ-1')
  })

  it('keeps the terms in the address', () => {
    expect(readTerms(new URLSearchParams('q=pista&type=SalesOrder'))).toEqual({ q: 'pista', type: 'SalesOrder', f: '' })
    expect(readTerms(new URLSearchParams('type=sales order'))).toEqual({ q: '', type: null, f: '' })
    expect(termsQuery({ q: ' pista ', type: null })).toBe('?q=pista')
    expect(termsQuery({ q: '', type: null })).toBe('')
    expect(searchPageHref('DEMO', 'ORD 42', 'SalesOrder')).toBe('/w/DEMO/search?q=ORD+42&type=SalesOrder')
  })

  it('N33: one record type is the chip and the bar; several are the bar; both reach the API as one term', async () => {
    const chip = readTerms(new URLSearchParams('q=pista&type=SalesOrder&f=status:READY'))
    expect(SEARCH_BAR.term(chip)).toBe('status:READY;type:SalesOrder')
    const several = { ...chip, ...SEARCH_BAR.change(chip, 'type:SalesOrder,Quote;status:READY') }
    expect(termsQuery(several)).toBe('?q=pista&f=type%3ASalesOrder%2CQuote%3Bstatus%3AREADY')
    expect(termsQuery({ ...several, ...SEARCH_BAR.change(several, 'type:Quote') })).toBe('?q=pista&type=Quote')
    const asked: unknown[] = []
    await searchRecords({ get: async (_path: string, options: { query: unknown }) => asked.push(options.query) } as never, { q: 'pista', f: SEARCH_BAR.term(chip), limit: 50 })
    expect(asked).toEqual([{ q: 'pista', type: undefined, f: 'status:READY;type:SalesOrder', limit: 50, offset: undefined }])
  })

  it('copies the numbers of the selected rows in the order shown, skipping rows without one', () => {
    const rows = [
      { recordId: 'a', number: 'ORD-1' },
      { recordId: 'b', number: null },
      { recordId: 'c', number: 'FT-9' },
    ]
    expect(numbersOf(rows, ['c', 'b', 'a'])).toEqual(['ORD-1', 'FT-9'])
  })

  it('knows who has something to search', () => {
    for (const permission of SEARCH_VIEW_PERMISSIONS) expect(FACTORY_PERMISSIONS.isDeclared(permission), permission).toBe(true)
    expect(canSearchSomething(['orders.view'])).toBe(true)
    expect(canSearchSomething(['users.view', 'home.view'])).toBe(false)
  })
})

describe('the words a result is said with, in Italian and English', () => {
  for (const locale of ['it', 'en'] as const) {
    it(`${locale}: every indexed type, chip and status has words; another type is "Record"`, () => {
      const search = CATALOGUE[locale].search!
      const shell = CATALOGUE[locale].shell!
      for (const type of [...SEARCH_TYPES, 'Gizmo']) {
        expect(search[typeKey(type)], type).toBeTruthy()
        expect(search[chipKey(type)], type).toBeTruthy()
      }
      for (const code of STATUS_CODES) expect(search[statusKey(code)!], code).toBeTruthy()
      expect(statusKey('TELEPORTED')).toBeNull()
      for (const area of ['sales', 'products', 'purchasing', 'warehouse', 'production', 'finance']) expect(shell[areaKey(area)!.replace('shell:', '')], area).toBeTruthy()
      expect(areaKey('nowhere')).toBeNull()
    })
  }

  it('draws statuses in tones', () => {
    expect(statusTone('ON_HOLD')).toBe('warning')
    expect(statusTone('CANCELLED')).toBe('danger')
    expect(statusTone('SHIPPED')).toBe('success')
    expect(statusTone('DRAFT')).toBe('neutral')
    expect(statusTone(null)).toBe('neutral')
  })
})

describe('design cases (SCR-248, SCR-004)', () => {
  it('covers every state of the results page and the records of the palette', () => {
    expect(designScreen.screen).toBe('SCR-248')
    expect(designScreen.cases.map((entry) => entry.model.state)).toEqual(expect.arrayContaining(['ready', 'start', 'loading', 'slow', 'error', 'noAccess']))
    expect(designScreen.cases.some((entry) => entry.model.state === 'ready' && entry.model.rows.length === 0)).toBe(true)
    expect(paletteScreen.cases.map((entry) => entry.model.records?.state ?? 'none')).toEqual(expect.arrayContaining(['ready', 'loading', 'slow', 'error', 'none']))
  })

  it('holds made-up data only, never money', () => {
    const cases = [designScreen.cases, paletteScreen.cases]
    expect(JSON.stringify(cases)).not.toMatch(/€|EUR\b|\bamount\b/i)
    // The palette also finds the menu's pages and the rules: "Price lists" there is the name of a page, no money. Nothing else says such a word.
    const withoutMenu = JSON.stringify(cases, (key, value: unknown) => (key === 'pages' || key === 'finds' ? undefined : value))
    expect(withoutMenu).not.toMatch(/price|cost/i)
  })
})
