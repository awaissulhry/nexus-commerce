import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ATTENTION_KINDS } from '@nexus/factory-domain/insights/attention'
import { LOCALES } from '../../../../lib/i18n/locales'
import { catalogueFor, createTranslator, messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import type { SheetRowRead } from '../../../sales/orders/list/office-sheet/api'
import type { PriceWaiting } from '../../../sales/orders/price/api'
import type { TodayItem } from '../model'
import type { PrintNeedRow } from '../print-needs/api'
import { PrintNeedCard } from '../print-needs/PrintNeedCards'
import { needKeyOf, needsOf, type BasketProblem } from './model'
import { canWait, inReadingOrder, numbersOf, onePerOrder, pointsOf, urgentRows, type OrderRow, type Point } from './one-order'
import { OneOrder } from './OneOrder'
import { pressOf } from './press'

/** "Needs you": one row for one order, with everything that waits on it one press away. Made-up orders. */
const row = (id: string, life: SheetRowRead['life'], over: object = {}) =>
  ({ kind: life === 'SENT' ? 'REQUEST' : 'ORDER', id, number: `SEED-${id}`, life, news: { design: null, problems: 0, label: null }, party: { name: 'Seed Racing' }, ...over }) as unknown as SheetRowRead
const item = (kind: string, record: TodayItem['record'], params: Record<string, string> = {}, severity: TodayItem['severity'] = 'MEDIUM', sub = 'r1') => ({ key: `${kind}:${record.id}:${sub}`, kind, category: 'APPROVAL', severity, record, words: { sentence: { key: kind, params } } }) as unknown as TodayItem
const price = (kind: PriceWaiting['kind'], recordId: string) => ({ kind, recordId, number: `SEED-${recordId}`, subject: '', state: 'MISSING', left: false }) as unknown as PriceWaiting
const lack = (id: string, ...orders: string[]): PrintNeedRow => ({ kind: 'CERTIFICATE', stopsPrint: true, maySolve: true, solvedBy: [{ key: 'quality_inspector', name: 'Quality inspector' }], on: { id, name: 'Seed suit' }, said: null, written: null, amount: null, orders: orders.map((order) => ({ id: order, number: `SEED-${order}` })), count: orders.length })
const show = (over: { rows?: SheetRowRead[]; baskets?: BasketProblem[]; prices?: PriceWaiting[]; lacks?: PrintNeedRow[]; items?: TodayItem[] }) => {
  const rows = over.rows ?? []
  return onePerOrder(pointsOf({ prices: over.prices ?? [], lacks: over.lacks ?? [], needs: needsOf(rows, over.baskets ?? []), needKey: needKeyOf, items: over.items ?? [], numbers: numbersOf(rows) }))
}
const said = (point: Point) => (point.of === 'need' ? point.need.kind : point.of === 'item' ? point.item.kind : point.of)

describe('one order, one row', () => {
  const sent = row('R1', 'SENT')
  const request = item('PORTAL_ORDER_REQUEST', { type: 'PortalOrderRequest', id: 'R1', label: 'SEED-R1' })

  it('a new order is one row: Confirm for Sales; for the Owner the price is one press in the same row; the same question is not asked twice', () => {
    expect(show({ rows: [sent], items: [request] }).map((entry) => [said(entry.first), entry.more.map(said)])).toEqual([['confirm', []]])
    expect(show({ rows: [sent], items: [request], prices: [price('REQUEST', 'R1')] }).map((entry) => [said(entry.first), entry.more.map(said)])).toEqual([['confirm', []]])
    expect(show({ rows: [sent], items: [request], prices: [price('REQUEST', 'R1')] })[0]!.price).toMatchObject({ recordId: 'R1' })
    // Who may not confirm keeps the question: it is the only thing that says it.
    expect(onePerOrder(pointsOf({ prices: [], lacks: [], needs: [], needKey: needKeyOf, items: [request], numbers: new Map() })).map((entry) => said(entry.first))).toEqual(['PORTAL_ORDER_REQUEST'])
  })

  it('where a person was hurt stands before every order, once, and in no order\'s row', () => {
    const accident = item('ACCIDENT_REPORTED', { type: 'Incident', id: 'i1', label: 'SEED-INC-1' }, { place: 'SEED-O4' }, 'HIGH')
    const lists = { prices: [price('REQUEST', 'R1')], lacks: [lack('s1', 'O4')], needs: needsOf([sent, row('O4', 'CONFIRMED')], []), needKey: needKeyOf, items: [request, accident], numbers: numbersOf([sent, row('O4', 'CONFIRMED')]) }
    const rows = onePerOrder(pointsOf({ ...lists, first: new Set([accident.key]) }))
    expect(rows.map((entry) => said(entry.first))).toEqual(['ACCIDENT_REPORTED', 'confirm', 'lack'])
    expect(rows[0]!.more).toEqual([])
  })

  it('an order with fifteen problems is one row; each of the fifteen is there, one press away; the others keep their own row', () => {
    const baskets = Array.from({ length: 15 }, (_, n): BasketProblem => ({ bundleId: `b${n}`, code: `B-${n}`, typeCode: 'MATERIAL', salesOrderId: 'O7', customer: 'Seed Racing' }))
    const rows = show({ rows: [row('O7', 'IN_PRODUCTION'), row('O8', 'CONFIRMED')], baskets })
    expect(rows.map((entry) => [said(entry.first), entry.more.length])).toEqual([['print', 0], ['problem', 14]])
    expect(new Set(rows.flatMap((entry) => [entry.first, ...entry.more]).map((point) => point.key)).size).toBe(16)
  })

  it('the row shows what can be done NOW: what stops the print stands first, and says what comes after it', () => {
    const rows = show({
      rows: [row('O4', 'CONFIRMED'), row('O6', 'CONFIRMED')],
      lacks: [lack('s1', 'O4'), { ...lack('m1', 'O6'), kind: 'MATERIAL', stopsPrint: false }],
      items: [
        item('ORDER_CHANGE_REQUEST', { type: 'SalesOrder', id: 'O4', label: 'SEED-O4' }),
        item('WORK_ORDER_CHANGE', { type: 'WorkOrder', id: 'w1', label: 'SEED-WO-1' }, { order: 'SEED-O4' }),
        item('SCAN_CORRECTION', { type: 'ScanCorrectionRequest', id: 'c1', label: 'SEED-WO-1' }),
      ],
    })
    expect(rows.map((entry) => [said(entry.first), entry.then.map((need) => `${need.kind} ${need.row!.id}`), entry.more.map(said)])).toEqual([
      // The certificate still stops the print after the answer: the print stands behind that one.
      ['ORDER_CHANGE_REQUEST', [], ['lack', 'WORK_ORDER_CHANGE']],
      // A material that is short does not stop the print (it goes on with a reason): the print is what can be done now.
      ['print', [], ['lack']],
      ['SCAN_CORRECTION', [], []],
    ])
  })

  it('two things stop one print: it comes after the last of them, never after the first', () => {
    const [found] = show({ rows: [row('O4', 'CONFIRMED')], lacks: [lack('s1', 'O4'), { ...lack('s2', 'O4'), kind: 'PRODUCT' }] })
    expect([said(found!.first), found!.then, found!.more.map(said), found!.urgent]).toEqual(['lack', [], ['lack'], 1])
    expect([...found!.thenOf].map(([key, needs]) => [key, needs.map((need) => need.kind)])).toEqual([['lack:PRODUCT:s2', ['print']]])
  })

  it('one missing certificate for several orders is one row, with the print of each after it; what else waits on them keeps a row', () => {
    const rows = show({
      rows: [row('O4', 'CONFIRMED'), row('O5', 'CONFIRMED'), row('O8', 'CONFIRMED')],
      lacks: [lack('s2', 'O4', 'O5')],
      items: [item('APPROVAL_TASK', { type: 'ApprovalTask', id: 't1', label: 'SEED-O5 · revision 1' })],
    })
    expect(rows.map((entry) => [said(entry.first), entry.then.map((need) => need.row!.id), entry.more.map(said)])).toEqual([
      ['lack', ['O4', 'O5'], []],
      ['print', [], []],
      ['APPROVAL_TASK', [], []],
    ])
  })

  const order = { type: 'SalesOrder', id: 'O4', label: 'SEED-O4' }
  const heads = (rows: ReturnType<typeof show>) => rows.map((entry) => [said(entry.first), entry.then.length, entry.more.map(said), entry.urgent])

  it('a) the customer asks to cancel, or to change sizes: that is answered before the print, and never behind a button', () => {
    expect(heads(show({ rows: [row('O4', 'CONFIRMED')], items: [item('ORDER_CHANGE_REQUEST', order)] }))).toEqual([['ORDER_CHANGE_REQUEST', 1, [], 0]])
    // Also in work, and before what is red: the pieces are made for nothing.
    const problem: BasketProblem = { bundleId: 'b1', code: 'B-1', typeCode: 'MATERIAL', salesOrderId: 'O4', customer: 'Seed Racing' }
    expect(heads(show({ rows: [row('O4', 'IN_PRODUCTION')], baskets: [problem], items: [item('ORDER_CHANGE_REQUEST', order)] }))).toEqual([['ORDER_CHANGE_REQUEST', 0, ['problem'], 1]])
    // Who prints and answers no customer has no such row in the queue: the server says it, once.
    const told = { ...lack('r1', 'O4'), kind: 'CUSTOMER_ASKS' as const, said: { en: 'The customer asks to cancel the order. Answer it first.', it: 'x' }, maySolve: false }
    expect(heads(show({ rows: [row('O4', 'CONFIRMED')], lacks: [told] }))).toEqual([['lack', 1, [], 0]])
    expect(heads(show({ rows: [row('O4', 'CONFIRMED')], lacks: [told], items: [item('ORDER_CHANGE_REQUEST', order)] }))).toEqual([['ORDER_CHANGE_REQUEST', 1, [], 0]])
    // A batch of wishes is one row of the queue on its oldest order; the other orders of it say it themselves.
    const batch = item('ORDER_CHANGE_REQUEST', order, {}, 'MEDIUM', 'batch:x')
    expect(heads(show({ rows: [row('O4', 'CONFIRMED'), row('O5', 'CONFIRMED')], lacks: [told, { ...told, on: { id: 'r2', name: '' }, orders: [{ id: 'O5', number: 'SEED-O5' }] }], items: [batch] }))).toEqual([['lack', 1, [], 0], ['ORDER_CHANGE_REQUEST', 1, [], 0]])
  })

  it('b) a basket with a problem stands before a design that waits', () => {
    const problem: BasketProblem = { bundleId: 'b1', code: 'B-0405', typeCode: 'MATERIAL', salesOrderId: 'O7', customer: 'Seed Racing' }
    const waits = row('O7', 'IN_PRODUCTION', { news: { design: 'WAITS', problems: 1, label: null } })
    expect(heads(show({ rows: [waits], baskets: [problem] }))).toEqual([['problem', 0, ['designWaits'], 0]])
    expect(heads(show({ rows: [waits], baskets: [problem, { ...problem, bundleId: 'b2', code: 'B-0406' }] }))).toEqual([['problem', 0, ['problem', 'designWaits'], 1]])
  })

  it('c) goods that left without a price stand before the label that waits', () => {
    const left = { ...price('ORDER', 'O9'), left: true }
    expect(heads(show({ rows: [row('O9', 'AT_OUR_WAREHOUSE', { news: { design: null, problems: 0, label: 'WAITS' } })], prices: [left] }))).toEqual([['price', 0, ['labelWaits'], 0]])
  })

  it('d) an approval that is late, or a change with extra pieces, stands before a calm Print or Confirm', () => {
    const late = item('APPROVAL_TASK', { type: 'ApprovalTask', id: 't1', label: 'SEED-O4 · revision 1' }, {}, 'HIGH')
    expect(heads(show({ rows: [row('O4', 'CONFIRMED')], items: [late] }))).toEqual([['APPROVAL_TASK', 0, ['print'], 0]])
    const extra = item('WORK_ORDER_CHANGE', { type: 'WorkOrder', id: 'w1', label: 'SEED-WO-1' }, { order: 'SEED-O4' }, 'HIGH')
    expect(heads(show({ rows: [row('O4', 'CONFIRMED')], items: [extra, late] }))).toEqual([['WORK_ORDER_CHANGE', 0, ['APPROVAL_TASK', 'print'], 1]])
    // Not late yet: the print is what can be done.
    expect(heads(show({ rows: [row('O4', 'CONFIRMED')], items: [{ ...late, severity: 'MEDIUM' }] }))).toEqual([['print', 0, ['APPROVAL_TASK'], 0]])
  })

  it('a sent order that nobody confirms for days stays urgent when Confirm speaks for it', () => {
    const late = item('PORTAL_ORDER_REQUEST', { type: 'PortalOrderRequest', id: 'R1', label: 'SEED-R1' }, {}, 'HIGH')
    const [found] = show({ rows: [row('R1', 'SENT')], items: [late] })
    expect(found!.first).toMatchObject({ of: 'need', urgent: true })
    expect(show({ rows: [row('R1', 'SENT')], items: [{ ...late, severity: 'MEDIUM' }] })[0]!.first).not.toHaveProperty('urgent')
  })

  it('a number that two companies use finds no order', () => {
    const twins = [row('O4', 'CONFIRMED'), row('O5', 'CONFIRMED', { number: 'SEED-O4' })]
    expect(numbersOf(twins).size).toBe(0)
    expect(show({ rows: twins, items: [item('APPROVAL_TASK', { type: 'ApprovalTask', id: 't1', label: 'SEED-O4 · revision 1' })] })).toHaveLength(3)
  })

  it('a confirm waits for no price: Confirm stays what the row shows', () => {
    expect(show({ rows: [row('R1', 'SENT')], prices: [price('REQUEST', 'R1')] }).map((entry) => said(entry.first))).toEqual(['confirm'])
  })

  it('a row that names two orders belongs to none of them', () => {
    const two = item('WORK_ORDER_CHANGE', { type: 'WorkOrder', id: 'w1', label: 'SEED-WO-1' }, { from: 'SEED-O4', to: 'SEED-O5' })
    expect(show({ rows: [row('O4', 'CONFIRMED'), row('O5', 'CONFIRMED')], items: [two] })).toHaveLength(3)
  })
})

describe('a thing that stops the print, for who may not solve it', () => {
  const draw = (locale: 'en' | 'it', row: PrintNeedRow) => renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'today']) }, createElement(PrintNeedCard, { row, prefix: '/w/SCA' })))
  it('says that it is missing and who adds it, with no button; one order that waits is the card’s door', () => {
    const drawn = draw('en', { ...lack('s1', 'O4'), maySolve: false })
    expect(drawn).toContain('Seed suit: the certificate is missing')
    expect(drawn).toContain('Quality inspector adds it.')
    expect(drawn).not.toContain('Add the certificate')
    expect(drawn).not.toContain('/products/styles/')
    expect(drawn).toContain('href="/w/SCA/sales/orders/O4"')
    expect(draw('en', { ...lack('s1', 'O4', 'O5'), maySolve: false })).not.toContain('href=')
    expect(draw('it', { ...lack('s1', 'O4'), kind: 'PRODUCT', maySolve: false })).toContain('Lo rilascia: Ispettore qualità.')
    // A role of their own keeps its name; of many, two are said; nobody: that is said too.
    const by = (...names: string[]) => ({ ...lack('s1', 'O4'), maySolve: false, solvedBy: names.map((name) => ({ key: `custom.${name}`, name })) })
    expect(draw('en', by('Seed law', 'Seed paper', 'Seed third'))).toContain('Seed law or Seed paper adds it.')
    expect(draw('en', by())).toContain('Nobody has a role for it yet: ask the Owner.')
    expect(draw('en', lack('s1', 'O4'))).toContain('Add the certificate')
  })
  it('a short material holds nothing: the print may start without it, and how much is said in plain units', () => {
    const short = (quantity: string, uom: string): PrintNeedRow => ({ ...lack('m1', 'O4'), kind: 'MATERIAL', stopsPrint: false, amount: { quantity, uom } })
    expect(draw('en', short('3.5840', 'M2'))).toContain('Seed suit: 3.584 m² to order')
    expect(draw('it', short('3.5840', 'M2'))).toContain('3,584 m²')
    expect(draw('en', short('2.0000', 'SET'))).toContain('2 sets to order')
    expect(draw('en', short('1', 'SET'))).toContain('1 set to order')
    expect(draw('en', short('1', 'SET'))).toContain('The print may start without it, with a reason')
    expect(draw('en', short('1', 'SET'))).not.toContain('before the print')
  })
  it('a ready-made role has the name that Settings gives it', () => {
    for (const locale of ['en', 'it'] as const) {
      const words = messagesFor(locale, ['today', 'admin'])
      const roles = Object.keys(words.today!).filter((key) => key.startsWith('orders.lacks.role.'))
      expect(roles.length).toBeGreaterThan(10)
      for (const key of roles) expect(words.today![key], key).toBe(words.admin![`roles.system.${key.slice('orders.lacks.role.'.length)}.name`])
    }
  })
  it('the order’s row is that one, never "Print and start the work"', () => {
    expect(show({ rows: [row('O4', 'CONFIRMED')], lacks: [{ ...lack('s1', 'O4'), maySolve: false }] }).map((entry) => [said(entry.first), entry.more.length])).toEqual([['lack', 0]])
    const page = readFileSync(new URL('./OrdersNow.tsx', import.meta.url), 'utf8')
    expect(page).toContain('if (!solves && held.length === 1) return null')
  })
})

describe('the row opens in place', () => {
  const points = show({ rows: [row('O4', 'CONFIRMED')], lacks: [{ ...lack('s1', 'O4'), kind: 'MATERIAL', stopsPrint: false }], items: [item('WORK_ORDER_CHANGE', { type: 'SalesOrder', id: 'O4', label: 'SEED-O4' })] })[0]!
  const card = (point: Point, more?: ReactNode) => createElement('p', { key: point.key }, `[${said(point)}]`, more)
  const draw = (locale: 'en' | 'it', opened: boolean, drawn = points) => renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'today']) }, createElement(OneOrder, { row: drawn, card, after: (held) => `then ${held.map((need) => need.kind).join()}`, price: (waiting) => `price ${waiting.recordId}`, opened })))
  it('says how many more, in both languages, to the ear too; opened, all of them stand under it', () => {
    expect(draw('en', false)).toContain('+ 2 more on this order')
    expect(draw('it', false)).toContain('+ 2 altre cose su questo ordine')
    expect(draw('en', false)).toMatch(/aria-expanded="false"/)
    expect(draw('en', false)).not.toContain('[lack]')
    const open = draw('en', true)
    expect(open).toMatch(/aria-expanded="true"/)
    for (const word of ['[print]', '[lack]', '[WORK_ORDER_CHANGE]']) expect(open).toContain(word)
    for (const locale of LOCALES) expect(createTranslator(locale, catalogueFor(locale, 'today', 'office'))('orders.moreOnOrder', { count: 1 })).toContain('1')
  })
  it('what is red behind the button is said in words; a price to set is one press in the row itself', () => {
    const problem: BasketProblem = { bundleId: 'b1', code: 'B-1', typeCode: 'MATERIAL', salesOrderId: 'O7', customer: 'Seed Racing' }
    const [three] = show({ rows: [row('O7', 'IN_PRODUCTION')], baskets: [problem, { ...problem, bundleId: 'b2' }, { ...problem, bundleId: 'b3' }] })
    expect(draw('en', false, three)).toContain('+ 2 more on this order, 2 urgent')
    expect(draw('it', false, three)).toContain('+ 2 altre cose su questo ordine, 2 urgenti')
    expect(draw('en', false)).not.toContain('urgent')
    expect(draw('en', false, show({ rows: [row('R1', 'SENT')], prices: [price('REQUEST', 'R1')] })[0]!)).toBe('<p>[confirm]price R1</p>')
  })
  it('what stops the print says what comes after it, also when nothing else waits on the order', () => {
    const [blocked] = show({ rows: [row('O4', 'CONFIRMED')], lacks: [lack('s1', 'O4')] })
    expect(draw('en', false, blocked)).toBe('<p>[lack]then print</p>')
    expect(draw('en', false)).not.toContain('then')
    for (const locale of LOCALES) expect(createTranslator(locale, catalogueFor(locale, 'today', 'office'))('orders.then', { act: 'Seed' })).toMatch(/: Seed$/)
  })
  it('the number of the card is the number of its rows', () => {
    expect(readFileSync(new URL('./OrdersNow.tsx', import.meta.url), 'utf8')).toContain('const waiting = rowsNow.length +')
  })
})

describe('the order in which Today is read', () => {
  const thing = (key: string, severity: TodayItem['severity'], kind = 'TASK_DUE') => ({ ...item(kind, { type: 'Task', id: key, label: key }, {}, severity), key })
  const point = (item: TodayItem): OrderRow => onePerOrder([{ of: 'item', key: item.key, order: null, item }])[0]!
  const keys = (rows: readonly OrderRow[]) => rows.map((row) => row.first.key)

  it('a hurt person first, then every red row whatever order it belongs to, then the rest; what can wait stands apart', () => {
    const rows = [thing('task', 'MEDIUM'), thing('late', 'HIGH'), thing('some-day', 'LOW'), thing('basket', 'HIGH'), thing('accident', 'MEDIUM', 'INAIL_DEADLINE')].map(point)
    const { now, later } = inReadingOrder(rows, new Set(['accident']))
    expect(keys(now)).toEqual(['accident', 'late', 'basket', 'task'])
    expect(keys(later)).toEqual(['some-day'])
  })

  it('a row that hides something red is read right after the red ones; one that hides more than "when you can" does not wait', () => {
    const both = onePerOrder([thing('a', 'LOW'), thing('b', 'MEDIUM')].map((item) => ({ of: 'item' as const, key: item.key, order: 'ORDER:o', item })))[0]!
    expect(canWait(both)).toBe(false)
    const hides = { ...both, key: 'hides', urgent: 1 }
    expect(inReadingOrder([both, hides, point(thing('red', 'HIGH'))]).now.map((row) => row.key)).toEqual(['red', 'hides', 'ORDER:o'])
  })

  it('what only somebody else can do stands apart, also when it is red; an order with one thing for the reader stands with that thing first', () => {
    const told = (id: string, ...orders: string[]): PrintNeedRow => ({ ...lack(id, ...orders), maySolve: false })
    const rows = show({ rows: [row('O4', 'CONFIRMED'), row('O5', 'CONFIRMED'), row('O6', 'SENT', { kind: 'ORDER', may: { confirm: false }, waitsFor: { what: 'YES', asked: true, changed: null, role: null, people: [] } })], lacks: [told('s1', 'O4'), told('s2', 'O5'), lack('s3', 'O5')] })
    const { now, others, later } = inReadingOrder(rows)
    expect(now.map((entry) => [entry.first.key, entry.more.map((entry) => entry.key), entry.urgent])).toEqual([['lack:CERTIFICATE:s3', ['lack:CERTIFICATE:s2:told'], 1]])
    expect(others.map((entry) => said(entry.first))).toEqual(['lack', 'waitsYes'])
    expect(later).toEqual([])
    // The line that hides them says what is red in it.
    expect(urgentRows(others)).toBe(1)
    // What no role can solve waits for nobody: it is not put apart.
    expect(inReadingOrder(show({ rows: [row('O4', 'CONFIRMED')], lacks: [{ ...told('s1', 'O4'), solvedBy: [] }] })).now).toHaveLength(1)
    // A yes that cannot be given any more is for who asked for it.
    const changed = thing('changed', 'LOW')
    const asked = point({ ...changed, words: { ...changed.words, sentence: { key: 'APPROVAL_TASK.CHANGED', params: {} } } } as TodayItem)
    expect(inReadingOrder([asked]).others).toEqual([asked])
    // Where a person was hurt is never put apart.
    expect(inReadingOrder([asked], new Set(['changed'])).now).toEqual([asked])
  })

  it('an order that changed after its yes was asked is one row for who manages it: red for who asked, never behind the line, never said twice', () => {
    const waits = { what: 'YES', asked: true, changed: { by: 'Seed Anna', mine: true, takeBack: true }, role: null, people: [] }
    const held = row('O6', 'SENT', { kind: 'ORDER', may: { confirm: false }, waitsFor: waits })
    const again = item('YES_AGAIN', { type: 'SalesOrder', id: 'O6', label: 'SEED-O6' }, {}, 'HIGH')
    const told = item('APPROVAL_TASK', { type: 'ApprovalTask', id: 't1', label: 'SEED-O6 · SEED-C1' }, {}, 'LOW')
    const changed = { ...told, words: { ...told.words, sentence: { key: 'APPROVAL_TASK.CHANGED', params: {} } } } as TodayItem
    const first = (items: TodayItem[]) => inReadingOrder(show({ rows: [held], items })).now.map((entry) => [said(entry.first), entry.first.of === 'need' && entry.first.urgent === true, entry.more.length])
    expect(first([again])).toEqual([['yesAgain', true, 0]])
    expect(first([changed])).toEqual([['yesAgain', false, 0]])
    // A colleague who may not take the request back can press nothing: behind the line. Who may, has it in front.
    const of = (takeBack: boolean) => inReadingOrder(show({ rows: [{ ...held, waitsFor: { ...waits, changed: { by: 'Seed Anna', mine: false, takeBack } } } as SheetRowRead] }))
    expect([of(false).now.length, of(false).others.length]).toEqual([0, 1])
    expect([of(true).now.length, of(true).others.length]).toEqual([1, 0])
    // Another thing that must be asked again keeps its own row.
    expect(show({ rows: [held], items: [item('YES_AGAIN', { type: 'PurchaseOrder', id: 'p1', label: 'SEED-PO-1' }, {}, 'HIGH')] }).map((entry) => said(entry.first))).toEqual(['yesAgain', 'YES_AGAIN'])
  })

  it('every kind of row has its button, with the act in both languages', () => {
    const says = (kind: string, key = `${kind}.X`) => pressOf({ kind, words: { sentence: { key, params: {} } } } as unknown as TodayItem)
    expect(says('INAIL_DEADLINE')).toBe('REPORT')
    expect(says('INAIL_DEADLINE', 'INAIL_DEADLINE.NOBODY')).toBe('WHO')
    expect(says('ORDER_CHANGE_REQUEST')).toBe('ANSWER')
    expect(says('SUPPLIER_CHANGE')).toBe('CHANGES')
    for (const locale of ['en', 'it'] as const) for (const kind of ATTENTION_KINDS) expect(messagesFor(locale, ['today']).today![`orders.press.${says(kind)}`], kind).toMatch(/…$/)
  })
})

describe('goods that left without an invoice', () => {
  const invoice = { orderId: 'o1', number: 'SO-1', companyId: 'c', party: { id: 'p', name: 'Seed' }, amount: 100, currency: 'EUR', leftOn: '2026-01-02', pick: 'l1', draftId: null }
  const price = { kind: 'ORDER', recordId: 'o1', left: true } as never
  it('are a point of their order, never a second row, and the queue does not say them again', () => {
    const items = [{ kind: 'INVOICE_TO_ISSUE', key: 'q1', severity: 'NORMAL', record: { type: 'SalesShipment', id: 's1', label: 'x' }, words: { sentence: { params: {} } } }] as never
    const lists = { prices: [price], lacks: [], needs: [], needKey: () => '', items, numbers: new Map<string, string>() }
    const rows = onePerOrder(pointsOf({ ...lists, invoices: [invoice] }))
    expect(rows.map((row) => [row.key, row.first.of, row.more.map((point) => point.of)])).toEqual([['ORDER:o1', 'price', ['invoice']]])
    expect(onePerOrder(pointsOf(lists)).map((row) => row.first.of)).toEqual(['price', 'item'])
  })
})
