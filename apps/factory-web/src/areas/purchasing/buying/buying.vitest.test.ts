import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../../lib/api/errors'
import { I18nProvider } from '../../../lib/i18n/provider'
import type { SupplyLate } from '../../planning/exceptions/supply-late/api'
import { readAlways, type CameRow } from './api'
import type { BuyRequest } from '../requests/api'
import { askedRow, buyRow, orderedRow, orderThing, shelfRow, windowFacts } from './fixtures'
import { lateLinesOf } from './late'
import { opensLongList } from './long-list'
import { alsoCounted, badPrice, bodyOf, buyingRights, cameAsks, canOrder, canPick, comesToday, countedAt, countIsOld, groupsOf, hurryOf, joined, leftOf, linesOf, lineSum, linesFrom, matches, oneDot, orderedShown, orderedTag, orderHeld, orderRefusal, ordersSaid, orderSum, pricesFrom, supplierReads, tabsFor, typedQuantity, usualHow, usualTicks, wantedAlwaysOf, withoutPrice, type OrderDraft, type WindowLine, wrongQuantity, neededOnOf, badQuantity } from './model'
import { OrderedView, type OrderedModel } from './view/OrderedView'
import { OrderWindow, type OrderWindowModel } from './view/OrderWindow'
import { ToBuyView, type ToBuyModel } from './view/ToBuyView'

// A window draws itself over the page only in a browser: here its name, its body and its button stand in the page, so their words are read.
vi.mock('../../../lib/window-shell/view/WindowShell', () => ({
  WindowShell: ({ title, subtitle, act, more, children }: { title: string; subtitle?: string; act?: { words: string; held?: string | null } | null; more?: unknown; children: unknown }) => createElement('section', null, title, ' ', subtitle, children as never, more as never, act ? createElement('button', null, act.words, ' | ', act.held ?? 'goes') : null),
}))

/** Buying: what stands on the list and why, what one press orders, what the supplier reads, and what a person without a right sees. */
const TODAY = '2026-12-22'
const render = (node: ReactElement, locale: 'en' | 'it' = 'en') => renderToStaticMarkup(createElement(I18nProvider, { locale, messages: {}, children: node } as never))
const BUYER = ['purchasing.view', 'purchasing.manage', 'purchasing.send', 'purchasing.requests.ask', 'money.cost', 'planning.view', 'planning.decide', 'planning.run', 'planning.items.manage', 'parties.view', 'tasks.manage']
const WAREHOUSE = ['purchasing.view', 'purchasing.requests.ask', 'inventory.receive', 'parties.view', 'tasks.manage']

describe('"How many do you always want?"', () => {
  it('is asked for the material alone: a colour goes with the row, not with the question', async () => {
    const get = vi.fn(() => Promise.resolve({}))
    const row = { siteId: 's-1', itemId: 'i-1', itemColourId: 'c-1' }
    await readAlways({ get } as never, row)
    expect(get).toHaveBeenCalledWith('/planning/always', expect.objectContaining({ query: { siteId: 's-1', itemId: 'i-1' } }))
  })
})

describe('the tabs', () => {
  it('are the four pages at the addresses they always had; a person sees the ones they may open', () => {
    expect(tabsFor(new Set(BUYER)).map((tab) => tab.path)).toEqual(['/purchasing/requests', '/purchasing/orders', '/purchasing/claims', '/purchasing/suppliers'])
    expect(tabsFor(new Set(['purchasing.requests.ask'])).map((tab) => tab.id)).toEqual(['toBuy'])
  })

  it('an old link with a filter, a saved view or one record opens the long list that answers it', () => {
    expect(opensLongList('toBuy', new URLSearchParams())).toBe(false)
    expect(opensLongList('toBuy', new URLSearchParams('open=plan:r-1'))).toBe(true)
    expect(opensLongList('ordered', new URLSearchParams('show=late'))).toBe(false)
    expect(opensLongList('ordered', new URLSearchParams('waitingOver48h=true'))).toBe(true)
    expect(opensLongList('ordered', null)).toBe(false)
    // The price of goods that are here opens its window on the tab.
    expect(opensLongList('ordered', new URLSearchParams('came=gr-7&invoice=inv-1'))).toBe(false)
    expect(opensLongList('ordered', new URLSearchParams('until=2026-11-30'))).toBe(false)
  })
})

describe('To buy', () => {
  it('one group for each supplier and site: a hurry first, no supplier last; everything that can be ordered is ticked', () => {
    const leather = buyRow({ id: 'plan:r-2', refId: 'r-2', supplier: { id: 'sup-tan', code: 'SEED-S2', name: 'Seed Tannery', status: 'ACTIVE' }, orderBy: { date: '2027-01-01', leadTimeDays: 14, passed: false, closedDaysSkipped: 0 } })
    const rows = [askedRow(), leather, shelfRow(), buyRow()]
    expect(groupsOf(rows, TODAY).map((group) => [group.supplier?.name ?? null, group.rows.length, group.days])).toEqual([['Seed Zips', 2, 5], ['Seed Tannery', 1, 14], [null, 1, 5]])
    // Also what has no supplier yet: one is picked for all that stay ticked; one with a stopped supplier waits.
    expect(usualTicks(rows)).toEqual(['asked:q-1', 'plan:r-2', 'reorder:p-1', 'plan:r-1'])
    expect(rows.filter(canPick).map((row) => row.id)).toEqual(['asked:q-1'])
    expect(groupsOf([buyRow(), buyRow({ id: 'plan:r-9', siteId: 'site-2' })], TODAY)).toHaveLength(2)
    // The same thing twice on the list, or ordered since somebody asked for it: nobody buys it twice by forgetting to look.
    const zip = (over: Partial<NonNullable<BuyRequest['asked']>> = {}) => askedRow({ item: buyRow().item, supplier: buyRow().supplier, hold: null, asked: { ...askedRow().asked!, ...over } })
    expect(usualTicks([zip()])).toEqual(['asked:q-1'])
    expect(usualTicks([zip(), buyRow()])).toEqual(['plan:r-1'])
    expect(usualTicks([zip({ orderedSince: { orders: [{ id: 'po-1', number: 'SEED-PO-0031' }] } })])).toEqual([])
    // The supplier was asked to send new ones: nobody buys them beside that by itself.
    expect(usualTicks([buyRow({ replacement: { supplier: 'Seed Zips' } })])).toEqual([])
  })

  it('a window for one thing opens with one line of it: what the app counted, else what was asked for, with the number the orders still miss', () => {
    const asked = askedRow({ item: buyRow().item, supplier: buyRow().supplier, hold: null, asked: { ...askedRow().asked!, forOrders: '3.5000' } })
    expect(linesOf([asked, buyRow()], true, false)).toEqual({ rows: [buyRow()], typed: {} })
    expect(linesOf([asked, { ...asked, refId: 'q-2' }], true, true)).toEqual({ rows: [asked], typed: { 'ASKED:q-1': '3,5' } })
    // From what the orders miss, the shelf's own line stays on the list; without that number it is ordered as it is.
    const shelf = shelfRow({ item: buyRow().item })
    expect([linesOf([shelf, buyRow()], true, false).rows, linesOf([shelf], true, false).rows, linesOf([shelf], false, false).rows]).toEqual([[buyRow()], [], [shelf]])
    // Nothing is missing: the person wants more, so the line keeps what was asked for.
    expect(linesOf([asked], false, false)).toEqual({ rows: [asked], typed: {} })
    expect(linesOf([], true, false)).toEqual({ rows: [], typed: {} })
  })

  it('a line that something holds is not ordered', () => {
    expect(canOrder(buyRow({ hold: { code: 'SUPPLIER_BLOCKED', message: '' } }))).toBe(false)
  })

  it('says why, what is left and by when', () => {
    expect(leftOf(buyRow())).toBe('40.0000')
    expect([leftOf(shelfRow()), wantedAlwaysOf(shelfRow())]).toEqual(['18.0000', '20.0000'])
    // Somebody asked for it: what is here is said too, unless it is not this reader's to read.
    expect([leftOf(askedRow()), leftOf(askedRow({ asked: { ...askedRow().asked!, here: null } }))]).toEqual(['1.0000', null])
    expect(hurryOf(buyRow(), TODAY)).toBe('today')
    expect(hurryOf(buyRow({ orderBy: { date: '2027-01-01', leadTimeDays: 14, passed: false, closedDaysSkipped: 0 } }), TODAY)).toBe('soon')
    expect(hurryOf(shelfRow(), TODAY)).toBe('none')
    expect(ordersSaid(['A', 'B', 'C', 'D'])).toEqual({ named: ['A', 'B'], more: 2 })
    expect(matches(buyRow(), 'so-0112')).toBe(true)
    expect(matches(askedRow(), 'petra')).toBe(true)
    expect(matches(buyRow(), 'velvet')).toBe(false)
  })
})

// ---- the window ----
const FACTS = windowFacts()
const LINES = linesFrom(FACTS, { 'REORDER:p-1': '80' }, true)
const draftOf = (over: Partial<OrderDraft> = {}): OrderDraft => ({ companyId: 'co-a', siteId: 'site-1', supplierId: 'sup-zips', contactId: 'ct-1', lines: LINES, needDate: '2026-12-28', note: '', how: 'MAIL', ...over })

describe('the order window', () => {
  it('has the numbers of the list, with the ones typed there, and the prices in the person\'s way of writing', () => {
    expect(LINES.map((line) => [line.quantity, line.price])).toEqual([['200', '1,20'], ['80', '0,95']])
    expect(lineSum(LINES[0]!, 'EUR')).toBe(24_000)
    expect(orderSum(LINES, 'EUR')).toBe(31_600)
    expect(pricesFrom(LINES)).toBe('LAST')
    expect(typedQuantity('12,5')).toBe('12.5')
    expect(typedQuantity('0')).toBeNull()
    expect(badPrice({ price: 'x' })).toBe(true)
  })

  it('cannot go with nothing on it, a wrong number or a day that is past', () => {
    expect(orderHeld(draftOf(), TODAY, true)).toBeNull()
    expect(orderHeld(draftOf({ lines: [] }), TODAY, true)?.key).toBe('window.held.empty')
    expect(orderHeld(draftOf({ lines: [{ ...LINES[0]!, quantity: '' }] }), TODAY, true)?.key).toBe('window.held.quantity')
    expect(orderHeld(draftOf({ lines: [{ ...LINES[0]!, price: 'abc' }] }), TODAY, true)?.key).toBe('window.held.price')
    expect(orderHeld(draftOf({ needDate: '2026-12-21' }), TODAY, true)?.key).toBe('window.held.past')
    // No day known: a person says one. Half a hide is not sold, and the words stand under the number.
    expect(orderHeld(draftOf({ needDate: '' }), TODAY, true)?.key).toBe('window.held.day')
    expect(orderHeld(draftOf({ lines: [{ ...LINES[0]!, quantity: '3,5', uom: 'HIDE' }] }), TODAY, true)?.key).toBe('window.held.whole')
    expect(wrongQuantity({ quantity: '3,5', uom: 'HIDE' })).toEqual({ key: 'window.wrong.whole', params: { less: '3', more: '4' } })
    expect(wrongQuantity({ quantity: '0,5', uom: 'PCS' })?.key).toBe('window.wrong.wholeOne')
    expect(wrongQuantity({ quantity: '0', uom: 'M' })?.key).toBe('window.wrong.quantity')
    for (const quantity of ['', '3,5']) expect(wrongQuantity({ quantity, uom: 'M' })).toBeNull()
    // An empty field is not wrong yet; what was typed is.
    expect(['', '3,5', '0', '1.234'].map((quantity) => badQuantity({ quantity, uom: 'M' }))).toEqual([false, false, true, true])
  })

  it('sends each thing at the version read; a person without the cost right sends no price at all', () => {
    const body = bodyOf(draftOf({ note: ' Black first. ' }), 'MAIL', true, 'as agreed')
    expect(body).toMatchObject({ how: 'MAIL', note: 'Black first.', contactId: 'ct-1', lines: [{ request: { kind: 'PLAN', id: 'r-1', version: 1 }, quantity: '200', unitPrice: '1.20' }, { quantity: '80', unitPrice: '0.95' }] })
    expect(body).not.toHaveProperty('override')
    expect(JSON.stringify(bodyOf(draftOf(), 'MAIL', false, 'as agreed'))).not.toContain('unitPrice')
  })

  it('a thing without a price goes "as agreed", with that said as the reason; saved for later nothing is asked yet', () => {
    const open: WindowLine[] = [{ ...LINES[0]!, price: '' }]
    expect(withoutPrice(open, true)).toHaveLength(1)
    // A yes given in the first question stands in the second; a tick stays a tick beside words.
    expect(joined({ reason: 'Price as agreed.', codes: ['LINE_NOT_PRICED'] }, { reason: '', codes: ['JUST_ORDERED'] })).toEqual({ reason: 'Price as agreed.', codes: ['LINE_NOT_PRICED', 'JUST_ORDERED'], ticked: ['JUST_ORDERED'] })
    expect(joined(undefined, { reason: '', codes: ['JUST_ORDERED'] })).toEqual({ reason: '', codes: ['JUST_ORDERED'] })
    expect(joined({ reason: 'We know them.', codes: ['SOURCE_NOT_APPROVED'] }, { reason: 'It is late.', codes: ['NEED_DATE_PAST'] })).toEqual({ reason: 'We know them. · It is late.', codes: ['SOURCE_NOT_APPROVED', 'NEED_DATE_PAST'] })
    expect(joined({ reason: 'x'.repeat(400), codes: ['A'] }, { reason: 'y'.repeat(400), codes: ['B'] })!.reason).toHaveLength(500)
    expect(joined({ reason: '', codes: ['JUST_ORDERED'] }, { reason: 'It is late.', codes: ['NEED_DATE_PAST'] })).toEqual({ reason: 'It is late.', codes: ['JUST_ORDERED', 'NEED_DATE_PAST'], ticked: ['JUST_ORDERED'] })
    expect(bodyOf(draftOf({ lines: open }), 'PHONE', true, 'Price as agreed.')).toMatchObject({ lines: [{ unitPrice: null }], override: { reason: 'Price as agreed.', codes: ['LINE_NOT_PRICED'] } })
    expect(bodyOf(draftOf({ lines: open }), 'LATER', true, 'Price as agreed.')).not.toHaveProperty('override')
    expect(withoutPrice([{ ...LINES[0]!, price: '', priceFrom: 'AGREED' }], false)).toHaveLength(0)
  })

  it('opens on the way that works: mail, else WhatsApp with a number, else the phone', () => {
    expect(usualHow(FACTS)).toBe('MAIL')
    expect(usualHow({ ...FACTS, mail: { ready: false, why: 'NO_MAILBOX' } })).toBe('WHATSAPP')
    expect(usualHow({ mail: { ready: false, why: 'NO_CONTACT' }, contact: null })).toBe('PHONE')
  })

  it('shows what the supplier reads, in its language, without a price or one of our orders', () => {
    const base = { facts: FACTS, lines: LINES, needDate: '2026-12-28', note: 'Black first.', numberComes: 'PO-…' }
    const mail = supplierReads({ ...base, how: 'MAIL' })!
    expect(mail).toContain('Dear Seed Zoe,')
    expect(mail).toContain('Black first.')
    const chat = supplierReads({ ...base, how: 'WHATSAPP', facts: { ...FACTS, language: 'it' } })!
    expect(chat).toContain('Gentile Seed Zoe,')
    for (const text of [mail, chat]) expect(text).not.toMatch(/SEED-SO-|1[.,]20|0[.,]95/)
    expect(supplierReads({ ...base, how: 'PHONE' })).toBeNull()
  })

  it('says a refusal in the page\'s own words', () => {
    const refused = (kind: 'conflict' | 'forbidden', path?: string) => orderRefusal(new ApiError(kind, 409, kind, 'words of the server', null, path ? [{ path, message: '' }] : [])).key
    expect(refused('conflict', 'refusal/NO_MAILBOX')).toBe('window.problem.noMailbox')
    expect(refused('conflict')).toBe('window.problem.changed')
    expect(refused('forbidden')).toBe('window.problem.forbidden')
    expect(orderRefusal(new Error('x')).key).toBe('window.problem.lost')
  })
})

// ---- Ordered ----
describe('Ordered', () => {
  const late = orderedRow({ id: 'po-28', number: 'SEED-PO-0028', state: 'COMES', status: 'CONFIRMED', comes: { day: '2026-12-20', from: 'THEY_SAID' }, daysLate: 2 })
  const now = orderedRow({ id: 'po-31', number: 'SEED-PO-0031', state: 'COMES', status: 'CONFIRMED', comes: { day: TODAY, from: 'THEY_SAID' } })
  it('one tag says what matters most; the chips show those rows', () => {
    expect([orderedRow(), late, now, orderedRow({ state: 'NOT_SENT' }), orderedRow({ mailed: false })].map((row) => orderedTag(row, TODAY).key)).toEqual(['waitsThem', 'late', 'today', 'notSent', 'orderedOutside'])
    expect(orderedShown([orderedRow(), late, now], 'late', TODAY).map((row) => row.id)).toEqual(['po-28'])
    expect(orderedShown([orderedRow(), late, now], 'today', TODAY).map((row) => row.id)).toEqual(['po-31'])
    expect(orderedShown([orderedRow(), late, now], 'waits', TODAY).map((row) => row.id)).toEqual(['po-34'])
    expect(comesToday(orderedRow({ state: 'NOT_SENT', comes: { day: TODAY, from: 'WANTED' } }), TODAY)).toBe(false)
    // The day we wanted is no word of theirs.
    expect(orderedTag(orderedRow({ comes: { day: TODAY, from: 'WANTED' } }), TODAY).key).toBe('waitsThem')
  })

  it('one dot is enough after a name that ends with one', () => {
    expect(oneDot('Order SEED-PO-1 goes to Seed Leather S.p.A..')).toBe('Order SEED-PO-1 goes to Seed Leather S.p.A.')
    expect(oneDot('Order SEED-PO-1 goes to Seed Zips.')).toBe('Order SEED-PO-1 goes to Seed Zips.')
  })
})

describe('comes too late', () => {
  it('reads the late deliveries: the one that makes an order wait first, with the day that is missing', () => {
    const row = (id: string, over: Record<string, unknown> = {}): SupplyLate =>
      ({ id, siteId: 'site-1', status: 'NEW', version: 1, purchaseOrderLineId: 'l', record: null, foundBy: 'RUN', supplyDate: '2027-01-12', needDate: '2027-01-05', overdue: false, daysLate: 7, ordersAffected: 1, firstSeenAt: '', lastSeenAt: '', fixes: { chase: { purchaseOrder: { id: `po-${id}`, number: `PO-${id}`, status: 'CONFIRMED' }, supplier: { id: 's', code: 's', name: 'Seed Fabrics' }, line: { id: 'l', seq: 10, item: 'SEED-FAB', name: 'Stretch fabric, Black' }, supplyDate: '2027-01-12', needDate: '2027-01-05', daysLate: 7 }, move: [], buyElsewhere: [], repromise: [{ orderLine: { id: 'ol-1', seq: 10 }, order: { id: 'so-1', number: 'SEED-SO-0112', status: 'CONFIRMED' }, customer: { id: 'c', code: 'c', name: 'Seed Racing' }, current: null, finish: null, risk: null, waiting: null, may: true }] }, ...over }) as SupplyLate
    const free = row('b')
    const lines = lateLinesOf([{ site: { id: 'site-1', code: 'A1', name: 'A1' }, asOf: '', tile: 2, exceptions: [{ ...free, fixes: { ...free.fixes!, repromise: [] } }, row('a')] }], 'co-a')
    expect(lines.map((line) => [line.id, line.thing, line.comes, line.waits.map((order) => order.number)])).toEqual([['a', 'Stretch fabric, Black', '2027-01-12', ['SEED-SO-0112']], ['b', 'Stretch fabric, Black', '2027-01-12', []]])
    expect(JSON.stringify(lines)).not.toContain('Seed Racing')
  })
})

// ---- what stands on the screen ----
const nothing = () => undefined
const toBuy = (permissions: readonly string[], over: Partial<ToBuyModel> = {}): ToBuyModel => ({
  prefix: '/w/SCA',
  permissions,
  rights: buyingRights(permissions),
  counts: { toBuy: 3, ordered: 1, bad: 0 },
  rows: [buyRow(), shelfRow(), askedRow()],
  words: [],
  more: false,
  failed: false,
  today: TODAY,
  q: '',
  ticked: ['plan:r-1', 'reorder:p-1'],
  typed: {},
  countedAt: '2026-12-22T04:00:00.000Z',
  runTime: '05:00',
  late: { lines: [], all: false, maySend: true, mayPromise: false, mayAsk: true, onAskThem: nothing, onAskBuyer: nothing, onOurDay: nothing, onAskSales: nothing, onAll: nothing },
  notice: null,
  busy: false,
  ...over,
})
describe('the page "To buy"', () => {
  it('names the supplier, the missing number with its order, and the one press', () => {
    const html = render(createElement(ToBuyView, { model: toBuy(BUYER), onAction: nothing }))
    for (const text of ['Seed Zips', '80 pcs missing for order', 'SEED-SO-0112', '40 pcs left', 'you want 20 always', 'Order 2 things…', 'Seed Petra asked', 'Pick a supplier…', 'and after each Confirm']) expect(html).toContain(text)
  })

  it('a person who may not buy sees the list and asks; no tick, no order button, no dead button', () => {
    const html = render(createElement(ToBuyView, { model: toBuy(WAREHOUSE), onAction: nothing }))
    expect(html).toContain('Ask to buy…')
    for (const text of ['Order 2 things…', 'Pick a supplier…', 'New order…', 'type="checkbox"']) expect(html).not.toContain(text)
  })

  it('an old count says so, with the button; a line somebody asked for says when the app has the same thing on the list', () => {
    const old = render(createElement(ToBuyView, { model: toBuy(BUYER, { countedAt: '2026-10-30T09:00:00.000Z', rights: { ...buyingRights(BUYER), count: true } }), onAction: nothing }))
    for (const text of ['What is missing since then is not on this list', 'Count now']) expect(old).toContain(text)
    expect(old).not.toContain('and after each Confirm')
    expect([countIsOld('2026-12-21T04:00:00.000Z', TODAY), countIsOld('2026-12-20T04:00:00.000Z', TODAY), countIsOld(null, TODAY)]).toEqual([false, true, false])
    const zip = askedRow({ item: buyRow().item })
    expect(alsoCounted(zip, [zip, buyRow()])).toEqual(buyRow())
    expect(alsoCounted(askedRow(), [askedRow(), buyRow()])).toBeNull()
    expect(alsoCounted(buyRow(), [zip, buyRow()])).toBeNull()
    expect(render(createElement(ToBuyView, { model: toBuy(BUYER, { rows: [buyRow(), zip] }), onAction: nothing }))).toContain('The app has 200 pcs of it on this list already')
    // A list with nothing on it says an old count too; of two plants the one counted longest ago is said, a plant that is not theirs never.
    expect(render(createElement(ToBuyView, { model: toBuy(BUYER, { rows: [], countedAt: '2026-10-30T09:00:00.000Z' }), onAction: nothing }))).toContain('What is missing since then is not on this list')
    const counted = [{ siteId: 'site-1', at: '2026-12-22T04:00:00.000Z' }, { siteId: 'site-2', at: '2026-12-15T04:00:00.000Z' }, { siteId: 'site-9', at: '2026-01-01T04:00:00.000Z' }]
    expect([countedAt(counted, [{ id: 'site-1' }, { id: 'site-2' }]), countedAt(counted, [{ id: 'site-1' }]), countedAt([], [])]).toEqual(['2026-12-15T04:00:00.000Z', '2026-12-22T04:00:00.000Z', null])
  })

  it('a row says what is done about it already, and what was ordered since somebody asked', () => {
    const cover = { onHold: '20.0000', comes: '30.0000', comesOn: '2027-01-06', late: '0.0000', written: '10.0000', orders: [{ id: 'po-7', number: 'SEED-PO-0007', waitsYes: true }], toBuy: '20.0000' }
    const row = buyRow({ cover, plan: { ...buyRow().plan!, toBuy: '20.0000' } })
    const html = render(createElement(ToBuyView, { model: toBuy(BUYER, { rows: [row] }), onAction: nothing }))
    for (const text of ['20 pcs missing for order', '20 pcs more are here and wait for a check', '30 pcs more come by ', '06', '10 pcs more are on SEED-PO-0007, which waits for a yes']) expect(html, text).toContain(text)
    const more = render(createElement(ToBuyView, { model: toBuy(BUYER, { rows: [buyRow({ replacement: { supplier: 'Seed Zips' } }), shelfRow({ reorder: { ...shelfRow().reorder!, waiting: '12.0000' } })] }), onAction: nothing }))
    for (const text of ['New ones were asked from Seed Zips for bad goods', '12 pcs more are here and wait for a check']) expect(more, text).toContain(text)
    const since = (orders: { id: string; number: string }[]) => render(createElement(ToBuyView, { model: toBuy(BUYER, { rows: [askedRow({ asked: { ...askedRow().asked!, orderedSince: { orders } } })] }), onAction: nothing }))
    expect(since([{ id: 'po-7', number: 'SEED-PO-0007' }])).toContain('Ordered since then: SEED-PO-0007')
    expect(since([])).toContain('The same thing was ordered since then')
  })

  it('a line somebody asked for says what is here already, what waits for its check and what comes: each once', () => {
    const line = (over: Partial<ReturnType<typeof askedRow>>, here: { usable: string; waiting: string } | null) => render(createElement(ToBuyView, { model: toBuy(BUYER, { rows: [askedRow({ ...over, asked: { ...askedRow().asked!, here } })] }), onAction: nothing }))
    const cover = { onHold: '100.0000', comes: '30.0000', comesOn: '2027-01-06', late: '0.0000', written: '0.0000', orders: [], toBuy: '0.0000' }
    const html = line({ cover }, { usable: '40.0000', waiting: '100.0000' })
    for (const text of ['40 pcs left', '100 pcs more are here and wait for a check', '30 pcs more come by ']) expect(html.split(text), text).toHaveLength(2)
    // Not this reader's to read: nothing is said, never "0 left".
    const blind = line({}, null)
    for (const text of ['left', 'wait for a check']) expect(blind, text).not.toContain(`pcs ${text}`)
  })

  it('an empty list says what the app does by itself, only when it does', () => {
    expect(render(createElement(ToBuyView, { model: toBuy(BUYER, { rows: [] }), onAction: nothing }))).toContain('The app looks every morning at 05:00')
    // What is never asked for here is said, each with the page where a number is written on it; once, what the last plan does not ask any more.
    const notCounted = { things: Array.from({ length: 8 }, (_, n) => ({ id: `m-${n}`, name: `Demo thread ${n}` })), stopped: [{ id: 'm-0', name: 'Demo thread 0', quantity: '400.0000', uom: 'M' }] }
    const beside = render(createElement(ToBuyView, { model: toBuy(BUYER, { rows: [], notCounted }), onAction: nothing }))
    for (const said of ['No order counts these', 'products/materials/m-5?tab=stock', 'and 2 more', 'Demo thread 0 400 m', 'how many you always want']) expect(beside, said).toContain(said)
    expect(beside).not.toContain('products/materials/m-6')
    expect(render(createElement(ToBuyView, { model: toBuy(BUYER, { rows: [], notCounted: { things: [], stopped: [] } }), onAction: nothing }))).not.toContain('No order counts these')
    const alone = render(createElement(ToBuyView, { model: toBuy(BUYER, { rows: [], runTime: null }), onAction: nothing }))
    expect(alone).toContain('does not count by itself yet')
    expect(alone).not.toContain('every morning')
  })
})

describe('the page "Ordered"', () => {
  const model = (permissions: readonly string[], over: Partial<OrderedModel> = {}, came: readonly CameRow[] = []): OrderedModel => ({ prefix: '/w/SCA', permissions, rights: buyingRights(permissions), counts: null, list: { asOf: '', today: TODAY, more: false, came: [...came], cameMore: false, orders: [orderedRow({ daysLate: 2 }), orderedRow({ id: 'po-35', number: 'SEED-PO-0035', state: 'NOT_SENT', status: 'DRAFT', sentAt: null })] }, failed: false, q: '', show: 'all', showCame: false, price: { until: null, waiting: [], more: false }, going: [], notice: null, ...over })
  it('gives each person the button they may press: the buyer asks the supplier, the warehouse tells the buyer and takes the goods in', () => {
    const buyer = render(createElement(OrderedView, { model: model(BUYER), onAction: nothing }))
    for (const text of ['Ask them…', 'They said yes…', 'Send…', '2 days late', 'order SEED-SO-0112 waits']) expect(buyer).toContain(text)
    expect(buyer).not.toContain('It came…')
    const warehouse = render(createElement(OrderedView, { model: model(WAREHOUSE), onAction: nothing }))
    for (const text of ['Tell the buyer…', 'It came…']) expect(warehouse).toContain(text)
    for (const text of ['Ask them…', 'They said yes…', 'Send…', '297']) expect(warehouse).not.toContain(text)
  })
  it('what came lately is one quiet line; unfolded it says what each still waits for, an invoice only to who reads those', () => {
    const came: CameRow = { id: 'po-20', number: 'SEED-PO-0020', supplier: { id: 'sup-zips', name: 'Seed Zips' }, things: 1, first: orderedRow().first.slice(0, 1), cameOn: '2026-12-21', waitsTest: true, invoice: false }
    const folded = render(createElement(OrderedView, { model: model(BUYER, {}, [came]), onAction: nothing }))
    expect(folded).toContain('Show 1 order')
    expect(folded).not.toContain('SEED-PO-0020')
    const open = render(createElement(OrderedView, { model: model(BUYER, { showCame: true }, [came]), onAction: nothing }))
    for (const text of ['SEED-PO-0020', 'waits for its test', 'no invoice yet']) expect(open).toContain(text)
    expect(cameAsks({ waitsTest: false, invoice: null })).toEqual([])
    expect(render(createElement(OrderedView, { model: model(WAREHOUSE, { showCame: true }, [{ ...came, invoice: null }]), onAction: nothing }))).not.toContain('invoice')
    expect(render(createElement(OrderedView, { model: model(BUYER), onAction: nothing }))).not.toContain('Came lately')
    // Only the newest stand there when more came: said before and after it is unfolded.
    const full = (showCame: boolean) => render(createElement(OrderedView, { model: { ...model(BUYER, { showCame }, [came]), list: { ...model(BUYER, {}, [came]).list!, cameMore: true } }, onAction: nothing }))
    expect(full(false)).toContain('Show the newest 1 order')
    expect(full(true)).toContain('These are the newest 1. Older ones stand in the long list of orders.')
    expect(folded).not.toContain('newest')
  })
})

describe('the window on the screen', () => {
  const model = (over: Partial<OrderWindowModel> = {}): OrderWindowModel => ({ kind: 'NEW', draftOrder: null, facts: { status: 'ready', value: FACTS }, draft: draftOf(), pick: null, adding: null, busy: null, problem: null, today: TODAY, prefix: '/w/SCA', seesCost: true, maySend: true, mayWriteCompany: false, mayAddSupplier: false, ...over })
  const actions = { onDraft: nothing, onAdd: nothing, onFind: nothing, onPress: nothing, onClose: nothing, onRetry: nothing, onSite: nothing, onSearch: nothing, onSupplier: nothing, onApprove: nothing }
  it('a new order by hand starts with its supplier, or as a sample order', () => {
    const html = render(createElement(OrderWindow, { model: model({ pick: { sites: [], siteId: 'site-1', q: '', found: [], thing: null } }), actions }))
    expect(html).toContain('/w/SCA/purchasing/sourcing?new=1')
    expect(html).toContain('A sample order…')
    expect(html).not.toContain('New supplier…')
  })
  it('a potential supplier can be approved where the order is made, by who may; the day says what it is counted from', () => {
    const at = (over: Partial<typeof FACTS>) => render(createElement(OrderWindow, { model: model({ facts: { status: 'ready', value: { ...FACTS, ...over } } }), actions }))
    const may = at({ potential: { of: 'PARTY', mayApprove: true, version: 3 } })
    expect(may).toContain('is still a potential supplier')
    expect(may).toContain('Approve as supplier')
    const mayNot = at({ potential: { of: 'PARTY', mayApprove: false, version: 3 } })
    expect(mayNot).toContain('The order will ask why.')
    expect(mayNot).not.toContain('Approve as supplier')
    expect(at({})).not.toContain('potential supplier')
    expect(at({ making: { promised: '2027-01-28', days: 6 } })).toMatch(/due on .*28.*; making them takes 6 working days/)
  })
  it('a company without a plant is led to its first one; it never reads "Reading…" for ever', () => {
    const pick = { read: true, sites: [], siteId: '', q: '', found: [{ id: 's-1', legalName: 'Seed Zips', tradeName: null }], thing: null }
    const may = render(createElement(OrderWindow, { model: model({ mayAddSite: true, companyId: 'co-a', pick } as never), actions: {} as never }))
    expect(may).toContain('Your factory has no address yet')
    expect(may).toContain('/admin/companies?new=site&amp;company=co-a')
    expect(may).not.toContain('Reading…')
    const reader = render(createElement(OrderWindow, { model: model({ mayAddSite: false, pick } as never), actions: {} as never }))
    expect(reader).toContain('No plant to order for')
    expect(reader).not.toContain('new=site')
    expect(render(createElement(OrderWindow, { model: model({ pick: { ...pick, read: false } } as never), actions: {} as never }))).toContain('Reading…')
  })

  it('a thing nobody sold us yet keeps its name while its supplier is picked, with a door to a new one', () => {
    const html = render(createElement(OrderWindow, { model: model({ mayAddSupplier: true, pick: { sites: [], siteId: 'site-1', q: 'nobody', found: [], thing: 'Zip black, 60 cm' } }), actions }))
    for (const text of ['Zip black, 60 cm: from whom do you buy it?', 'New supplier…', '/w/SCA/purchasing/suppliers?new=1']) expect(html).toContain(text)
  })
  it('says when the orders need it, when the supplier cannot be that quick', () => {
    const soon = { ...FACTS, neededOn: '2026-12-23', needDate: '2026-12-28', lines: FACTS.lines.map((line, index) => (index === 0 ? { ...line, needDate: '2026-12-23' } : line)) }
    const html = render(createElement(OrderWindow, { model: model({ facts: { status: 'ready', value: soon } }), actions }))
    expect(html).toContain('Your orders need it on 23')
    // The thing that is needed first left the order: its day is not asked for any more. No day at all: why, and when it is needed.
    expect(neededOnOf(soon, draftOf().lines)).toBe('2026-12-23')
    expect(neededOnOf(soon, draftOf().lines.slice(1))).toBe(FACTS.lines[1]!.needDate)
    const empty = render(createElement(OrderWindow, { model: model({ facts: { status: 'ready', value: { ...soon, usualDays: null, needDate: null } }, draft: draftOf({ needDate: '' }) }), actions }))
    for (const words of ['Your orders need it on 23', 'We do not know how long this supplier takes']) expect(empty).toContain(words)
    expect(render(createElement(OrderWindow, { model: model(), actions }))).not.toContain('Your orders need it on')
    // New ones were asked for already: said beside the thing, by name only to who may read it.
    const twice = (supplier: string | null) => render(createElement(OrderWindow, { model: model({ draft: draftOf({ lines: draftOf().lines.map((line) => ({ ...line, replacement: { supplier } })) }) }), actions }))
    expect(twice('Seed Zips')).toContain('New ones were asked from Seed Zips for bad goods. If you order it too, it comes twice.')
    expect(twice(null)).toContain('New ones were asked for, for bad goods.')
  })
  it('names what the paper of the order still lacks of our own company, with the way to where it is typed; the window keeps what stands in it', () => {
    const refused = new ApiError('conflict', 409, 'conflict', 'made up', null, ['company/vatNumber', 'company/fiscalCode', 'company/rea'].map((path) => ({ path, message: 'made up' })))
    const problem = orderRefusal(refused)
    expect(problem.company).toEqual(['vatNumber', 'fiscalCode', 'rea'])
    const shown = (over: Partial<OrderWindowModel>) => render(createElement(OrderWindow, { model: model({ problem, ...over }), actions }))
    const mine = shown({ mayWriteCompany: true })
    for (const text of ['the paper must say this of your company', 'VAT number', 'Write it now', '?tab=legal&amp;field=vatNumber', 'target="_blank"']) expect(mine).toContain(text)
    const others = shown({ mayWriteCompany: false })
    expect(others).toContain('the paper must say this of your company')
    expect(others).not.toContain('field=vatNumber')
  })
  it('compiles for both languages with the thing to add', () => {
    expect(orderThing().sold).toBe(true)
    for (const locale of ['en', 'it'] as const) expect(() => render(createElement(OrderWindow, { model: model(), actions }), locale)).not.toThrow()
    expect(() => render(createElement(OrderWindow, { model: model({ seesCost: false, maySend: false }), actions }))).not.toThrow()
  })
})
