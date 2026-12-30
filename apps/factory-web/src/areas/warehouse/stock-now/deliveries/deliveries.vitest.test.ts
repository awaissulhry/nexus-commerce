import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { opensStockList, stockRights, stockTabsFor } from '../model'
import { cameRow, comingRow, customerRow, deliveries, deliveryFacts, dueLine, leatherLine } from './fixtures'
import { cannotGo, asJpegs } from './photos'
import { CustomerWindow, type CustomerState } from './view/CustomerWindow'
import { bodyOf, cameHeld, comesOver, comesShort, draftOf, groupsOf, hidesFromList, leatherOpen, newHide, oddHideOf, numberOf, stateOf, staysAsked, supplierReads, troubleOf, type CameDraft, typed, unread, wrongArea, wrongHides } from './model'
import { compareDecimals, multiplyDecimals, subtractDecimals, sumDecimals } from './numbers'
import { CameWindow } from './view/CameWindow'
import { DeliveriesView, type DeliveriesModel } from './view/DeliveriesView'
import { TakeBackWindow } from './view/TakeBackWindow'

// The window's own place in the page is not drawn on a server: what it holds is.
vi.mock('../../../../lib/window-shell/view/WindowShell', () => ({
  WindowShell: ({ title, subtitle, act, more, children }: { title: string; subtitle?: string; act?: { words: string; held?: string | null } | null; more?: unknown; children: unknown }) => createElement('section', null, title, ' ', subtitle, children as never, more as never, act ? createElement('button', null, act.words, ' | ', act.held ?? 'goes') : null),
}))

/** Stock › Deliveries: the groups of the list, what the window "It came…" fills in, sends and tells, and who sees which button. */
const nothing = () => undefined
const render = (node: ReactElement, locale: 'en' | 'it' = 'en') => renderToStaticMarkup(createElement(I18nProvider, { locale, messages: {}, children: node } as never))
const WAREHOUSE = ['inventory.stock.view', 'inventory.receive', 'inventory.reverse', 'inventory.counts.view', 'purchasing.view', 'tasks.manage']
const PLANNER = ['inventory.stock.view', 'purchasing.view', 'tasks.manage']

describe('the tabs of Stock', () => {
  it('are the pages at their old addresses; an address with another question opens the long list', () => {
    expect(stockTabsFor(new Set(WAREHOUSE)).map((tab) => tab.path)).toEqual(['/warehouse/stock', '/warehouse/receipts', '/warehouse/counts', '/warehouse/moves'])
    expect(stockTabsFor(new Set(PLANNER)).map((tab) => tab.id)).toEqual(['now', 'deliveries', 'history'])
    expect(opensStockList('deliveries', new URLSearchParams('came=po-31'))).toBe(false)
    expect(opensStockList('deliveries', new URLSearchParams('show=late'))).toBe(false)
    expect(opensStockList('deliveries', new URLSearchParams('view=posted'))).toBe(true)
    expect(opensStockList('deliveries', new URLSearchParams('list=all'))).toBe(true)
  })
})

describe('exact numbers', () => {
  it('adds, takes away and compares as written, never as a browser number', () => {
    expect(sumDecimals(['0.1', '0.2'])).toBe('0.3')
    expect(subtractDecimals('300', '280.5')).toBe('19.5')
    expect(compareDecimals('9.9999', '10')).toBe(-1)
    expect(multiplyDecimals('12', '5', 100)).toBe('0.6')
    expect([numberOf('4,12'), numberOf(' 60 '), numberOf('0'), numberOf(''), numberOf('-1'), numberOf('1.23456')]).toEqual(['4.12', '60', '0', null, null, null])
    // A thousand and more, or one and a bit: asked, and the field shows a number so that it comes back.
    expect([numberOf('1,250'), numberOf('1.250'), numberOf('1.250,5'), numberOf(typed('12.1250', true)), numberOf(typed('1250.0000', false))]).toEqual([null, null, '1250.5', '12.125', '1250'])
    expect([unread('1,250', { key: 'x' }), unread('1,250', { key: 'x' }, 'Lining'), unread('y', { key: 'x' })]).toEqual([{ key: 'twoWays', params: { small: '1,2500', large: '1250' } }, { key: 'twoWaysOf', params: { thing: 'Lining', small: '1,2500', large: '1250' } }, { key: 'x' }])
  })
})

describe('the list', () => {
  const list = deliveries({
    coming: [comingRow({ purchaseOrderId: 'po-28', daysLate: 2, day: '2026-12-20' }), comingRow(), comingRow({ purchaseOrderId: 'po-40', day: '2026-12-30' })],
    fromCustomers: [customerRow()],
    came: [cameRow(), cameRow({ receiptId: 'gr-2', state: 'NOT_GOOD', notGood: 1, badDelivery: { id: 'cl-1', number: 'SEED-CL-1', status: 'SENT' } }), cameRow({ receiptId: 'gr-3', state: 'NO_ORDER', order: null, mayTakeBack: false })],
  })
  it('stands as late, today, later, from customers, waiting and came', () => {
    const all = groupsOf(list, 'all')
    expect([all.late, all.today, all.next, all.customers, all.waits, all.came].map((rows) => rows.length)).toEqual([1, 1, 1, 1, 1, 2])
    const late = groupsOf(list, 'late')
    expect([late.late.length, late.today.length, late.came.length]).toEqual([1, 0, 0])
    expect(groupsOf(list, 'bad').came.map((row) => row.receiptId)).toEqual(['gr-2'])
    expect(groupsOf(list, 'customers').customers).toHaveLength(1)
  })

  const model = (permissions: readonly string[], over: Partial<DeliveriesModel> = {}): DeliveriesModel => ({ prefix: '/w/SCA', permissions, rights: stockRights(permissions), counts: { deliveries: 2, counts: 0 }, list, failed: false, q: '', show: 'all', notice: null, notes: [], ...over })
  it('gives each person the button they may press', () => {
    const html = render(createElement(DeliveriesView, { model: model(WAREHOUSE), onAction: nothing }))
    for (const text of ['Seed Zips', '2 days late', 'comes today', 'order SEED-SO-0112 waits for it', 'they wrote: 2 boxes on the way', 'It came…', 'Tell the buyer…', 'Seed Racing, a customer', '1 thing not good', 'Bad delivery', 'Take back…', 'Goods without an order…', 'place A4-1']) expect(html).toContain(text)
    expect(html).not.toContain('Ask them…')
    const reader = render(createElement(DeliveriesView, { model: model(PLANNER, { list: { ...list, coming: list.coming.map((row) => ({ ...row, mayReceive: false })), fromCustomers: [], came: list.came.map((row) => ({ ...row, mayTakeBack: false })) } }), onAction: nothing }))
    for (const text of ['It came…', 'Take back…', 'Goods without an order…', 'Goods came in…']) expect(reader).not.toContain(text)
    expect(render(createElement(DeliveriesView, { model: model([...PLANNER, 'purchasing.send']), onAction: nothing }))).toContain('Ask them…')
  })

  it('"that is all" stands last with who and when, and only with its way back', () => {
    const said = (over = {}) => render(createElement(DeliveriesView, { model: model(WAREHOUSE, { list: deliveries({ coming: [], fromCustomers: [customerRow({ saidAll: { at: '2026-12-22T10:00:00.000Z', by: 'Seed Walter' }, waits: false, ...over })] }) }), onAction: nothing }))
    for (const text of ['That is all, said Seed Walter on', 'nothing more comes', 'More comes after all']) expect(said()).toContain(text)
    expect(said()).not.toContain('It came…')
    expect(said({ mayReceive: false })).not.toContain('More comes after all')
    // Something else of the order is still to come: both, and it says of what it was said.
    for (const text of ['It came…', 'For the rest: That is all, said Seed Walter on', 'More comes after all']) expect(said({ waits: true })).toContain(text)
    expect(said({ saidAll: { at: '2026-12-22T10:00:00.000Z', by: null } })).toContain('That is all, said on')
  })

  it('nothing waits: one sentence and the first button', () => {
    const html = render(createElement(DeliveriesView, { model: model(WAREHOUSE, { list: deliveries({ coming: [] }) }), onAction: nothing }))
    expect(html).toContain('No delivery is on its way.')
    expect(html).toContain('Goods without an order…')
  })
})

describe('"It came…"', () => {
  const facts = deliveryFacts({ lines: [dueLine(), dueLine({ purchaseOrderLineId: 'pl-3', item: { ...dueLine().item, id: 'it-pull', name: 'Puller' }, open: '300.0000', ordered: '300.0000', supplierCode: null })] })
  const draft = draftOf(facts, true)
  const change = (id: string, next: Partial<CameDraft['lines'][number]>, over: Partial<CameDraft> = {}): CameDraft => ({ ...draft, ...over, lines: draft.lines.map((line) => (line.id === id ? { ...line, ...next } : line)) })

  it('is filled in as ordered: one press sends it, nobody is written to', () => {
    expect(draft).toMatchObject({ paper: 'DN 4471', tell: 'MAIL' })
    expect(draft.lines.map((line) => line.came)).toEqual(['60', '300'])
    expect(cameHeld(facts, draft)).toBeNull()
    expect(supplierReads(facts, draft)).toBeNull()
    expect(bodyOf(facts, draft, 2)).toEqual({ purchaseOrderId: 'po-31', version: 3, lines: [{ purchaseOrderLineId: 'pl-1', came: '60' }, { purchaseOrderLineId: 'pl-3', came: '300' }], supplierDdtNumber: 'DN 4471', supplierDdtDate: '2026-12-21', shipNoticeId: 'sn-1', tell: 'LATER', ask: 'REPLACEMENT', contactId: 'ct-1', word: null, photos: 0 })
  })

  it('less and not good: the supplier reads both, the press sends what is different only', () => {
    const wrong = { ...change('pl-3', { came: '280' }), lines: change('pl-3', { came: '280' }).lines.map((line) => (line.id === 'pl-1' ? { ...line, notGood: { fault: 'BROKEN' as const, quantity: '12', word: 'The slider falls off.' } } : line)) }
    expect(stateOf(facts.lines[1]!, wrong.lines[1]!)).toMatchObject({ came: '280', missing: '20', more: null, bad: null })
    expect(troubleOf(facts, wrong)).toEqual({ notGood: [expect.objectContaining({ quantity: '12', fault: 'BROKEN' })], missing: [expect.objectContaining({ quantity: '20', name: 'Puller' })] })
    const reads = supplierReads(facts, wrong)!
    expect(reads).toContain('- 12 pcs Zip red, 40 cm (code Z-40): broken or faulty. The slider falls off.')
    expect(reads).toContain('- 20 pcs Puller')
    const body = bodyOf(facts, wrong, 2)
    expect(body).toMatchObject({ tell: 'MAIL', photos: 2, lines: [{ came: '60', notGood: { fault: 'BROKEN', quantity: '12', word: 'The slider falls off.' } }, { came: '280' }] })
  })

  it('waits with a reason: no number, more bad than came, more than ordered without a word why, nothing at all', () => {
    expect(cameHeld(facts, change('pl-1', { came: '' }))?.key).toBe('came.held.number')
    expect(cameHeld(facts, change('pl-1', { notGood: { fault: 'BROKEN', quantity: '61', word: '' } }))?.key).toBe('came.held.bad')
    expect(cameHeld(facts, change('pl-1', { came: '75' }))?.key).toBe('came.held.more')
    expect(cameHeld(facts, change('pl-1', { came: '75', moreReason: 'They sent more.' }))).toBeNull()
    expect(cameHeld(facts, { ...draft, lines: draft.lines.map((line) => ({ ...line, came: '0' })) })?.key).toBe('came.held.nothing')
  })

  it('a person who may not write to the supplier tells nobody; without an address nobody told them, until a person says so', () => {
    expect(draftOf(deliveryFacts({ may: { tell: false, takeBack: false, photos: false, letter: false } }), false).tell).toBe('LATER')
    expect(draftOf(deliveryFacts({ mail: { ready: false, why: 'NO_CONTACT' }, contact: null }), false).tell).toBe('LATER')
  })
})

it('leather ordered by its area is complete within what the company lets differ, and the window says why', () => {
  const line = leatherLine({ uom: 'FT2', ordered: '150.0000', open: '150.0000', hides: 3, overPct: '2', underPct: '2', toleranceFrom: 'LEATHER' })
  const facts = deliveryFacts({ lines: [line] })
  const state = (area: string) => stateOf(line, { ...draftOf(facts, false).lines[0]!, way: 'SUM', sum: { area, hides: '3' } })
  expect(state('149.25')).toMatchObject({ within: '0.75', missing: null, more: null })
  expect(state('145')).toMatchObject({ within: null, missing: '5' })
  expect(state('150')).toMatchObject({ within: null, missing: null })
  expect(state('155')).toMatchObject({ within: null, more: '5' })
})

describe('leather an order counts by the hide', () => {
  // Twenty hides, thought to be 50 ft² each.
  const line = leatherLine({ uom: 'FT2', ordered: '1000.0000', open: '1000.0000', hides: 20, countsHides: true })
  const facts = deliveryFacts({ lines: [line] })
  const summed = (area: string, hides: string, extra = {}) => ({ ...draftOf(facts, false), lines: [{ ...draftOf(facts, false).lines[0]!, way: 'SUM' as const, sum: { area, hides }, ...extra }] })
  const state = (area: string, hides: string) => stateOf(line, summed(area, hides).lines[0]!)

  it('the window proposes the area and the number; complete with the last hide, whatever they measure', () => {
    expect(draftOf(facts, false).lines[0]!.sum).toEqual({ area: '1000', hides: '20' })
    for (const area of ['1000', '930', '1180']) expect(state(area, '20')).toMatchObject({ missing: null, more: null })
    expect(state('931', '19')).toMatchObject({ missing: '1', missingUom: 'HIDE', more: null })
    expect(state('1100', '22')).toMatchObject({ missing: null, more: '2' })
    expect(supplierReads(facts, summed('931', '19'))).toContain('1')
    expect(cameHeld(facts, summed('930', '20'))).toBeNull()
  })

  it('asks once about a size no hide has: the number of hides typed as their area', () => {
    expect(cameHeld(facts, summed('20', '20'))).toEqual({ key: 'came.held.odd', params: { thing: expect.any(String) } })
    expect(oddHideOf(line, summed('20', '20').lines[0]!)).toMatchObject({ each: '1' })
    const sure = oddHideOf(line, summed('20', '20').lines[0]!)!.of
    expect(cameHeld(facts, summed('20', '20', { sure }))).toBeNull()
    // The yes was for those numbers; other odd ones are asked again.
    expect(cameHeld(facts, summed('21', '20', { sure }))).toMatchObject({ key: 'came.held.odd' })
    expect(oddHideOf(leatherLine({ uom: 'M2', open: '', hides: null }), summed('5', '1').lines[0]!)).toBeNull()
    // Against the hides of the order itself: 4 of 52,5 ft² are ordered, 21 ft² for four has a digit too few; a small or a large one is no mistake.
    const cow = leatherLine({ uom: 'FT2', open: '210', hides: 4 })
    expect(['21', '100', '210', '400', '2100'].map((area) => oddHideOf(cow, summed(area, '4').lines[0]!) !== null)).toEqual([true, false, false, false, true])
    expect(['', '4,1', 'abc', '0', '1.234'].map(wrongArea)).toEqual([false, false, true, true, false])
    expect(['', '4', '2,5', '0', 'x'].map(wrongHides)).toEqual([false, false, true, true, true])
    const each = { ...summed('', ''), lines: [{ ...summed('', '').lines[0]!, way: 'EACH' as const, hides: [newHide({ area: '48' }), newHide({ area: '480' })] }] }
    expect(cameHeld(facts, each)).toMatchObject({ key: 'came.held.odd' })
  })
})

describe('leather', () => {
  const facts = deliveryFacts({ lines: [leatherLine()] })
  const draft = draftOf(facts, true)
  const own = draft.lines[0]!
  const withLine = (next: Partial<typeof own>): CameDraft => ({ ...draft, lines: [{ ...own, ...next }] })

  it('a line for each hide that was ordered; nothing is sent before one is measured', () => {
    expect(own.hides).toHaveLength(3)
    expect(leatherOpen(facts, draft)).toEqual(['Cowhide, White'])
    expect(cameHeld(facts, draft)).toEqual({ key: 'came.held.did', params: { thing: 'Cowhide, White' } })
  })

  it('the chosen way says so in the reader’s language', () => {
    const model = { facts: { status: 'ready' as const, value: facts }, draft, photos: [], paperPhotos: [], busy: false, problem: null }
    const html = (locale: 'en' | 'it') => render(createElement(CameWindow, { model: model as never, actions: {} as never }), locale)
    expect(html('it')).toContain('Selezionata')
    expect(html('en')).toContain('Selected')
  })

  it('hides nobody wrote down are not missing: the supplier hears nothing before a person says that none of them came', () => {
    const two = deliveryFacts({ lines: [dueLine(), leatherLine()] })
    const start = draftOf(two, true)
    expect(troubleOf(two, start).missing).toEqual([])
    expect(supplierReads(two, start)).toBeNull()
    expect(cameHeld(two, start)?.key).toBe('came.held.did')
    const none = { ...start, lines: start.lines.map((line) => (line.id === 'pl-2' ? { ...line, way: 'NONE' as const } : line)) }
    expect(cameHeld(two, none)).toBeNull()
    expect(troubleOf(two, none).missing).toHaveLength(1)
    expect(bodyOf(two, none, 0).lines[1]).toEqual({ purchaseOrderLineId: 'pl-2', hides: [] })
  })

  it('each hide with its number, area and quality; a bad one alone goes on hold; a little less is no difference', () => {
    const hides = [newHide({ area: '4,12', grade: 'A' }), newHide({ area: '4', supplierCode: 'T-2', notGood: { fault: 'BROKEN', word: 'a hole' } }), newHide({ area: '3,5' }), newHide()]
    const typedIn = withLine({ hides })
    expect(stateOf(facts.lines[0]!, typedIn.lines[0]!)).toMatchObject({ came: '11.62', missing: null, bad: '4' })
    expect(bodyOf(facts, typedIn, 0).lines[0]).toEqual({
      purchaseOrderLineId: 'pl-2',
      hides: [
        { area: '4.12', supplierCode: null, grade: 'A' },
        { area: '4', supplierCode: 'T-2', grade: null, notGood: { fault: 'BROKEN', word: 'a hole' } },
        { area: '3.5', supplierCode: null, grade: null },
      ],
    })
  })

  it('only the sum, or their list read into the same lines', () => {
    expect(bodyOf(facts, withLine({ way: 'SUM', sum: { area: '58,2', hides: '14' } }), 0).lines[0]).toEqual({ purchaseOrderLineId: 'pl-2', sum: { area: '58.2', hides: 14 } })
    expect(cameHeld(facts, withLine({ way: 'SUM', sum: { area: '12', hides: '' } }))?.key).toBe('came.held.hides')
    const list = hidesFromList('T-1 4,12 A\nT-2 3.96 Z', facts.grades, true)
    expect(list.hides.map(({ supplierCode, area, grade }) => [supplierCode, area, grade])).toEqual([['T-1', '4,12', 'A'], ['T-2', '3,96', null]])
  })
})

describe('a customer who sends less', () => {
  const lines = [{ item: { id: 'it-logo', code: 'LOGO', name: 'Their logo', tracking: 'LOT' }, colour: null, uom: 'ROLL' as const, open: '50.0000', came: true, place: null }]
  const state = (over: Partial<CustomerState> = {}): CustomerState => ({ orderId: 'so-112', facts: { order: { id: 'so-112', number: 'SEED-SO-0112', companyId: 'co-a' }, customer: { id: 'cu-1', name: 'Seed Racing' }, site: { id: 's-1', code: 'A1', name: 'Seed plant' }, lines, places: [{ id: 'p-1', code: 'A4-1', name: 'Rack' }] }, readFailed: false, came: ['48'], thatIsAll: false, placeId: 'p-1', paper: '', busy: false, problem: null, ...over })
  const html = (over: Partial<CustomerState> = {}, locale: 'en' | 'it' = 'en') => {
    const now = state(over)
    return render(createElement(CustomerWindow, { state: now, held: null, short: comesShort(now.facts!.lines, now.came), asked: staysAsked(now.facts!.lines, now.came).map((line) => line.item.name), onCame: nothing, onNext: nothing, onPress: nothing, onRetry: nothing, onClose: nothing }), locale)
  }
  it('is asked only when less is typed than was due', () => {
    expect([['48'], ['50'], ['50,0'], [''], ['60'], ['x']].map((came) => comesShort(lines, came))).toEqual([true, false, false, true, false, true])
    expect([['48'], ['50,0'], [''], ['60'], ['x']].map((came) => comesOver(lines, came))).toEqual([false, false, false, true, false])
    expect(html()).toContain('That is all: nothing more comes for this order')
    expect(html({ came: ['50'] })).not.toContain('That is all')
    expect(html({}, 'it')).toContain('È tutto: per questo ordine non arriva altro')
  })
  it('with nothing today the button says what it does', () => {
    expect(html({ came: [''], thatIsAll: true })).toContain('That is all, go on')
    expect(html({ came: ['48'], thatIsAll: true })).not.toContain('That is all, go on')
  })
  it('says what stays asked: a material of which nothing came', () => {
    const both = { ...state().facts!, lines: [...lines, { ...lines[0]!, item: { ...lines[0]!.item, id: 'it-zip', name: 'Their zip' }, open: '30.0000', came: false }] }
    expect(html({ facts: both, came: ['48', ''], thatIsAll: true })).toContain('Nothing of this came: Their zip. It is still asked from the customer.')
    expect(html({ facts: both, came: ['48', '30'], thatIsAll: true })).not.toContain('Nothing of this came')
    expect(html({ facts: both, came: ['48', ''] })).not.toContain('Nothing of this came')
    expect(staysAsked(both.lines, ['', '0']).map((line) => line.item.id)).toEqual(['it-zip'])
  })
})

describe('photos that do not open here', () => {
  const photo = (name: string, type: string) => new File(['made-up'], name, { type })
  it('are counted, whatever the phone calls them; one that no browser opens stays as it was', async () => {
    const photos = [photo('a.jpg', 'image/jpeg'), photo('IMG_1.HEIC', ''), photo('b', 'image/heif')]
    expect(cannotGo(photos)).toBe(2)
    expect(await asJpegs(photos)).toEqual(photos)
  })
})

describe('"Take back…" of a delivery', () => {
  const window = (takenBack: 'WAITS' | 'GOES' | 'STAYS' | null, locale: 'en' | 'it' = 'en') =>
    render(createElement(TakeBackWindow, { state: { row: cameRow({ order: takenBack && { id: 'po-27', number: 'SEED-PO-0027', takenBack } }), used: { possible: true, blockers: [] }, readFailed: false, reason: '', busy: false, problem: null }, prefix: '/w/SCA', onReason: nothing, onPress: nothing, onClose: nothing }), locale)

  it('says what becomes of its order: one that came first waits again, one written for these goods goes too, or stays for the office', () => {
    expect(window('WAITS')).toContain('order SEED-PO-0027 waits for them again')
    expect(window('GOES')).toContain('Order SEED-PO-0027 was written for them, so it goes too.')
    expect(window('GOES', 'it')).toContain('si annulla anche quello')
    expect(window('STAYS')).toContain('the office decides about it')
    for (const own of [window('GOES'), window('STAYS'), window(null)]) {
      expect(own).toContain('Goods without an order…')
      expect(own).not.toContain('waits for them')
    }
  })
})
