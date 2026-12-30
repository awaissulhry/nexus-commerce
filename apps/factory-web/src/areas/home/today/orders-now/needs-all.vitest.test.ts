import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../lib/i18n/locales'
import { catalogueFor, createTranslator } from '../../../../lib/i18n/messages'
import type { TodayAnswer, TodayItem } from '../model'
import { needHref, ordersOf, plainAmount } from '../print-needs/model'
import { basketThere, firstStepsOf, floorStill, mayReady, notBegun, printsNext, toReadyOf } from './FactoryReady'
import { ROLE_TEMPLATES } from '@nexus/factory-domain/auth/roles/templates'
import { KIND_RULES } from '@nexus/factory-domain/insights/attention'
import { ORDER_LIFE } from '@nexus/factory-domain/sales/order-life'
import { productProtectionWords, quoteOrderWaitsWords } from '@nexus/factory-domain/insights/words'
import { queueItem } from '../links'
import { sentenceText } from '../words'
import { needKeyOf } from './model'
import { inReadingOrder, numbersOf, onePerOrder, pointsOf } from './one-order'
import { pressOf } from './press'
import { alertsOf, forAllOf, MINE, queueOf } from './my-queue'

const item = (key: string, category: TodayItem['category']) => ({ key, category }) as TodayItem
const answer = (items: TodayItem[], alerts = 0, nextCursor: string | null = null, first: TodayItem[] = []): Pick<TodayAnswer, 'items' | 'nextCursor' | 'counts' | 'first'> => ({
  first,
  items,
  nextCursor,
  counts: { total: items.length, now: 0, tiles: [{ tile: 'ALERT', count: alerts, complete: true }], byKind: [] },
})

describe('"Needs you" counts everything only this person can solve', () => {
  it('what they are asked to decide, their tasks, where they were named: each once; the alerts are only counted', () => {
    const mine = queueOf([answer([item('a', 'APPROVAL'), item('x', 'ALERT')], 4), answer([item('t', 'TASK'), item('a', 'APPROVAL')], 4), answer([item('m', 'MENTION')], 0, 'next')])
    expect(mine.items.map((row) => row.key)).toEqual(['a', 't', 'm'])
    expect([mine.alerts, mine.more]).toEqual([4, true])
    expect(queueOf([answer([])])).toEqual({ items: [], first: new Set(), more: false, alerts: 0, urgent: 0 })
  })

  it('the line of the alerts says how many of them are urgent: nothing red hides behind a quiet word', () => {
    const red = (urgentAlerts: number) => ({ ...answer([], 20), counts: { ...answer([], 20).counts, urgentAlerts } })
    expect(queueOf([red(10), red(10), answer([], 20)])).toMatchObject({ alerts: 20, urgent: 10 })
    expect(readFileSync(new URL('./OrdersNow.tsx', import.meta.url), 'utf8')).toContain("mine.value.urgent > 0 ? <strong className=\"fw-onow-red\">, {t('orders.moreUrgent', { count: mine.value.urgent })}</strong>")
  })

  it('the list behind counts as Today does: so many for the reader, so many for everybody', () => {
    const accident = item('ACCIDENT_REPORTED:i-1', 'ALERT')
    expect([alertsOf(answer([], 20)), alertsOf(answer([], 20, null, [accident])), alertsOf(answer([], 0))]).toEqual([20, 19, 0])
    expect(queueOf([answer([], 20, null, [accident])]).alerts).toBe(19)
    // Who does none of the orders' acts reads the alerts in "Needs you" itself: their list says one number too.
    const of = (key: string) => forAllOf(answer([], 20), ROLE_TEMPLATES.find((role) => role.key === key)!.permissions)
    expect(Object.fromEntries(['owner', 'sales', 'quality_inspector', 'maintenance', 'hr'].map((key) => [key, of(key)]))).toEqual({ owner: 20, sales: 20, quality_inspector: 0, maintenance: 0, hr: 0 })
    for (const locale of LOCALES) {
      const t = createTranslator(locale, catalogueFor(locale, 'home', 'office'))
      expect([t('today.band.forYou', { count: 12 }), t('today.band.forAll', { count: 20 })], locale).toEqual(locale === 'en' ? ['12 for you', '20 for everybody'] : ['12 per te', '20 per tutti'])
    }
  })

  it('on a phone what waits for the reader stands before the factory, in the page itself: the Tab key and a reader\'s voice meet it first', () => {
    const page = readFileSync(new URL('./OrdersNow.tsx', import.meta.url), 'utf8')
    expect(page).toContain(': narrow ? [needsYou, factoryNow, lastChanges] : [factoryNow, needsYou, lastChanges]}')
    // In a new factory its first step stands before the empty numbers, on every screen.
    expect(page.indexOf('{anew ? needsYou : null}')).toBeLessThan(page.indexOf('<OfficeTiles'))
    // The look never says another order than the page.
    expect(readFileSync(new URL('./orders-now.css', import.meta.url), 'utf8')).not.toMatch(/(^|[\s;{])order:/)
  })

  it('a yes that must be asked again is a row of who asked, never an alert for everybody', () => {
    expect(MINE).toContain(KIND_RULES.YES_AGAIN.category)
    const mine = queueOf([answer([item('YES_AGAIN:t-1', KIND_RULES.YES_AGAIN.category)])])
    expect([mine.items.map((row) => row.key), mine.alerts]).toEqual([['YES_AGAIN:t-1'], 0])
  })

  it('whose turn it is with a return, a repair or a missing delivery note is a row of who does it, never only a number', () => {
    for (const kind of ['RETURN_TURN', 'REPAIR_TURN', 'NOTE_MISSING'] as const) expect(MINE, kind).toContain(KIND_RULES[kind].category)
  })

  it('a yes of a customer whose order waits: what it waits for, and the press that makes it; several: how many', () => {
    expect(MINE).toContain(KIND_RULES.QUOTE_ORDER_WAITS.category)
    const row = (reason: Parameters<typeof quoteOrderWaitsWords>[0]['reason'], count = 1) => ({ key: 'QUOTE_ORDER_WAITS:q-1', kind: 'QUOTE_ORDER_WAITS', words: quoteOrderWaitsWords({ customer: 'Seed Racing', number: 'QT-DEMO-2', count, reason }) }) as unknown as TodayItem
    const said = (locale: 'en' | 'it', item: TodayItem) => [sentenceText(item, createTranslator(locale, catalogueFor(locale, 'home', 'office')), locale), createTranslator(locale, catalogueFor(locale, 'today', 'office'))(`orders.press.${pressOf(item)}`)]
    expect(said('en', row('PO_NUMBER_REQUIRED'))).toEqual(['Seed Racing said yes to QT-DEMO-2: the order waits for their number.', 'Make the order…'])
    expect(said('it', row('PO_NUMBER_REQUIRED'))).toEqual(['Seed Racing ha detto sì a QT-DEMO-2: l’ordine aspetta il loro numero.', 'Fai l’ordine…'])
    expect(said('en', row('SEVERAL', 3))[0]).toBe('Seed Racing said yes to 3 quotes: their orders wait.')
    expect(pressOf(row('SEVERAL', 3))).toBe('OPEN')
    for (const reason of ['PO_NUMBER_REQUIRED', 'ACCOUNT_ON_HOLD', 'NO_SALES_ORDER_SERIES', 'NOT_MADE', 'SEVERAL'] as const) for (const locale of ['en', 'it'] as const) expect(said(locale, row(reason, 2)).join(' '), `${locale} ${reason}`).not.toMatch(/QUOTE_ORDER_WAITS|[{}€$]/)
  })

  it('products nobody spoke about: a row of who may answer, with their number and the door to the list where one press answers for many', () => {
    expect(MINE).toContain(KIND_RULES.PRODUCT_PROTECTION.category)
    const row = (count: number) => ({ key: 'PRODUCT_PROTECTION:c-1', kind: 'PRODUCT_PROTECTION', category: KIND_RULES.PRODUCT_PROTECTION.category, severity: 'MEDIUM', state: 'OPEN', decide: KIND_RULES.PRODUCT_PROTECTION.decide, companyId: 'c-1', siteId: null, record: { type: 'Company', id: 'c-1', label: 'SCA' }, words: productProtectionWords({ count }) }) as unknown as TodayItem
    const mine = queueOf([answer([row(7)], 4)])
    expect([mine.items.map((one) => one.key), mine.alerts]).toEqual([['PRODUCT_PROTECTION:c-1'], 4])
    // It stands with what is to be done now, not behind "When you can" nor with what waits for others.
    const read = inReadingOrder(onePerOrder(pointsOf({ prices: [], lacks: [], needs: [], needKey: needKeyOf, items: mine.items, numbers: numbersOf([]) })))
    expect([read.now.length, read.later.length, read.others.length]).toEqual([1, 0, 0])
    expect(queueItem(row(7), '/w/SCA').href).toBe('/w/SCA/products/styles?f=ppe%3ANOT_SAID')
    // Two companies have some: each row has the company's name and opens its own list.
    const named = { ...row(7), state: 'OF_COMPANY', words: productProtectionWords({ count: 7, company: 'Seed B' }) } as unknown as TodayItem
    expect(queueItem(named, '/w/SCA').href).toBe('/w/SCA/products/styles?f=ppe%3ANOT_SAID%3Bcompany%3Ac-1')
    expect(LOCALES.map((locale) => sentenceText(named, createTranslator(locale, catalogueFor(locale, 'home', 'office')), locale))).toEqual(LOCALES.map((locale) => (locale === 'en' ? '7 products of Seed B: do they protect the rider?' : '7 prodotti di Seed B: proteggono chi li indossa?')))
    for (const [locale, one, many, press] of [['en', '1 product: does it protect the rider?', '7 products: do they protect the rider?', 'Answer…'], ['it', '1 prodotto: protegge chi lo indossa?', '7 prodotti: proteggono chi li indossa?', 'Rispondi…']] as const) {
      const home = createTranslator(locale, catalogueFor(locale, 'home', 'office'))
      expect([sentenceText(row(1), home, locale), sentenceText(row(7), home, locale)]).toEqual([one, many])
      expect(createTranslator(locale, catalogueFor(locale, 'today', 'office'))(`orders.press.${pressOf(row(7))}`)).toBe(press)
    }
  })

  it('where a person was hurt is a row before everything, and no alert that is counted a second time', () => {
    const accident = item('ACCIDENT_REPORTED:i-1', 'ALERT')
    const mine = queueOf([answer([item('a', 'APPROVAL')], 4, null, [accident]), answer([item('t', 'TASK')], 4, null, [accident])])
    expect(mine.items.map((row) => row.key)).toEqual(['ACCIDENT_REPORTED:i-1', 'a', 't'])
    expect([[...mine.first], mine.alerts]).toEqual([['ACCIDENT_REPORTED:i-1'], 3])
  })

  it('a missing thing opens the place where it is solved', () => {
    expect(needHref('/w/demo', { kind: 'CERTIFICATE', on: { id: 's-1', name: 'Seed suit' }, orders: [], written: null })).toBe('/w/demo/products/styles/s-1?tab=compliance')
    expect(needHref('/w/demo', { kind: 'PRODUCT', on: { id: 's-1', name: 'Seed suit' }, orders: [], written: null })).toBe('/w/demo/products/styles/s-1?tab=bom')
    expect(needHref('/w/demo', { kind: 'MATERIAL', on: { id: 'i-1:c-1', name: 'Seed leather · Red' }, orders: [], written: null })).toBe('/w/demo/warehouse/stock?item=i-1&colour=c-1&buy=1')
    expect(needHref('/w/demo', { kind: 'MATERIAL', on: { id: 'i-1', name: 'Seed zip' }, orders: [], written: null })).toBe('/w/demo/warehouse/stock?item=i-1&buy=1')
    // Two plants miss it: each row opens its own. Somebody wrote the order: the row opens that one.
    expect(needHref('/w/demo', { kind: 'MATERIAL', on: { id: 'i-1::site-2', name: 'Seed zip' }, orders: [], written: null })).toBe('/w/demo/warehouse/stock?item=i-1&at=site-2&buy=1')
    expect(needHref('/w/demo', { kind: 'MATERIAL', on: { id: 'i-1::site-2', name: 'Seed zip' }, orders: [], written: { id: 'po-7', number: 'SEED-PO-0007' } })).toBe('/w/demo/purchasing/orders/po-7')
    expect(ordersOf({ orders: [{ id: '1', number: 'SEED-1' }, { id: '2', number: 'SEED-2' }], count: 5 })).toEqual({ named: 'SEED-1, SEED-2', more: 3 })
    const t = createTranslator('en', catalogueFor('en', 'today', 'office'))
    expect(['12.5000', '3.0000', '40'].map((quantity) => plainAmount({ quantity, uom: 'M' }, 'en', t))).toEqual(['12.5 m', '3 m', '40 m'])
  })

  it('"Get the factory ready" is for who keeps the company', () => {
    expect(mayReady(['companies.view', 'companies.manage'])).toBe(true)
    expect(mayReady(['companies.view'])).toBe(false)
  })

  it('the first steps stay until something is made: a draft, a confirmed order or one that was taken back does not hide them', () => {
    expect(notBegun([])).toBe(true)
    const before = ['DRAFT', 'SENT', 'CONFIRMED', 'WITHDRAWN'] as const
    expect(notBegun(before.map((life) => ({ life })))).toBe(true)
    for (const life of ORDER_LIFE.filter((each) => !(before as readonly string[]).includes(each))) expect(notBegun([{ life: 'DRAFT' }, { life }]), life).toBe(false)
    expect(readFileSync(new URL('./OrdersNow.tsx', import.meta.url), 'utf8')).toContain('notBegun(first.value.rows)')
  })

  it('a new factory always has a next step: the road to its first basket, then the floor until somebody can work there, then the rest', () => {
    const lists = (order: string[], floor: Record<string, string>, road: unknown[] = []) => ({ road, order: order.map((state) => ({ id: 'product', state })), floor: Object.entries(floor).map(([id, state]) => ({ id, state, detail: { key: '' } })), aside: [], later: [] }) as never
    expect(toReadyOf(lists(['done', 'open', 'blocked', 'off'], { letter: 'open', cartons: 'open', team: 'done' }))).toEqual({ order: 2, floor: 2, papersOnly: false, unread: false, next: null, road: [] })
    // One person alone cannot finish a garment: Today says it under the road too.
    expect(firstStepsOf({ ...toReadyOf({ road: [{ id: 'fill', state: 'open' }], order: [], floor: [], aside: [], later: [], needsTwo: { href: '/w/A/admin/users' } } as never) }, false)).toMatchObject([{ kind: 'road', needsTwo: { href: '/w/A/admin/users' } }])
    // A printer that is not there stops nobody on the floor.
    expect(toReadyOf(lists(['done'], { letter: 'done', workData: 'done', floorNames: 'done', device: 'done', people: 'done', printer: 'open' }))).toEqual({ order: 0, floor: 0, papersOnly: false, unread: false, next: null, road: [] })
    // "Go on" leads to the very next page: of what the floor needs first, else of the list.
    const withPage = (id: string) => ({ id, state: 'open', detail: { key: '' }, action: { label: 'open', href: `/w/A/${id}` } })
    expect(toReadyOf({ road: [], order: [withPage('price')], floor: [withPage('printer'), withPage('device')], aside: [], later: [] } as never).next).toEqual({ id: 'device', href: '/w/A/device' })
    expect(toReadyOf({ road: [], order: [withPage('price')], floor: [withPage('printer')], aside: [], later: [] } as never).next).toEqual({ id: 'price', href: '/w/A/price' })
    // What could not be read is not done: never "all is ready".
    expect(toReadyOf(lists(['done', 'failed', 'unknown'], {}))).toEqual({ order: 2, floor: 0, papersOnly: false, unread: true, next: null, road: [] })
    expect(toReadyOf(lists([], { people: 'failed', device: 'unknown', team: 'open' })).floor).toBe(0)
    // Where the floor names the station only the two papers count too: a basket can be moved, cutting, bundles and labels wait (the server says no).
    const station = (device: string, papers = 'open') => ({ road: [], order: [], floor: [{ id: 'letter', state: papers }, { id: 'workData', state: papers }, { id: 'floorNames', state: 'done', detail: { key: 'detail.floorNames.station' } }, { id: 'device', state: device }], aside: [], later: [] }) as never
    expect(toReadyOf(station('done'))).toMatchObject({ floor: 2, papersOnly: true })
    expect(toReadyOf(station('open'))).toMatchObject({ floor: 3, papersOnly: false })
    expect(toReadyOf(station('done', 'done'))).toMatchObject({ floor: 0, papersOnly: false })
    // With names nobody works without them.
    expect(toReadyOf(lists([], { letter: 'open', floorNames: 'done' }))).toMatchObject({ floor: 1, papersOnly: false })
    // Put on Later they are missing all the same.
    expect(toReadyOf({ road: [], order: [], floor: [{ id: 'floorNames', state: 'done', detail: { key: 'detail.floorNames.station' } }], aside: [{ id: 'letter', state: 'open' }, { id: 'mail', state: 'open' }], later: [] } as never)).toMatchObject({ floor: 1, papersOnly: true })
    const print = { id: 'print', state: 'open', action: { label: 'print', href: '/w/A/sales/orders/o1' } }
    const road = [{ id: 'site', state: 'done' }, print]
    const steps = (order: number, floor: number, way: unknown[] = [], still = true) => firstStepsOf({ order, floor, papersOnly: false, unread: false, next: null, road: way as never }, still)
    expect(steps(10, 8, toReadyOf(lists(['open'], {}, road)).road as never).map((step) => step.kind)).toEqual(['road'])
    // A road that is walked is no road.
    expect(toReadyOf(lists([], {}, [{ id: 'site', state: 'done' }])).road).toEqual([])
    expect(steps(1, 8).map((step) => step.kind)).toEqual(['floor'])
    expect(steps(3, 0).map((step) => step.kind)).toEqual(['ready'])
    expect(steps(0, 0)).toEqual([])
    expect(firstStepsOf(null, true)).toEqual([])
    // A factory that works is asked nothing, though its newest orders all wait for their print.
    expect(steps(3, 8, [], false)).toEqual([])
    // A read that failed: one step all the same, and it says so.
    expect(firstStepsOf(toReadyOf(lists(['failed', 'failed'], {})), false)).toEqual([{ kind: 'ready', count: 2, unread: true }])
    expect([basketThere([{ baskets: [{ since: null }] }], []), basketThere([{ baskets: [] }], [{}]), basketThere([{ baskets: [] }], [])]).toEqual([true, true, false])
    // The order whose print is the next step is not said twice.
    expect([printsNext(steps(0, 0, road), 'o1'), printsNext(steps(0, 0, road), 'o2'), printsNext(steps(0, 0, [{ id: 'site', state: 'open' }, print]), 'o1')]).toEqual([true, false, false])
    expect(floorStill([{ baskets: [{ since: null }] }, { baskets: [] }], [])).toBe(true)
    expect(floorStill([{ baskets: [{ since: null }, { since: '2026-12-24T08:00:00.000Z' }] }], [])).toBe(false)
    expect(floorStill([{ baskets: [] }], [])).toBe(false)
    expect(floorStill([{ baskets: [{ since: null }] }], [{}])).toBe(false)
  })

  it('never says that nothing waits while the bell has a new line; every word is there in both languages', () => {
    const page = readFileSync(new URL('./OrdersNow.tsx', import.meta.url), 'utf8')
    expect(page.indexOf('waiting === 0 && unread > 0')).toBeGreaterThan(-1)
    expect(page.indexOf('waiting === 0 && unread > 0')).toBeLessThan(page.indexOf("'orders.needsNone')"))
    // With rows behind the lines it says that nothing is there FOR YOU, never that nothing waits.
    expect(page).toContain("t(others.length + later.length > 0 ? 'orders.needsNoneNow' : 'orders.needsNone')")
    for (const locale of LOCALES) {
      const t = createTranslator(locale, catalogueFor(locale, 'today', 'office'))
      for (const need of ['creditAgain', 'yesAgain', 'yesAgainOf', 'yesAgainOrBack', 'yesUnknown', 'measures', 'waitsMeasures', 'waitsMoreMeasures']) expect(t(`orders.need.${need}`, { who: 'Seed Anna' }), `${locale} ${need}`).not.toMatch(/orders\.need|\{/)
      for (const kind of ['CERTIFICATE', 'PRODUCT', 'MATERIAL']) for (const key of [`orders.lacks.${kind}`, `orders.lacks.press.${kind}`]) expect(t(key, { name: 'Seed suit', amount: '3 m' }), `${locale} ${key}`).not.toMatch(/^orders\.|\{/)
      for (const key of ['orders.bell', 'orders.alerts', 'orders.first.ready.sub', 'orders.first.ready.unread', 'orders.first.floor.sub', 'orders.first.floor.papers', 'orders.lacks.waits', 'orders.lacks.waitsMore']) for (const count of [1, 2]) expect(t(key, { count, orders: 'SEED-1' }), `${locale} ${key}`).not.toMatch(/^orders\.|\{/)
    }
  })
})

describe('a paid deposit whose invoice waits', () => {
  const wait = { ...item('INVOICE_TO_ISSUE:p-1:c-1:deposit:d-1', 'ALERT'), kind: 'INVOICE_TO_ISSUE', severity: 'HIGH', words: { sentence: { key: 'INVOICE_TO_ISSUE.DEPOSIT.CUSTOMER_TAX', params: {} } } } as unknown as TodayItem
  it('is a row, and not one of the counted alerts', () => {
    const mine = queueOf([answer([item('a', 'APPROVAL')], 4)], [wait])
    expect(mine.items.map((entry) => entry.key)).toEqual(['a', wait.key])
    expect(mine.alerts).toBe(3)
  })
  it('stands alone, also beside goods to invoice', () => {
    const points = pointsOf({ invoices: [{ orderId: 'o-1' } as never], prices: [], lacks: [], needs: [], needKey: () => '', items: [wait], numbers: new Map() } as never)
    expect(points.find((point) => point.key === wait.key)).toMatchObject({ of: 'item', order: null })
  })
})
