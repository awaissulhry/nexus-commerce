import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { portalBackOf } from '../../portal/shell/back'
import { portalNavFor } from '../../portal/shell/nav/portal-nav'
import { backPlaceOf } from './back'
import { placeNameOf, rememberPlaceName } from './place-names'

/**
 * owr-b-59 (FINISH row 2; P ui.js:306-311 `backWord`) — Back's word names the place: an order's number, a customer's name, a menu
 * page's label ("‹ Teams", "‹ Our warehouses"); the pages name themselves as they open, per tab.
 */
class MemoryStorage {
  private readonly rows = new Map<string, string>()
  getItem(key: string) { return this.rows.get(key) ?? null }
  setItem(key: string, value: string) { this.rows.set(key, value) }
}

beforeEach(() => vi.stubGlobal('window', { sessionStorage: new MemoryStorage() }))
afterEach(() => vi.unstubAllGlobals())

describe('owr-b-59: the names pages give themselves (per tab)', () => {
  it('kept by address without its query; the newest name wins; another address has none', () => {
    rememberPlaceName('/w/A/sales/orders/o1?tab=lines', 'SEED-SO-0100')
    expect(placeNameOf('/w/A/sales/orders/o1?tab=files')).toBe('SEED-SO-0100')
    rememberPlaceName('/w/A/sales/orders/o1', 'SEED-SO-0100-B')
    expect(placeNameOf('/w/A/sales/orders/o1')).toBe('SEED-SO-0100-B')
    expect(placeNameOf('/w/A/sales/orders/o2')).toBeNull()
    rememberPlaceName('/w/A/x', '   ')
    expect(placeNameOf('/w/A/x')).toBeNull()
  })

  it('a WEAK name (the shell\'s list label) never covers the record\'s own name; it names a record that named itself not', () => {
    rememberPlaceName('/w/A/sales/orders/o1', 'SEED-SO-0100')
    rememberPlaceName('/w/A/sales/orders/o1', 'Orders', true)
    expect(placeNameOf('/w/A/sales/orders/o1')).toBe('SEED-SO-0100')
    rememberPlaceName('/w/A/products/materials/m1', 'Materials', true)
    expect(placeNameOf('/w/A/products/materials/m1')).toBe('Materials')
  })

  it('keeps the newest 100 only', () => {
    for (let index = 0; index < 105; index++) rememberPlaceName(`/w/A/p/${index}`, `P${index}`)
    expect(placeNameOf('/w/A/p/0')).toBeNull()
    expect(placeNameOf('/w/A/p/104')).toBe('P104')
  })

  it('no storage (the server): nothing kept, nothing thrown', () => {
    vi.stubGlobal('window', undefined)
    expect(() => rememberPlaceName('/w/A/x', 'X')).not.toThrow()
    expect(placeNameOf('/w/A/x')).toBeNull()
  })
})

describe('owr-b-59: Back says the place\'s own name', () => {
  it('the portal: "Your order 14" before the menu\'s word or "Back"', () => {
    const P = '/p/c1'
    const nav = portalNavFor({ can: () => true, kinds: ['CUSTOMER'], everyPage: true })
    const place = backPlaceOf([`${P}/orders/o2?tab=files`], { prefix: P, here: `${P}/catalogue/s1` })!
    expect(portalBackOf({ href: `${P}/catalogue`, label: 'Catalogue' }, { ...place, name: 'Your order 14' }, { prefix: P, nav, word: 'Back' })).toEqual({ href: `${P}/orders/o2?tab=files`, label: 'Your order 14' })
  })

  it('the office: the words take the place\'s name before its kind\'s word; the pages and shells name themselves (pins)', () => {
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
    expect(read('./back-words.ts')).toContain('place.name ?? words(`backTo.${place.kind}`)')
    expect(read('./use-back.ts')).toContain('const named = place && !place.name ? placeNameOf(place.href) : null')
    expect(read('../../areas/sales/orders/record/view/OrderRecordView.tsx')).toContain('useRememberPlace(recordHref, order.number)')
    expect(read('../../areas/parties/_shared/view/PartyRecordView.tsx')).toContain("useRememberPlace(side === 'customers' ? recordHref(model.prefix, config, party.id) : null, partyName(party))")
    expect(read('../../portal/customer/orders/OrderPage.tsx')).toContain('useRememberPlace(record ? recordHref(frame.prefix, record.order.id) : null, record ? orderNameOf(record.order, locale, t) : null)')
    expect(read('../../shell/office/view/OfficeShellView.tsx')).toContain('useRememberPlace(place?.item ? fullPath : null, place?.item?.label, menuPage === null)')
    expect(read('../../portal/shell/view/PortalShellView.tsx')).toContain('menuWord ?? listWord, menuWord === null)')
  })
})
