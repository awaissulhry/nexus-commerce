import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { PRICED_ORDER_FILTERS } from '@nexus/factory-domain/views/filters/lists/finance'
import type { ApiClient } from '../../../lib/api/client'
import { catalogueFor, createTranslator } from '../../../lib/i18n/messages'
import { NS } from '../../../lib/prices-sheet/model'
import { DRAFT_21, OFFICE_PRICES, ORDER_14, ORDER_15 } from '../../../lib/prices-sheet/fixtures'
import { officeDoorOf, pressedCustomer, withCustomer } from '../agreed-prices/model'
import { readOfficeNotEqual, readOfficePrices, runOfficePricesAct } from './api'
import { AGREED_PATH, byOrderQuery, officeActsOf, officeOrderHref, PRICES_BAR, pricesAddressOf, pricesQueryOf } from './model'

/**
 * owr-s4-4 step 4.3 — Finance › Prices by customer: who opens it (Agreed prices' door: pricelists.view AND the price grain; Sam and Dina
 * shut, no read), the read's terms, our price typed on an ORDER line and "Back to the agreed price" through the office routes, the chips,
 * where each order opens, the page's words. Look rows P8–P15.
 */

const en = createTranslator('en', catalogueFor('en', NS, 'office'))
const SEED = { id: 'party-c1', code: 'SEED', name: 'Seed Racing' }

function recording(answer: unknown): { api: ApiClient; calls: Array<{ method: string; path: string; body: unknown; query: unknown }> } {
  const calls: Array<{ method: string; path: string; body: unknown; query: unknown }> = []
  const request = async (method: string, path: string, options?: { body?: unknown; query?: unknown }) => {
    calls.push({ method, path, body: options?.body, query: options?.query })
    return answer
  }
  const api = { request, get: (path: string, options?: { body?: unknown; query?: unknown }) => request('GET', path, options), post: (path: string, options?: { body?: unknown; query?: unknown }) => request('POST', path, options) } as unknown as ApiClient
  return { api, calls }
}

describe('owr-s4-4 4.3 — who opens Prices by customer', () => {
  it('Otto opens it and types our price; Sam (pricelists.view, no grain) and Dina are shut (P13)', () => {
    expect(officeDoorOf(['pricelists.view', 'pricelists.manage', 'money.price'])).toEqual({ open: true, may: { price: true, yes: false, ask: false } })
    expect(officeDoorOf(['pricelists.view', 'money.price']).may.price).toBe(false)
    expect(officeDoorOf(['pricelists.view', 'orders.view']).open).toBe(false)
    expect(officeDoorOf(['product.styles.view']).open).toBe(false)
  })

  it('the shut page makes no read: the door decides before the part that reads is mounted', () => {
    const source = readFileSync(new URL('./PricesByCustomerPage.tsx', import.meta.url), 'utf8')
    const door = source.slice(source.indexOf('function Door()'), source.indexOf('function Open('))
    expect(door).toContain('<PricesShut door="office" />')
    expect(door.indexOf('<PricesShut')).toBeLessThan(door.indexOf('<Open '))
    expect(door).not.toContain('readOfficePrices(')
    expect(source.slice(source.indexOf('function Open('))).toContain('readOfficePrices(api')
  })
})

describe('owr-s4-4 4.3 — the office routes (server A Shape)', () => {
  it('the read: GET /pricing/prices with the tab, the search and the filter bar (N33)', async () => {
    const { api, calls } = recording(OFFICE_PRICES)
    await readOfficePrices(api, { tab: 'neq', q: ' 0107 ', f: 'state:DRAFT' })
    await readOfficePrices(api, { tab: 'all', q: '', f: '' })
    expect(calls.map((call) => [call.method, call.path, call.query])).toEqual([
      ['GET', '/pricing/prices', { tab: 'neq', q: '0107', f: 'state:DRAFT' }],
      ['GET', '/pricing/prices', { tab: 'all', q: undefined, f: undefined }],
    ])
  })

  it('the ONE red count: GET /pricing/prices/not-equal (every customer reached, or one) → its number', async () => {
    const { api, calls } = recording({ notEqual: 5 })
    expect(await readOfficeNotEqual(api)).toBe(5)
    await readOfficeNotEqual(api, 'party-c1')
    expect(calls.map((call) => [call.path, call.query])).toEqual([
      ['/pricing/prices/not-equal', { partyId: undefined }],
      ['/pricing/prices/not-equal', { partyId: 'party-c1' }],
    ])
  })

  it('our price on an ORDER line: PUT /pricing/prices/lines/:lineId at the line’s own version (factory.version); Back: POST …/back (P9, P10)', async () => {
    const order = ORDER_15('SEED-SO-0110', SEED)
    const line = order.lines[0]!
    const { api, calls } = recording({ line })
    expect(await runOfficePricesAct(api, { kind: 'ours', order, line, price: '500.00' })).toBe(1)
    expect(await runOfficePricesAct(api, { kind: 'back', order, line })).toBe(1)
    // A price of 0 goes with its words.
    expect(await runOfficePricesAct(api, { kind: 'ours', order, line, price: '0', freeReason: 'Made-up: a gift' })).toBe(1)
    expect(calls.map((call) => [call.method, call.path, call.body])).toEqual([
      ['PUT', '/pricing/prices/lines/j1', { orderId: 'so-0110', price: '500.00', version: 3 }],
      ['POST', '/pricing/prices/lines/j1/back', { orderId: 'so-0110', version: 3 }],
      ['PUT', '/pricing/prices/lines/j1', { orderId: 'so-0110', price: '0', version: 3, freeReason: 'Made-up: a gift' }],
    ])
  })

  it('only the customer changes its own price: the office never writes it, nor takes the factory price (no call made)', async () => {
    const order = ORDER_14('SEED-SO-0107', SEED)
    const { api, calls } = recording({})
    await expect(runOfficePricesAct(api, { kind: 'own', order, line: order.lines[1]!, price: '520.00' })).rejects.toThrow()
    await expect(runOfficePricesAct(api, { kind: 'take', lines: [], scope: 'bulk' })).rejects.toThrow()
    expect(calls).toEqual([])
  })
})

describe('owr-s4-4 4.3 — chips, doors, words', () => {
  it('an order opens its page, a draft or a sent order today’s request page (not Incoming)', () => {
    expect(officeOrderHref('/w/ACME', ORDER_14('x', SEED))).toBe('/w/ACME/sales/orders/so-0107')
    expect(officeOrderHref('/w/ACME', DRAFT_21('x', SEED))).toBe('/w/ACME/sales/orders/new?draft=req-21')
    expect(officeOrderHref('/w/ACME', DRAFT_21('x', SEED), 'confirm')).toBe('/w/ACME/sales/orders/new?draft=req-21&confirm=1')
    expect(AGREED_PATH).toBe('/finance/agreed-prices')
  })

  // owr-s4-23 (moved pins, prototype js/sheet.js:127 the draft's bin `maySell()`): the rights now say `deleteDraft` too — orders.manage, as
  // Confirm (S2's office sheet `may.deleteDraft`; today's office delete officeDiscard asks the same right)
  it('the act column’s right in the office: Confirm with orders.manage (S2’s office sheet); never the customer’s acts', () => {
    expect(officeActsOf(['orders.manage', 'pricelists.view'])).toEqual({ send: false, confirm: true, withdraw: false, askCancel: false, deleteDraft: true })
    expect(officeActsOf(['pricelists.view'])).toEqual({ send: false, confirm: false, withdraw: false, askCancel: false, deleteDraft: false })
  })

  it('the office words: the note, "The customer’s own total", the window’s words, the lock sentence (P8, P12)', () => {
    expect(en('note.body.office')).toBe('A price fills itself from the prices agreed for the year. You can type another price for one line; the sheet marks it “by hand”.')
    expect(en('note.agreed', { year: 2027 })).toBe('Agreed prices 2027')
    expect(en('kpi.own.office')).toBe('The customer’s own total')
    expect(en('win.own.office')).toBe('The customer’s price')
    expect(en('win.factory.office')).toBe('Our price')
    expect(en('win.ask.office')).toBe('Write to the customer')
    expect(en('win.line.office')).toBe('Only the customer changes its own price. You can change ours in the sheet, or write to the customer.')
    expect(en('foot.lock.office')).toBe('A draft can be deleted. After Confirm the customer’s changes wait for your yes.')
  })

  it('N33: a tab and one price state of the bar say the same; several states look in every tab', () => {
    const address = pricesAddressOf(new URLSearchParams('tab=neq&f=state:DRAFT'))
    expect(address).toEqual({ tab: 'neq', f: 'state:DRAFT' })
    expect(PRICES_BAR.term(address)).toBe('state:DRAFT;price:neq')
    expect(pricesQueryOf({ ...address, ...PRICES_BAR.change(address, 'state:DRAFT;price:neq,open') })).toBe('?f=state%3ADRAFT%3Bprice%3Aneq%2Copen')
    expect(pricesQueryOf({ ...address, ...PRICES_BAR.view({ tab: 'all', f: 'price:neq,open' }, 'eq') })).toBe('?tab=eq')
    expect(pricesQueryOf({ ...address, ...PRICES_BAR.change(address, '') })).toBe('')
    expect(pricesAddressOf(new URLSearchParams('tab=nope'))).toEqual({ tab: 'all', f: '' })
  })

  it('N33: a customer button writes the bar’s own term, so the tab and the other fields stay', () => {
    const id = '11111111-1111-4111-8111-111111111111'
    const address = pricesAddressOf(new URLSearchParams('tab=neq&f=state:DRAFT'))
    const pressed = { ...address, ...PRICES_BAR.change(address, withCustomer(PRICES_BAR.term(address), id)) }
    expect(pressed.tab).toBe('neq')
    expect(pressedCustomer({ spec: PRICED_ORDER_FILTERS, term: PRICES_BAR.term(pressed) })).toBe(id)
    const all = { ...pressed, ...PRICES_BAR.change(pressed, withCustomer(PRICES_BAR.term(pressed), null)) }
    expect(all).toEqual(address)
  })

  it('the page order: order by order, the tabs of Prices, the filter bar, the customer buttons, then the sheet; live on every price change', () => {
    const source = readFileSync(new URL('./PricesByCustomerPage.tsx', import.meta.url), 'utf8')
    const open = source.slice(source.indexOf('function Open('))
    expect(open.indexOf('<ListFilterBar')).toBeLessThan(open.indexOf('<BarCustomers filter={bar} />'))
    expect(open.indexOf('<BarCustomers')).toBeLessThan(open.indexOf('<PricesSheet'))
    expect(open.indexOf('<PricesTop tab="agree" />')).toBeLessThan(open.indexOf('<ListFilterBar'))
    expect(byOrderQuery('')).toBe('?view=orders')
    expect(byOrderQuery('?tab=neq&f=x')).toBe('?view=orders&tab=neq&f=x')
    expect(open).toContain('useLiveBus({ onChange: (change) => prices.onLive(change.type), onReconnect: prices.onReconnect })')
    expect(open).toContain('mayTake={false}')
  })
})

describe('owr-s4-10 — the page head (P13)', () => {
  it('open or shut, the page draws its own head "Prices" — Sam\'s shut page never reads the bare area "Finance"', () => {
    const source = readFileSync(new URL('./PricesByCustomerPage.tsx', import.meta.url), 'utf8')
    const door = source.slice(source.indexOf('function Door()'), source.indexOf('function Open('))
    expect(door.split("<FinancePageHead title={t('page.title')} />").length - 1).toBe(2)
    expect(door.indexOf('<FinancePageHead')).toBeLessThan(door.indexOf('<PricesShut'))
  })
})

// owr-s4-23 — the draft row's bin in the office (prototype js/sheet.js:127 `o.life === 'draft' && (… || maySell()) ? ibtn('modal',
// 'bindraft|' + o.id, 'trash', 'Delete this draft (it was never sent)', 'ghost')`): today's office delete of a draft — S2's office sheet
// `discardDraft` (`DELETE /sales/order-requests/:id`, officeDiscard: orders.manage over the draft's customer; a draft the customer started
// is held with the server's words) — reused; no new command, no new right.
describe('owr-s4-23 — the draft’s bin in the office: S2’s office delete, reused', () => {
  const source = readFileSync(new URL('./api.ts', import.meta.url), 'utf8')
  const s2 = readFileSync(new URL('../../sales/orders/list/office-sheet/api.ts', import.meta.url), 'utf8')
  const draft = DRAFT_21('', SEED) // never sent: no number

  // owr-s2-ov1a (pin moved): S2's office call goes through the office discard's POST door, the version in its body (no override here).
  it('Delete the draft: POST /sales/order-requests/:id/discard at the draft’s own version (S2’s office call), one draft', async () => {
    const { api, calls } = recording({ discarded: true })
    expect(await runOfficePricesAct(api, { kind: 'deleteDraft', order: draft })).toBe(1)
    expect(calls).toEqual([{ method: 'POST', path: '/sales/order-requests/req-21/discard', body: { version: 4 }, query: undefined }])
  })

  it('never a sent request nor an order (no call made)', async () => {
    const { api, calls } = recording({ discarded: true })
    await expect(runOfficePricesAct(api, { kind: 'deleteDraft', order: { ...draft, kind: 'SENT', life: 'SENT' } })).rejects.toThrow()
    await expect(runOfficePricesAct(api, { kind: 'deleteDraft', order: ORDER_15('SEED-SO-0110', SEED) })).rejects.toThrow()
    expect(calls).toEqual([])
  })

  it('S2’s call imported, never copied: the office sheet’s own "Delete this draft" call; no DELETE written here', () => {
    expect(source).toContain("import { discardDraft } from '../../sales/orders/list/office-sheet/api'")
    expect(source).toContain('await discardDraft(api, act.order.id, act.order.version)')
    expect(source).not.toContain("'DELETE'")
    expect(s2).toContain('export function discardDraft(api: ApiClient, requestId: string, version: number')
    // owr-s2-ov1a (pin moved): S2's call goes through the office discard's POST door (it may carry an override; this sheet sends none).
    expect(s2).toContain("api.post(`/sales/order-requests/${encodeURIComponent(requestId)}/discard`")
  })

  it('after the delete the sheet reads again (the row goes, the counts follow)', () => {
    const page = readFileSync(new URL('./PricesByCustomerPage.tsx', import.meta.url), 'utf8')
    expect(page).toMatch(/const count = await runOfficePricesAct\(api, act\)\n\s+load\(false\)\n\s+return \{ ok: true, count \}/)
  })
})
