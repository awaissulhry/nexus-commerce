/** Buying — faults that were found by hand on 24 December 2026, one test for each. Pure. All names are invented. */
import { describe, expect, it } from 'vitest'
import { validateImpact } from '@/design-system/grid/actions/registry'
import { typedCents } from '@/lib/typed-money'
import { canMake, dayOrderOf, readDay, toServerCsv } from '../_orders/importModel'
import { boardUrl, filterCount, parseOrders } from '../_orders/ordersParams'
import { changeBody, draftOf, earlierWords, heroOf as heroAt, isChanged, notSureWords } from '../_orders/poWindowModel'
import { compareList, parsePriceList, readyRows } from '../_suppliers/priceList'
import { changedRows, settle, textOf, toCostRows, typeText, unreadEdit } from '../_suppliers/supplierProductModel'
import type { SupplierProductRow, SupplierSize } from '../_suppliers/supplierTypes'
import { fileHeld, mailLines, nextButton } from './buyingWords'
import { blockOf, blockTotal, dayIsOver, leftOut, linesOf, linesOfSheet, needsYes, placeBody, typeLooseCost, whyNot as whyNotAt, yesWords, type OrderBlock } from './orderModel'
import { afterMail, pdfLocale } from './OrderResult'
import { deleteOrdersQuestion, deleteSupplierQuestion, freeQuestion, leaveQuestion } from './questions'
import { readCsv } from './sheetFile'
import { awayFromLast, cartonOf, isFree, noPriceWords, rowTotal, setFree, settleRow, typeCost, typeCostText, typeQuantityText, typeSizeCostText, typeTotalText, unreadWords } from './sizeModel'
import type { MailResult, OrderCosts, OrderRow, OrderWindow, Plan, PlanBlock, SendResult, SizeCell, SizeRow } from './types'

const cell = (label: string, over: Partial<SizeCell> = {}): SizeCell => ({ productId: `p-${label}`, sku: `T-${label}`, label, quantity: 0, unitCostCents: 1000, sold: 0, here: 0, way: 0, ...over })
const row = (cells: SizeCell[], over: Partial<SizeRow> = {}): SizeRow => ({ key: 'r1', name: 'Test jacket', colour: 'Black', sku: 'T', photoUrl: null, unitCostCents: 1000, cells, ...over })
const limit: Plan['limit'] = { always: false, euroCents: 800_000, askedPerson: 'Test person', mayApprove: false }
const block = (over: Partial<PlanBlock> = {}): OrderBlock => blockOf({ key: 's1', order: null, supplier: { id: 's1', name: 'Test factory', country: null, contact: null, active: true, days: 30 }, currency: 'EUR', warehouseId: 'w', date: '2027-02-01', emailTo: 'a@factory.test', language: 'en', notes: null, shipToAddress: null, loose: [], rows: [row([cell('S'), cell('M', { quantity: 40 })])], waiting: [], suggestions: [], more: [], ...over })
const unknown = { unitCostCents: null }
/** The day these tests stand on: before every day in them. */
const NOW = new Date('2027-01-08T10:00:00Z')
const whyNot = (blocks: readonly OrderBlock[], action: 'send' | 'draft', now = NOW) => whyNotAt(blocks, action, now)
const heroOf = (w: OrderWindow, now = NOW) => heroAt(w, now)
const win = (over: Record<string, unknown>) => ({
  id: 'x', number: 'PO-1', version: 4, kind: 'STANDARD', supplier: { name: 'Test factory' }, supplierCard: { contact: 'Lea' }, state: 'draft', group: 'to-send', next: 'send', sentAt: null, pieces: 40, received: 0, totalCents: 40_000, currency: 'EUR', deleted: null, sentBackReason: null, newLinkAsked: null, mailOn: true,
  made: { at: '2027-01-06T10:00:00Z', by: null, source: null }, mail: { word: 'ready', at: null, days: null, reason: null }, answer: { word: 'not_asked', at: null, date: null, reason: null, by: null }, due: { date: '2027-02-01', lateDays: 0, cameLateDays: null, cameAt: null }, invoice: null,
  details: { emailTo: 'a@factory.test', date: '2027-02-01', warehouseId: 'w', language: 'en', paymentTerms: '30 days', notes: null, minOrderCents: null }, yes: { needed: false, reason: null, limitCents: null, mayApprove: true, askedPerson: null },
  rows: [row([cell('M', { quantity: 40 })])], ...over,
}) as unknown as OrderWindow

describe('🔴 a day that is over', () => {
  const late = new Date('2027-02-02T10:00:00Z')
  it('holds the order and says the day; today itself is fine, and a draft may keep an old one', () => {
    const words = '"We want it by" says 1 Feb, and that day is over. Set a new day first'
    expect(whyNot([block()], 'send', late)).toBe(words)
    expect(whyNot([block(), block({ key: 's2', supplier: { ...block().supplier, id: 's2', name: 'Other factory' }, date: '2027-03-01' })], 'send', late)).toBe(`Test factory: ${words}`)
    expect([whyNot([block()], 'send', new Date('2027-02-01T22:00:00Z')), dayIsOver(null, late)]).toEqual([null, null])
    // Saved as a draft: the server takes no new day that is over; a draft that waited too long keeps its old one.
    const order = { id: 'o', number: 'PO-1', version: 1, status: 'DRAFT' }
    expect([whyNot([block()], 'draft', late), whyNot([block({ order })], 'draft', late), whyNot([{ ...block({ order }), date: '2027-01-30' }], 'draft', late)]).toEqual([words, null, words.replace('1 Feb', '30 Jan')])
  })
  it('in the window of an order that waited too long: the title says it', () => {
    expect(heroOf(win({}), late)).toMatchObject({ tone: 'warning', title: 'The day is over', why: expect.stringContaining('Set a new day first') })
    expect(heroOf(win({ state: 'waits_for_yes' }), late).title).toBe('The day is over')
    expect(heroOf(win({})).title).toBe('Ready to send')
  })
})

describe('🔴 the carton of the supplier, while pieces are typed', () => {
  it('says how big it is and what does not fill one', () => {
    const of = (quantity: number, casePack: number | null) => cartonOf(cell('M', { quantity, casePack }))
    expect(of(24, 12)).toEqual({ size: 12, whole: true, words: '12 pieces in one carton. 24 are 2 cartons' })
    expect(of(40, 12)).toEqual({ size: 12, whole: false, words: '12 pieces in one carton. 40 are 3 cartons and 4 more' })
    expect(of(5, 12)).toMatchObject({ whole: false, words: '12 pieces in one carton. 5 are less than one carton' })
    expect(of(0, 12)).toMatchObject({ whole: true, words: '12 pieces in one carton' })
    expect([of(40, null), of(40, 1)]).toEqual([null, null])
  })
})

describe('🔴 goods that came in earlier without a rate or a price', () => {
  type Earlier = OrderCosts['earlier'][number]
  const goods = (over: Partial<Earlier> = {}): Earlier => ({ why: 'NO_RATE', skus: ['T-M'], pieces: 6, left: 6, cameAt: '2026-06-10T10:00:00Z', rated: false, nowCents: 500, newCents: 625, ...over })
  it('the list says that nothing changes by itself', () => {
    expect(notSureWords({ orders: 1, pieces: 6, earlier: 0 }).why).not.toContain('by itself')
    expect(notSureWords({ orders: 1, pieces: 6, earlier: 6 }).why).toMatch(/^They came in without a rate or a price some time ago\. Nothing changes by itself/)
    expect(notSureWords({ orders: 2, pieces: 6, earlier: 1 })).toMatchObject({ title: '6 pieces came in, and their cost is not sure', why: expect.stringContaining('1 piece of them came in') })
  })
  it('the order says from what to what before the press, and what is missing when it is grey', () => {
    expect(earlierWords(goods(), false, NOW)).toMatchObject({ title: '6 pieces came in earlier without a rate', why: expect.stringMatching(/count at €5\.00 each.*10 Jun.*it is €6\.25\. Nothing changes until you press/), held: null })
    expect(earlierWords(goods({ rated: true, left: 1 }), false, NOW).why).toMatch(/rate of their delivery.* 1 is still here; sold pieces keep/)
    expect(earlierWords(goods({ newCents: null }), false, NOW).held).toBe('Type the rate of the day they came first')
    expect(earlierWords(goods({ newCents: null }), true, NOW).held).toBeNull()
    const noPrice = { why: 'NO_PRICE' as const, nowCents: 0 }
    expect(earlierWords(goods({ ...noPrice, newCents: null }), true, NOW)).toMatchObject({ title: '6 pieces came in earlier without a price', why: expect.stringMatching(/count at €0\.00 each\. The order has no price for T-M\..*free of charge/), held: 'Type the price in Inbound first' })
    expect(earlierWords(goods({ ...noPrice, newCents: 900 }), false, NOW)).toMatchObject({ why: expect.stringContaining('it is €9.00'), held: null })
    // Without the right to see costs: no amount, and no button.
    const hidden = earlierWords(goods({ nowCents: undefined, newCents: undefined }), false, NOW)
    expect([hidden.why.includes('€'), hidden.held]).toEqual([false, 'You need the right to see what we pay suppliers.'])
  })
})

describe('🔴 a price nobody knows', () => {
  const rows = [row([cell('S', unknown), cell('M', { quantity: 5, ...unknown })], unknown)]
  it('holds the order and says which one; a draft may wait for it', () => {
    expect(whyNot([block({ rows })], 'send')).toBe('Type the price of Test jacket Black first, or mark it "Free of charge"')
    expect(whyNot([block({ rows })], 'draft')).toBeNull()
    // The server keeps an old unknown price as 0: that is no price either.
    expect(noPriceWords([row([cell('M', { quantity: 5, unitCostCents: 0 })], { unitCostCents: 0 })])).toContain('Type the price')
    expect(rowTotal(row([cell('M', { quantity: 5, unitCostCents: 0 })], { unitCostCents: 0 }))).toBeNull()
    // Without the right to see prices: the server says it with a mark, and nobody is told to type what they cannot see.
    const hidden = row([cell('M', { quantity: 5, unitCostCents: undefined, noPrice: true })], { unitCostCents: undefined })
    expect(noPriceWords([hidden])).toBe('Test jacket Black has no price yet. A person who may see prices must type it')
    expect(noPriceWords([row([cell('M', { quantity: 5, unitCostCents: undefined })], { unitCostCents: undefined })])).toBeNull()
  })
  it('"Free of charge" is sent as a mark, counts 0, and is taken back', () => {
    const free = setFree(rows[0], true)
    expect([isFree(free), rowTotal(free), whyNot([block({ rows: [free] })], 'send')]).toEqual([true, 0, null])
    expect(linesOf([free])).toEqual([{ productId: 'p-M', sku: 'T-M', quantity: 5, freeOfCharge: true }])
    expect(noPriceWords([setFree(free, false)])).toContain('Type the price')
    // One size free, the others paid: a new price for the row does not take the gift away.
    const mixed = typeCost(setFree(row([cell('S', { quantity: 1 }), cell('M', { quantity: 2 })]), true, 0), 700)
    expect([rowTotal(mixed), linesOf([mixed]).map((l) => l.freeOfCharge === true)]).toEqual([1400, [true, false]])
    expect(rowTotal(typeCost(free, 700))).toBe(3500)
  })
  it('a paused supplier gets no new order: said before the press', () => {
    const paused = block({ supplier: { ...block().supplier, active: false } })
    expect([whyNot([paused], 'send'), whyNot([paused], 'draft')]).toEqual(['Test factory is paused: set them to Active in Suppliers first', 'Test factory is paused: set them to Active in Suppliers first'])
  })
  it('in the order\'s own window: the title, and "Type the price" as the next step', () => {
    const w = { ...win({ next: 'add_price', totalCents: null }), rows } as OrderWindow
    expect(heroOf(w)).toMatchObject({ title: 'A price is missing', why: expect.stringContaining('Test jacket Black') })
    expect(nextButton({ next: 'add_price', answer: w.answer })).toEqual({ label: 'Type the price', main: true })
  })
  it('a line without a product of ours goes along with a new order, and its price can be typed', () => {
    const b = block({ rows: [], loose: [{ sku: 'SAMPLE-1', name: 'Test sample', quantity: 2, unitCostCents: null, noPrice: true }] })
    expect([whyNot([b], 'send'), blockTotal(b)]).toEqual(['Type the price of SAMPLE-1 first, or take it out', null])
    const typed = { ...b, loose: typeLooseCost(b, 0, '12,50') }
    expect([whyNot([typed], 'send'), blockTotal(typed)]).toEqual([null, 2500])
    expect(placeBody([typed], 'send', 'REPEAT').blocks[0].lines).toEqual([{ productId: null, sku: 'SAMPLE-1', quantity: 2, unitCostCents: 1250 }])
  })
})

describe('🔴 what is typed is never another number', () => {
  it('"12,5" pieces are red and hold the buttons; "1.200" are 1200', () => {
    const r = row([cell('S', { quantity: 7 }), cell('M', { quantity: 5 })])
    const bad = typeQuantityText(r, 0, '12,5')
    expect([bad.cells[0].typed, unreadWords([bad])]).toEqual(['12,5', '"12,5" pieces of Test jacket Black, S: type a whole number'])
    expect([whyNot([block({ rows: [bad] })], 'send'), whyNot([block({ rows: [bad] })], 'draft')]).toEqual([unreadWords([bad]), unreadWords([bad])])
    // Left: the red text stays, a good one becomes the number.
    expect(settleRow(bad).cells[0].typed).toBe('12,5')
    const good = settleRow(typeQuantityText(r, 0, '1.200'))
    expect([good.cells[0].quantity, good.cells[0].typed]).toEqual([1200, undefined])
    expect(unreadWords([typeTotalText(r, '10,5')])).toContain('"10,5" pieces')
    expect(typeTotalText(r, '10').cells.map((c) => c.quantity).reduce((a, b) => a + b)).toBe(10)
  })
  it('a price that reads two ways is not the old price: nothing is saved while it stands there', () => {
    const r = row([cell('M', { quantity: 5 })])
    const bad = typeCostText(r, '1.200')
    expect([rowTotal(bad), unreadWords([bad])]).toEqual([null, '"1.200" is not a price for Test jacket Black: look at the red field'])
    expect(rowTotal(settleRow(typeCostText(r, '12,50')))).toBe(6250)
    // Emptied: not known here, and not the price from before on the server either.
    expect([rowTotal(typeCostText(r, '')), linesOf([typeCostText(r, '')])[0].unitCostCents]).toEqual([null, 0])
    const each = typeSizeCostText(row([cell('S', { quantity: 1 }), cell('M', { quantity: 1 })]), 1, '9')
    expect([rowTotal(each), each.costPerSize]).toEqual([1900, true])
  })
  it('the window of an order sees it as a change, and sends every line, also one without a product', () => {
    const w = win({ rows: [row([cell('M', { quantity: 40 }), cell('X', { productId: null, sku: 'SAMPLE-1', quantity: 1 })])] })
    const before = draftOf(w)
    expect(isChanged({ ...before, rows: [typeCostText(before.rows[0], '12,')] }, before)).toBe(true)
    expect(isChanged({ ...before, rows: [setFree(before.rows[0], true)] }, before)).toBe(true)
    expect(changeBody(w, before, before, '').items.map((i) => i.sku)).toEqual(['T-M', 'SAMPLE-1'])
  })
  it('the supplier\'s table: the same for costs, minimums and days', () => {
    const size = (label: string): SupplierSize => ({ productId: `p-${label}`, sku: `T-${label}`, label, supplierSku: null, factoryName: null, factorySize: null, costCents: 1000, moq: 50, casePack: 10, leadTimeDaysOverride: null, productionTimeDaysOverride: null, productionUnitsPerDayOverride: null, shippingTimeDaysOverride: null, isPrimary: true })
    const p = { key: 'k', name: 'Test jacket', colour: null, sku: 'T', each: [size('S'), size('M')] } as unknown as SupplierProductRow
    const bad = typeText({}, p.each, 'costCents', '1.200')
    expect([changedRows([p], bad), toCostRows([p], bad), unreadEdit([p], bad)]).toEqual([[], [], '"1.200" at Test jacket, S is no price: look at the red field'])
    expect(textOf(p.each[0], settle(bad, p.each), 'costCents')).toBe('1.200')
    const good = settle(typeText(bad, p.each, 'costCents', '12,00'), p.each)
    expect([toCostRows([p], good), unreadEdit([p], good), textOf(p.each[0], good, 'costCents')]).toEqual([[{ productIds: ['p-S', 'p-M'], costCents: 1200 }], null, undefined])
    expect(unreadEdit([p], typeText({}, [p.each[1]], 'moq', '12,5'))).toContain('no whole number')
    expect(toCostRows([p], typeText({}, p.each, 'costCents', ''))).toEqual([{ productIds: ['p-S', 'p-M'], costCents: null }])
  })
})

describe('🔴 a file', () => {
  it('days: what reads one way counts for the others; what nobody can tell is asked', () => {
    expect([readDay('2027-3-5'), readDay('15/03/2027'), readDay('3.4.2027'), readDay('3/3/27'), readDay('15 marzo 2027'), readDay('31/02/2027'), readDay('soon')]).toEqual([{ one: '2027-03-05' }, { one: '2027-03-15' }, { one: '2027-04-03' }, { one: '2027-03-03' }, { one: '2027-03-15' }, null, null])
    expect(readDay('03/04/2027')).toEqual({ day: '2027-04-03', month: '2027-03-04' })
    expect([dayOrderOf(['03/04/2027', '15/03/2027']), dayOrderOf(['03/04/2027', '03/15/2027']), dayOrderOf(['03/04/2027']), dayOrderOf(['15/03/2027', '03/15/2027'])]).toEqual(['day', 'month', null, null])
    const sheet = (date: string) => readCsv(`Order;SKU;Quantity;Date\n1;A;1.200;${date}\n2;B;12,5;03/04/2027`)
    expect(toServerCsv(sheet('15/03/2027'), typedCents).csv).toBe('groupKey,sku,quantityOrdered,expectedDeliveryDate\n1,A,1200,2027-03-15\n2,B,"12,5",2027-04-03')
    expect(toServerCsv(sheet('05/06/2027'), typedCents)).toMatchObject({ csv: '', ask: { text: '05/06/2027', day: '2027-06-05', month: '2027-05-06' } })
    expect(toServerCsv(sheet('05/06/2027'), typedCents, 'month').csv).toContain('2027-05-06')
  })
  it('a price that reads two ways is named, and an order without a currency is not made', () => {
    expect(toServerCsv(readCsv('SKU;Quantity;Cost\nA-1;5;1.200\nA-2;5;12,50'), typedCents).notRead).toEqual(['A-1: 1.200 can be 1200 or 1,2. Type 1200 or 1,2.'])
    const group = { groupKey: 'a', supplierName: null, supplierId: null, expectedDeliveryDate: null, currencyCode: null, groupErrors: [], lines: [{ sku: 'A', quantityOrdered: 1, unitCostCents: 100 }] }
    expect([canMake({ totalRows: 1, rejectedRows: 0, groups: [{ ...group, blocked: 'Write the currency' }] }), canMake({ totalRows: 1, rejectedRows: 0, groups: [group] }).length]).toEqual([[], 1])
  })
  it('lines that were left out are named', () => {
    const read = linesOfSheet(readCsv('SKU;Quantity;Cost\nA-1;12,5;3\nA-2;4;1.200\nA-3;2;3'), typedCents)
    expect(read.lines).toEqual([{ sku: 'A-2', quantity: 4 }, { sku: 'A-3', quantity: 2, unitCostCents: 300 }])
    expect(read.notRead).toEqual(['A-1: "12,5" is no number of pieces', 'A-2: the price "1.200" was not read'])
    expect(leftOut(['X-9'], read.notRead)).toBe('Not found: X-9. Not read: A-1: "12,5" is no number of pieces, A-2: the price "1.200" was not read. The other lines are in the table.')
    expect(leftOut([], [])).toBeNull()
  })
  it('the price lists of many suppliers: a price that reads two ways stays out, and is named', () => {
    const { rows, notRead } = readyRows(parsePriceList('Supplier,SKU,Cost,Minimum\nTest A,T-1,"12,50",1.200\nTest B,T-2,1.200,5\nTest C,T-3,,7'), typedCents)
    expect(rows).toEqual([{ supplierName: 'Test A', sku: 'T-1', moq: '1200', costCents: '1250' }, { supplierName: 'Test C', sku: 'T-3', moq: '7' }])
    expect(notRead).toEqual(['T-2: "1.200" is not read as a price'])
  })
  it('a price list in another currency, or with a price nobody can read, changes no cost', () => {
    const size = { productId: 'p', sku: 'T-1', label: 'M', supplierSku: null, costCents: 1000 }
    const rows = [{ key: 'k', name: 'Test jacket', colour: null, theirNumber: null, each: [size] }] as unknown as SupplierProductRow[]
    const read = (text: string) => compareList(parsePriceList(text), rows, typedCents, 'USD')
    expect(read('sku,cost,currency\nT-1,12,EUR')).toMatchObject({ changes: [], notRead: ['T-1: the price is in EUR, they sell in USD'] })
    expect(read('sku,cost\nT-1,1.200')).toMatchObject({ changes: [], notRead: ['T-1: "1.200" is not read as a price'] })
    expect(read('sku,cost,currency\nT-1,12,usd')).toMatchObject({ changes: [{ toCents: 1200 }], notRead: [] })
  })
})

describe('🔴 the mail and the yes', () => {
  it('an emptied address is a choice; an address that never was is none', () => {
    const to = (b: OrderBlock) => placeBody([b], 'send', 'HAND').blocks[0].emailTo
    expect([to(block()), to({ ...block(), emailTo: ' ' }), to({ ...block({ emailTo: null }), emailTo: '' })]).toEqual(['a@factory.test', '', null])
    // Opened again after that choice: the empty field stays the choice.
    expect(to(block({ emailTo: '' }))).toBe('')
  })
  it('who may approve is told of the second look too, and never "over the limit" when only the rate is missing', () => {
    const big = block({ rows: [row([cell('M', { quantity: 900 })])] })
    expect([needsYes(big, { ...limit, mayApprove: true }, []), yesWords(big, { ...limit, mayApprove: true }, []), yesWords(big, limit, [])]).toEqual([true, 'Over €8,000: it gets a second look, by one more press', 'Over €8,000: Test person must say yes first'])
    expect(yesWords(block({ currency: 'CNY' }), limit, [])).toBe('No rate for yuan: Test person must say yes first')
    expect(yesWords(block(), limit, [])).toBeNull()
  })
  it('the person who gives the second yes reads the sum, also without the money right', () => {
    const w = win({ state: 'waits_for_yes', totalCents: undefined, yes: { reason: 'LIMIT', mayApprove: true, approveCents: 600_000, askedPerson: null } })
    expect(heroOf(w).why).toContain('It is €6,000.00.')
  })
  it('a change they do not know is said on the list and in the window', () => {
    const o = { group: 'with-supplier', state: 'sent', deleted: null, sentAt: '2026-12-28T10:00:00Z', mail: { word: 'change_not_told', at: null, to: null, reason: null, days: null } } as unknown as OrderRow
    expect(mailLines(o)).toMatchObject({ second: 'They do not know the change', tone: 'warning' })
    expect(heroOf(win({ next: 'by_hand', group: 'with-supplier', state: 'sent', mailOn: false, mail: { word: 'change_not_told' } }))).toMatchObject({ title: 'They do not know the change', why: expect.stringContaining('I sent it') })
    expect(heroOf(win({ next: 'send_again', group: 'with-supplier', state: 'sent', mail: { word: 'change_failed', reason: null } })).title).toBe('They do not know the change')
    expect(heroOf(win({ mailOn: false })).why).toContain('sending is switched off')
  })
  it('"Send again" is its own answer, and the Chinese supplier gets the English PDF', () => {
    const r = { outcome: 'NOT_SENT', title: 'x', words: 'x', code: null } as unknown as SendResult
    expect(afterMail(r, { state: 'SENT', to: 'a@factory.test' } as MailResult)).toMatchObject({ outcome: 'SENT', title: 'Sent to a@factory.test' })
    expect(afterMail(r, { state: 'FAILED', reason: 'NO_ANSWER', reasonWords: 'No answer.' } as MailResult)).toMatchObject({ outcome: 'NOT_SENT', code: 'NO_ANSWER', words: 'No answer.' })
    expect(['en', 'it', 'zh'].map(pdfLocale)).toEqual(['en', 'it', 'en'])
  })
})

describe('questions and filters', () => {
  it('🔴 "Delete for good" can be answered: the question window refuses one that hides what it does', () => {
    for (const q of [deleteOrdersQuestion(['PO-1']), deleteOrdersQuestion(['PO-1', 'PO-2']), deleteSupplierQuestion('Test factory'), leaveQuestion('Two costs are not saved.'), freeQuestion(3, ['T-M'])]) expect(validateImpact(q), q.title).toEqual([])
    expect(deleteOrdersQuestion(['PO-1', 'PO-2']).confirmPhrase).toBe('2 orders')
  })
  it('orders by their state; the old links name one', () => {
    expect([parseOrders('status=REVIEW'), parseOrders('status=CANCELLED')].map((s) => [s.view, s.states])).toEqual([['to-send', ['waits_for_yes']], ['all', ['cancelled']]])
    const s = parseOrders('view=all&state=confirmed,nope,declined&cost=not_sure')
    expect([s.states, s.cost, filterCount(s)]).toEqual([['confirmed', 'declined'], 'not_sure', 2])
    expect(decodeURIComponent(boardUrl(s))).toContain('state=confirmed,declined&cost=not_sure')
  })
  it('the last price stands beside the typed one when it is far away', () => {
    expect([awayFromLast(1150, 1000), awayFromLast(1100, 1000), awayFromLast(800, 1000), awayFromLast(null, 1000), awayFromLast(1000, null)]).toEqual([15, null, -20, null, null])
  })
})

describe('🔴 a paper of the order that shows what we pay', () => {
  it('says why it does not open, and does not call a file an invoice or a quote when nobody said it is one', () => {
    expect(fileHeld({ href: '/a.pdf', kind: 'QUOTE' })).toBeNull()
    expect(fileHeld({ href: null, kind: 'INVOICE' })).toBe('You may not see what we pay.')
    for (const kind of ['QUOTE', 'PROFORMA', undefined]) expect(fileHeld({ href: null, kind })).toBe('This file can show what we pay. You may not see that.')
  })
})
