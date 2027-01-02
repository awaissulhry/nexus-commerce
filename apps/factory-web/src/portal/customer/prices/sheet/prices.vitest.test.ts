import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../../lib/api/client'
import { catalogueFor, createTranslator } from '../../../../lib/i18n/messages'
import { NS, readsOnly } from '../../../../lib/prices-sheet/model'
import { DRAFT_21, ORDER_14, PORTAL_PRICES } from '../../../../lib/prices-sheet/fixtures'
import { portalDoorOf } from '../agreed/model'
import { OwnPriceClearOnOrder, readPortalNotEqual, readPortalPrices, runPortalPricesAct } from './api'
import { AGREED_PATH } from '../band'
import { mayTakeOf, portalActsOf, portalOrderHref, PORTAL_PRICES_BAR, pricesAddressOf, pricesQueryOf } from './model'

/**
 * owr-s4-4 step 4.2 — the customer's Orders › Prices: Bianca (Buyer) types her own prices and takes the factory price; Fiona (Finance)
 * reads; Dario (Designer) is shut and nothing is read. The own price goes through today's writer of its kind (DRAFT line, SENT D6, ORDER
 * brand prices); the factory price is never written from the portal. Look rows P1–P7, P13, P15.
 */

const en = createTranslator('en', catalogueFor('en', NS, 'outside'))
const it_ = createTranslator('it', catalogueFor('it', NS, 'outside'))

function recording(answer: unknown): { api: ApiClient; calls: Array<{ method: string; path: string; body: unknown; query: unknown }> } {
  const calls: Array<{ method: string; path: string; body: unknown; query: unknown }> = []
  const request = async (method: string, path: string, options?: { body?: unknown; query?: unknown }) => {
    calls.push({ method, path, body: options?.body, query: options?.query })
    return answer
  }
  const api = { request, get: (path: string, options?: { body?: unknown; query?: unknown }) => request('GET', path, options), post: (path: string, options?: { body?: unknown; query?: unknown }) => request('POST', path, options) } as unknown as ApiClient
  return { api, calls }
}

const order14 = ORDER_14('Your order 14', null)
const draft = DRAFT_21('', null) // owr-s4-10: the portal's draft carries no number (the sheet says "Draft")

describe('owr-s4-4 4.2 — who opens Orders › Prices and who takes the factory price', () => {
  it('a role that sees prices opens it; Dario is shut; unknown access waits (P13)', () => {
    expect(portalDoorOf(['portal.salesOrders.view', 'portal.salesOrders.ask'], true)).toBe('open')
    expect(portalDoorOf(['portal.salesOrders.view'], false)).toBe('shut')
    expect(portalDoorOf(['portal.salesOrders.view'], null)).toBe('wait')
    expect(mayTakeOf(['portal.salesOrders.view', 'portal.salesOrders.ask'])).toBe(true)
    expect(mayTakeOf(['portal.salesOrders.view', 'portal.payments.view'])).toBe(false)
  })

  it('the shut and waiting pages read nothing; the read is in the open page only', () => {
    const source = readFileSync(new URL('./PricesPage.tsx', import.meta.url), 'utf8')
    expect(source.slice(source.indexOf('function Door()'), source.indexOf('function Open()'))).not.toContain('readPortalPrices(')
    expect(source.slice(source.indexOf('function Open()'))).toContain('readPortalPrices(api')
  })
})

describe('owr-s4-4 4.2 — the portal routes', () => {
  it('the read: GET /portal/pricing/prices with the tab and the search', async () => {
    const { api, calls } = recording(PORTAL_PRICES)
    await readPortalPrices(api, { tab: 'eq', q: 'suits' })
    expect(calls[0]).toEqual({ method: 'GET', path: '/portal/pricing/prices', body: undefined, query: { tab: 'eq', q: 'suits' } })
  })

  it('N33 F1: the read carries the filter bar’s term (none: no `f` at all)', async () => {
    const { api, calls } = recording(PORTAL_PRICES)
    await readPortalPrices(api, { tab: 'all', q: '', f: 'state:DRAFT;material:NONE' })
    await readPortalPrices(api, { tab: 'all', q: '', f: '' })
    expect(calls[0]!.query).toEqual({ tab: 'all', q: undefined, f: 'state:DRAFT;material:NONE' })
    expect(Object.entries(calls[1]!.query as Record<string, unknown>).filter(([, value]) => value !== undefined)).toEqual([['tab', 'all']])
  })

  it('the ONE red count: GET /portal/pricing/prices/not-equal → its number (owr-s4-2 notEqualCount)', async () => {
    const { api, calls } = recording({ notEqual: 3 })
    expect(await readPortalNotEqual(api)).toBe(3)
    expect(calls[0]).toMatchObject({ method: 'GET', path: '/portal/pricing/prices/not-equal' })
  })

  it('the own price by the line’s kind: DRAFT → the draft line at the DRAFT’s version; SENT → …/prices/own (D6); ORDER → the order’s brand prices', async () => {
    const { api, calls } = recording({ line: draft.lines[0] })
    await runPortalPricesAct(api, { kind: 'own', order: draft, line: draft.lines[0]!, price: '45.00' })
    await runPortalPricesAct(api, { kind: 'own', order: { ...draft, kind: 'SENT' }, line: draft.lines[0]!, price: '44.00' })
    await runPortalPricesAct(api, { kind: 'own', order: order14, line: order14.lines[1]!, price: '520.00' })
    expect(calls.map((call) => [call.method, call.path, call.body])).toEqual([
      ['PUT', '/portal/order-requests/req-21/lines/d1', { version: 4, brandUnitPrice: '45.00' }],
      ['PUT', '/portal/pricing/prices/own', { requestId: 'req-21', lineId: 'd1', price: '44.00', version: 1 }],
      ['PUT', '/portal/sales-orders/so-0107/brand-prices', { currency: 'EUR', rows: [{ lineId: 'l2', unitPrice: '520.00', version: 1 }], remove: [] }],
    ])
  })

  it('a first own price on an ORDER line carries no row version (the customer gave none before)', async () => {
    const { api, calls } = recording({})
    const line = { ...order14.lines[2]!, own: { ...order14.lines[2]!.own, version: null } }
    await runPortalPricesAct(api, { kind: 'own', order: order14, line, price: '500.00' })
    expect(calls[0]!.body).toEqual({ currency: 'EUR', rows: [{ lineId: 'l3', unitPrice: '500.00' }], remove: [] })
  })

  it('an order line’s own price is changed, never emptied from the sheet (the typed text stays: no call)', async () => {
    const { api, calls } = recording({})
    await expect(runPortalPricesAct(api, { kind: 'own', order: order14, line: order14.lines[1]!, price: null })).rejects.toBeInstanceOf(OwnPriceClearOnOrder)
    expect(calls).toEqual([])
  })

  it('Take the factory price: POST …/take-factory with each line’s kind, order, line and version; its count = taken (P3, P5)', async () => {
    const { api, calls } = recording({ taken: 2 })
    const taken = await runPortalPricesAct(api, { kind: 'take', lines: [{ order: order14, line: order14.lines[1]! }, { order: draft, line: draft.lines[0]! }], scope: 'bulk' })
    expect(taken).toBe(2)
    expect(calls[0]).toMatchObject({
      method: 'POST',
      path: '/portal/pricing/prices/take-factory',
      body: { lines: [{ kind: 'ORDER', orderId: 'so-0107', lineId: 'l2', version: 1 }, { kind: 'DRAFT', orderId: 'req-21', lineId: 'd1', version: 1 }] },
    })
  })

  it('money wall: the customer never types the factory price nor puts the agreed price back (no call made)', async () => {
    const { api, calls } = recording({})
    await expect(runPortalPricesAct(api, { kind: 'ours', order: order14, line: order14.lines[1]!, price: '1.00' })).rejects.toThrow()
    await expect(runPortalPricesAct(api, { kind: 'back', order: order14, line: order14.lines[1]! })).rejects.toThrow()
    expect(calls).toEqual([])
    expect(readFileSync(new URL('./api.ts', import.meta.url), 'utf8')).not.toContain('/pricing/prices/lines')
  })
})

describe('owr-s4-4 4.2 — doors and words (voi in Italian)', () => {
  it('a draft and a sent order open on their request page (Send… and Withdraw live there), an order on its page (Ask to cancel)', () => {
    expect(portalOrderHref('/p/SEED', draft)).toBe('/p/SEED/orders/requests/req-21')
    expect(portalOrderHref('/p/SEED', { kind: 'SENT', id: 'req-22' })).toBe('/p/SEED/orders/requests/req-22')
    expect(portalOrderHref('/p/SEED', order14)).toBe('/p/SEED/orders/so-0107')
    expect(AGREED_PATH).toBe('/agreed-prices')
  })

  // owr-s4-23 (moved pins, prototype js/sheet.js:127 the draft's bin): the rights now say `deleteDraft` too — false for each reader here (none
  // holds portal.orderDrafts.edit); the bin's own right is pinned in the owr-s4-23 describe below
  it('the act column’s rights: Send… and Withdraw with portal.orderRequests.manage (never in a preview), Ask to cancel with the answer right', () => {
    // owr-s4-35: + addToDraft (the DRAFT row's "+", a draft keeper) — none of these keeps drafts
    expect(portalActsOf(['portal.orderRequests.manage', 'portal.salesOrders.ask'], false)).toEqual({ send: true, confirm: false, withdraw: true, askCancel: true, deleteDraft: false, addToDraft: false })
    expect(portalActsOf(['portal.orderRequests.manage', 'portal.salesOrders.ask'], true)).toEqual({ send: false, confirm: false, withdraw: false, askCancel: false, deleteDraft: false, addToDraft: false })
    expect(portalActsOf(['portal.salesOrders.view'], false)).toEqual({ send: false, confirm: false, withdraw: false, askCancel: false, deleteDraft: false, addToDraft: false })
    expect(portalActsOf(['portal.orderDrafts.edit'], false)).toMatchObject({ deleteDraft: true, addToDraft: true })
  })

  it('the portal words: the note, the KPIs, the window (P1, P3)', () => {
    expect(en('note.title')).toBe('Only people who may see prices open this page.')
    expect(en('note.body.portal')).toBe('A factory price comes from the prices you agreed for the year. You type your own prices; the factory prices are read only.')
    expect(en('kpi.official')).toBe('Official total — only the factory changes it')
    expect(en('win.take', { price: '€ 520' })).toBe('Take the factory price (€ 520)')
    expect(en('win.line.portal')).toBe('You cannot change the factory price. You can take it, or ask the factory.')
    expect(en('foot.lock.portal')).toBe('A draft can be deleted. A sent order cannot: after Confirm a change is an ask to the factory.')
  })

  it('who only reads the prices (Finance) is told so: no own price to type, no draft to delete', () => {
    const acts = (permissions: readonly string[], preview = false) => portalActsOf(permissions, preview)
    expect(readsOnly('portal', false, acts(['portal.orders.view']))).toBe(true)
    expect(readsOnly('portal', mayTakeOf(['portal.salesOrders.ask']), acts(['portal.salesOrders.ask']))).toBe(false)
    expect(readsOnly('portal', false, acts(['portal.orderDrafts.edit']))).toBe(false)
    expect(readsOnly('office', false, acts([]))).toBe(false)
    expect(en('note.body.reads')).toBe('A factory price comes from the prices you agreed for the year. Here you only read.')
  })

  it('the portal’s Italian words never say "tu"', () => {
    const TU = /\b(tu|tuo|tua|tuoi|tue|ti|te|hai|puoi|sei|vuoi|devi)\b/i
    for (const key of ['note.body.portal', 'note.body.reads', 'foot.lock.reads', 'kpi.own.portal', 'strip.identity.portal', 'strip.yours.portal', 'win.line.portal', 'win.ask.portal', 'win.take', 'bulk.take', 'foot.lock.portal', 'page.retry.portal', 'refused.forbidden.portal', 'win.lower.portal', 'col.ownPrice.portal']) {
      expect(it_(key), key).not.toMatch(TU)
    }
  })

  it('a customer’s page only, inside Suspense (the tab is in the address); one sheet', () => {
    const route = readFileSync(new URL('../../../../app/(portal)/p/[party]/prices/page.tsx', import.meta.url), 'utf8')
    expect(route).toContain("if (!kinds.includes('CUSTOMER')) return <NotInAccessHere />")
    expect(route).toContain('<Suspense>')
    const source = readFileSync(new URL('./PricesPage.tsx', import.meta.url), 'utf8')
    expect(source.match(/<PricesSheet\b/g)).toHaveLength(1)
    expect(source).toContain('mayPrice={false}')
  })
})

// owr-s4-23 — the draft row's bin at the portal (prototype js/sheet.js:127 `o.life === 'draft' && (door === 'portal' || …) ? ibtn('modal',
// 'bindraft|' + o.id, 'trash', 'Delete this draft (it was never sent)', 'ghost')`): the right S2's drafts bar checks (OrdersPage `mayDraft`)
// and the call it makes (OrdersPage `deleteDrafts` → neworder `discardDraft`), reused — no new command, no new right.
describe('owr-s4-23 — the draft’s bin at the portal: S2’s right and S2’s delete, reused', () => {
  const ordersPage = readFileSync(new URL('../../orders/OrdersPage.tsx', import.meta.url), 'utf8')
  const source = readFileSync(new URL('./api.ts', import.meta.url), 'utf8')

  it('the right: portal.orderDrafts.edit, never in a preview — the one S2’s drafts bar asks before its bin', () => {
    expect(portalActsOf(['portal.orderDrafts.edit'], false).deleteDraft).toBe(true)
    expect(portalActsOf(['portal.orderDrafts.edit', 'portal.orderRequests.manage'], false).deleteDraft).toBe(true)
    expect(portalActsOf(['portal.orderDrafts.edit'], true).deleteDraft).toBe(false)
    expect(portalActsOf(['portal.orderRequests.manage', 'portal.salesOrders.ask'], false).deleteDraft).toBe(false)
    expect(ordersPage).toContain("const mayDraft = frame.me.permissions.includes('portal.orderDrafts.edit') && !frame.me.preview")
  })

  it('Delete the draft: at once, with some seconds to bring it back, at the draft’s own version (the call of the Orders page); one draft', async () => {
    const { api, calls } = recording({ results: [{ id: 'req-21', ok: true, words: null }] })
    expect(await runPortalPricesAct(api, { kind: 'deleteDraft', order: draft })).toBe(1)
    expect(calls).toEqual([expect.objectContaining({ method: 'POST', path: '/portal/order-requests/discard', body: { items: [{ id: 'req-21', version: 4 }] } })])
    // The server says no (somebody changed it): nothing was deleted, and the sheet reads again.
    await expect(runPortalPricesAct(recording({ results: [{ id: 'req-21', ok: false, words: null }] }).api, { kind: 'deleteDraft', order: draft })).rejects.toThrow()
  })

  it('never a sent request nor an order (no call made)', async () => {
    const { api, calls } = recording({ discarded: true })
    await expect(runPortalPricesAct(api, { kind: 'deleteDraft', order: { ...draft, kind: 'SENT', life: 'SENT' } })).rejects.toThrow()
    await expect(runPortalPricesAct(api, { kind: 'deleteDraft', order: order14 })).rejects.toThrow()
    expect(calls).toEqual([])
  })

  it('the call is imported, never copied; no DELETE written here', () => {
    expect(source).toContain("import { changeLine, holdDiscards } from '../../neworder/api'")
    expect(source).not.toContain("'DELETE'")
  })

  it('after the delete the sheet reads again (the row goes, the counts follow); a held delete reads nothing new', () => {
    const page = readFileSync(new URL('./PricesPage.tsx', import.meta.url), 'utf8')
    expect(page).toMatch(/const count = await runPortalPricesAct\(api, act\)\n\s+load\(false\)\n/)
    // The page says it with its Undo, the sheet says it no second time.
    expect(page).toContain('return { ok: true, count, said: true }')
    expect(page).toContain('deletesAtOnce')
  })
})

// ---- owr-s4-f7 (finish audit PORTAL H11; prototype sheet.js:91-92): the act column acts IN PLACE, as S2's Orders sheet ----
describe('owr-s4-f7 the Prices page acts in place with S2\'s mechanics', () => {
  const page = readFileSync(new URL('./PricesPage.tsx', import.meta.url), 'utf8')
  const hook = readFileSync(new URL('./use-row-acts.tsx', import.meta.url), 'utf8')
  it('the page hands the sheet its in-place acts and loads S2\'s words and "Review and send"', () => {
    expect(page).toContain('onRowAct={rowActs.onRowAct}')
    expect(page).toContain('{rowActs.parts}')
    expect(page).toContain("namespaces={[NS, AGREED_NS, 'portal-order-acts', 'lists', SHEET_NS, DRAFT_NS, 'order-life', 'list-filters'") // N33 F1: + the bar's state words
  })
  it('Send… opens "Review and send"; Withdraw asks first, then withdraws; Ask to cancel opens the order\'s Ask window at Cancel', () => {
    expect(hook).toContain("if (act === 'send') void openReview(order)")
    expect(hook).toContain("else if (act === 'withdraw') setAskWithdraw(order)")
    expect(hook).toContain('router.push(`${portalOrderHref(frame.prefix, order)}?ask=CANCEL`)')
    expect(hook).toContain('<ReviewSendWindow')
    expect(hook).toContain("ts('ordersSheet.withdrawOne', { title: titleOf(askWithdraw) })")
    expect(hook).toContain('await withdrawSent(api, order.id, record.request.version, newIdempotencyKey())')
  })
})

describe('N33 F1 — the customer’s Prices filter bar', () => {
  it('a tab and one price state of the bar say the same; several states look in every tab; Back and a link keep both', () => {
    const address = pricesAddressOf(new URLSearchParams('tab=neq&f=state:DRAFT'))
    expect(address).toEqual({ tab: 'neq', f: 'state:DRAFT' })
    expect(PORTAL_PRICES_BAR.term(address)).toBe('state:DRAFT;price:neq')
    expect(pricesQueryOf({ ...address, ...PORTAL_PRICES_BAR.change(address, 'state:DRAFT;price:neq,open') })).toBe('?f=state%3ADRAFT%3Bprice%3Aneq%2Copen')
    expect(pricesQueryOf({ ...address, ...PORTAL_PRICES_BAR.change(address, 'price:eq') })).toBe('?tab=eq')
    expect(pricesQueryOf({ ...address, ...PORTAL_PRICES_BAR.view({ tab: 'all', f: 'price:neq,open' }, 'eq') })).toBe('?tab=eq')
    expect(pricesQueryOf({ ...address, ...PORTAL_PRICES_BAR.change(address, '') })).toBe('')
    expect(pricesAddressOf(new URLSearchParams('tab=nope'))).toEqual({ tab: 'all', f: '' })
    expect(pricesAddressOf(null)).toEqual({ tab: 'all', f: '' })
  })

  it('the page draws the bar, the warning when more wait than one read holds, and "No rows with these filters"; the read sends the term', () => {
    const source = readFileSync(new URL('./PricesPage.tsx', import.meta.url), 'utf8')
    const open = source.slice(source.indexOf('function Open()'))
    expect(open).toContain('<ListFilterBar filter={bar} />')
    expect(open).toContain("prices.read?.cut && <Banner tone=\"warning\" title={t('page.cut', { count: PRICED_ORDERS_READ })} />")
    expect(open).toContain('<NoRowsWithFilters filter={bar} />')
    expect(open).toContain('readPortalPrices(api, { ...terms, f: addressRef.current.f }, signal)')
    expect(open).toContain('usePricesRead(readOf, tab, query, f)')
    // The portal keeps no saved views: the bar is the address's only.
    expect(source).not.toMatch(/SavedViews|listKey=\{(?!null)/)
  })

  it('the warning’s words in both languages', () => {
    expect(en('page.cut', { count: 500 })).toMatch(/500/)
    expect(it_('page.cut', { count: 500 })).toMatch(/500/)
  })
})
