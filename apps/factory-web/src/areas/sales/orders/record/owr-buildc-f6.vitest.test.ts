import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import type { OrderLifeAnswer } from '@nexus/factory-domain/sales/order-life'
import type { Department } from '../../../../lib/department/model'
import type { BasketCard } from '../../../../lib/production/baskets-board'
import { todayIn } from '../../../../lib/order-draft/model'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { kindsRecord } from '../../../../portal/customer/neworder/design-data'
import { canOf, LINE_BLK, LINE_RED, order } from '../_demo/fixtures'
import type { Order } from '../api'
import { DraftOverview } from '../draft/view/DraftOverview'
import { base } from './fixtures'
import { designLinkedOf, linkedRowsOf } from './overview/linked'
import { basketsWhereOf, whereNowOf } from './overview/lines-progress'
import type { OrderRecordModel } from './record-model'
import { rowBasketsOf } from './shipments/look'
import { LinesWhere, NoCustomFieldCard } from './view/overview/FlowParts'
import { LinkedCard } from './view/overview/LinkedCard'

/**
 * owr-buildc-f6 (finish audit OFFICE-ORDERS rows 18, 19, 20, 25 + W17; plan-BUILD-C-f5f6.md; P = design/order-workflow-2026-11-25/prototype):
 *   row 18  Custom fields always drawn on the confirmed page — "No custom field yet." + ⓘ (P rec.js:119); the other record pages unchanged
 *   row 19  Linked records on the real page = P's rows (rec.js:110-113) + the builder's rows with no other door (Work orders, the orders of
 *           the same quote); the Work orders row opens the first DRAFT work order (the lead's A)
 *   row 20  Draft / Sent: "Agreed prices <year> ›" for price readers (rec.js:112)
 *   row 25  "Where it is now" per line (rec.js:48-51 pieceWhere; the lead's row-4 rule); a left order keeps the life chip
 *   W17     Shipments › piece rows: the line's department and its basket names (ship.js:25-28, :157)
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const read = (path: string): string => readFileSync(join(SRC, path), 'utf8')
const PREFIX = '/w/demo'
const CUT = { no: 2, tone: 'orange', icon: 'scissors', name: 'Cutting', shortName: 'Cutting', id: 'dept-2' } as unknown as Department
const SEW = { no: 3, tone: 'pink', icon: 'shirt', name: 'Stitching', shortName: 'Stitching', id: 'dept-3' } as unknown as Department
const card = (over: Partial<BasketCard> & { readonly bundleId: string }): BasketCard => ({ code: `BN-NZ-0${over.bundleId}-1`, state: 'WAITING', progress: { done: 0, total: 6 }, late: null, worker: null, ...over }) as BasketCard
type Flow = NonNullable<OrderRecordModel['flow']>
const FLOW = { legs: null, baskets: null } as unknown as Flow
const wo = (n: number, status: string, value: Order) => ({ id: `0190f0e2-9191-7000-8000-0000000000${n}`, number: `WO-000${n}`, status, siteId: value.chain.workOrders[0]?.siteId ?? 'site-1', releasedAt: null })
const withWorkOrders = (value: Order, statuses: readonly (readonly [number, string])[]): Order => ({ ...value, chain: { ...value.chain, workOrders: statuses.map(([n, status]) => wo(n, status, value)) } })
type Input = Parameters<typeof linkedRowsOf>[0]
const input = (value: Order, over: Partial<Input> = {}): Input => ({ order: value, prefix: PREFIX, can: canOf('owner'), complaints: null, returns: null, sameQuote: [], madeFrom: undefined, shipInPlace: true, readOnly: false, ...over })
const woRow = (view: ReturnType<typeof linkedRowsOf>) => view.rows.find((row) => row.kind === 'workOrders') ?? null

describe('owr-buildc-f6 row 18: the confirmed page always draws Custom fields (P rec.js:119)', () => {
  it('the ONE empty card: its title, "No custom field yet." and its ⓘ, in en and it', () => {
    const html = render(createElement(NoCustomFieldCard), 'en')
    for (const words of ['Custom fields', 'No custom field yet.']) expect(textOf(html), words).toContain(words)
    expect(html).toContain('fw-flow-cardinfo') // its ONE ⓘ (CardInfo: "Your own extra fields for an order. They come later.")
    expect(read('areas/sales/orders/record/view/overview/FlowParts.tsx')).toContain("aside={<CardInfo title={f('owr.custom.title')}>{f('owr.info.custom')}</CardInfo>} />")
    const it_ = textOf(render(createElement(NoCustomFieldCard), 'it'))
    for (const words of ['Campi personalizzati', 'Ancora nessun campo personalizzato.']) expect(it_, words).toContain(words)
  })

  it('RecordCustomFields draws the page\'s `empty` when no field applies; only the order page gives one; the Draft page draws the same card', () => {
    expect(read('record-panels/custom-fields/RecordCustomFields.tsx')).toContain('if (!section.model) return empty ?? null')
    expect(read('areas/sales/orders/record/OrderRecord.tsx')).toContain('readOnly={fieldsReadOnly} empty={<NoCustomFieldCard />} />')
    expect(read('areas/sales/orders/draft/view/DraftOverview.tsx')).toContain('<NoCustomFieldCard />')
    const files: string[] = []
    const walk = (folder: string): void => {
      for (const name of readdirSync(folder)) {
        const path = join(folder, name)
        if (statSync(path).isDirectory()) walk(path)
        else if (/\.tsx$/.test(name) && !/\.test\./.test(name)) files.push(path)
      }
    }
    walk(SRC)
    const giving = files.filter((file) => /<RecordCustomFields [^\n]*\bempty=/.test(readFileSync(file, 'utf8'))).map((file) => relative(SRC, file).split(sep).join('/'))
    expect(giving).toEqual(['areas/sales/orders/record/OrderRecord.tsx'])
  })
})

describe('owr-buildc-f6 row 19: Linked records on the real page — P\'s rows and the builder\'s ONLY doors (P rec.js:110-113)', () => {
  const value = withWorkOrders(order('IN_PRODUCTION'), [
    [21, 'RELEASED'],
    [22, 'IN_PROGRESS'],
    [23, 'DRAFT'],
  ])
  const sameQuote = [{ id: 'o2', number: 'SO-2026-0151' }]

  it('designLinkedOf keeps the Work orders row (no door) and the orders of the same quote; nothing else of the builder\'s', () => {
    const view = linkedRowsOf(input(value, { sameQuote, complaints: 1, returns: 0 }))
    expect(view.rows.map((row) => row.kind)).toEqual(expect.arrayContaining(['workOrders', 'shipments', 'invoices', 'complaints']))
    const kept = designLinkedOf(view)
    expect(kept.rows.map((row) => row.kind)).toEqual(['workOrders'])
    expect(kept.rows[0]).toMatchObject({ count: 3, door: null, parts: woRow(view)!.parts, href: woRow(view)!.href })
    expect(kept.quiet).toEqual([{ kind: 'sameQuote', number: 'SO-2026-0151', href: `${PREFIX}/sales/orders/o2` }])
    // No work order yet, Make work orders… due: the builder's row holds only its door — the real page draws nothing for it.
    const none = withWorkOrders(order('CONFIRMED'), [])
    expect(woRow(linkedRowsOf(input(none)))).toMatchObject({ count: 0, href: null })
    expect(designLinkedOf(linkedRowsOf(input(none))).rows).toEqual([])
  })

  it('the card on the real page: Work orders, Customer, Agreed prices, the same quote; the count says every row drawn; no door', () => {
    const record = base('owner', value, { tab: 'overview' }).record
    const model = { ...record, can: { ...record.can, price: true, pricelists: true }, flow: FLOW, depth: { depth: { value: { sameQuote } } } } as unknown as OrderRecordModel
    const html = render(createElement(LinkedCard, { order: value, model }), 'en')
    const text = textOf(html)
    // owr-buildc-lk1 (pin moved): each row is the ONE Linked row (its › an icon, not words); the same quote stays a quiet line (words ›).
    for (const words of ['Work orders 3 · 2 in work · 1 draft', 'Customer', 'Agreed prices', 'Same quote: SO-2026-0151 ›']) expect(text, words).toContain(words)
    expect(text).not.toContain('Work orders 3 · 2 in work · 1 draft ›')
    for (const gone of ['Shipments', 'Invoices', 'Deposit', 'Quote:', 'Made from request', 'Typed by the office', 'None yet', 'Make work orders', 'Create shipment']) expect(text, gone).not.toContain(gone)
    expect(html).toContain('<span class="fw-sec-n">3</span>') // Work orders · Customer · Agreed prices (P: links.length)
    expect(html).not.toContain('fw-so-ov-doors')
    // The older face (a design case without the flow) keeps today's rows and doors.
    const older = textOf(render(createElement(LinkedCard, { order: value, model: { ...model, flow: null } }), 'en'))
    expect(older).toContain('Shipments')
  })

  it('the Work orders row opens the first DRAFT work order (the lead\'s A); no draft, or no workorders.view: the Production tab', () => {
    const tab = `${PREFIX}/sales/orders/${value.id}?tab=production`
    expect(woRow(linkedRowsOf(input(value)))!.href).toBe(`${PREFIX}/production/work-orders/0190f0e2-9191-7000-8000-000000000023`)
    const several = withWorkOrders(value, [
      [21, 'RELEASED'],
      [24, 'DRAFT'],
      [25, 'DRAFT'],
    ])
    expect(woRow(linkedRowsOf(input(several)))!.href).toBe(`${PREFIX}/production/work-orders/0190f0e2-9191-7000-8000-000000000024`)
    const noDraft = withWorkOrders(value, [
      [21, 'RELEASED'],
      [26, 'COMPLETED'],
    ])
    expect(woRow(linkedRowsOf(input(noDraft)))!.href).toBe(tab)
    expect(woRow(linkedRowsOf(input(value, { can: { ...canOf('owner'), viewWorkOrders: false } })))!.href).toBe(tab)
  })

  it('the source: the card draws designLinkedOf on the real page, the builder\'s doors only on the older face', () => {
    const view = read('areas/sales/orders/record/view/overview/LinkedCard.tsx')
    expect(view).toContain('const { rows, quiet } = design ? designLinkedOf(view) : view')
    expect(view).toContain('count: rows.length + (order.party ? 1 : 0) + bookRows')
    expect(view).toContain('{view.none.length > 0 && <QuietLine>') // owr-buildc-lk1 (pin moved): only the older face draws the kit's list
  })
})

describe('owr-buildc-f6 row 20: a Draft / Sent order\'s Linked records say "Agreed prices <year>" to price readers (P rec.js:112)', () => {
  const record = kindsRecord({ request: { status: 'SENT', number: 'SEED-RQ-0001', requestedDate: '2027-01-01', customerRef: 'PO-ESEMPIO-1' } })
  const props = { record, life: 'SENT' as const, number: 'SEED-RQ-0001', customer: { id: 'party-1', name: 'Brand Alpha S.r.l.' }, prefix: '/w/SCA', picture: null, linesHref: '/w/SCA/sales/orders/new?draft=x&tab=lines' }
  it('the row and its door with the two rights; none without; counted', () => {
    const year = todayIn().slice(0, 4)
    const html = render(createElement(DraftOverview, { ...props, agreedPrices: true }), 'en')
    expect(textOf(html)).toContain(`Agreed prices ${year}`)
    expect(html).toContain('href="/w/SCA/finance/agreed-prices"')
    expect(html).toMatch(/Linked records<\/h2>[^]*?<span class="fw-sec-n">2<\/span>|<span class="fw-sec-n">2<\/span>[^]*?Linked records/)
    const without = render(createElement(DraftOverview, props), 'en')
    expect(textOf(without)).not.toContain('Agreed prices')
    expect(textOf(render(createElement(DraftOverview, { ...props, agreedPrices: true }), 'it'))).toContain(`Prezzi concordati ${year}`)
    expect(read('areas/sales/orders/draft/OfficeDraftPage.tsx')).toContain("agreedPrices: may('money.price') && may('pricelists.view'),")
    expect(read('areas/sales/orders/draft/view/OfficeDraftView.tsx')).toContain('agreedPrices={model.agreedPrices === true')
  })
})

describe('owr-buildc-f6 row 25: "Where it is now" says where each line is (P rec.js:48-51; the lead\'s row-4 rule)', () => {
  const answer = (life: OrderLifeAnswer['life'], note: OrderLifeAnswer['note'] = null): OrderLifeAnswer => ({ life, note })
  const line = (id: string, ordered: number, shipped: number, released = 0) => ({ id, progress: { ordered, shipped, released, closedShort: 0 } }) as unknown as Order['lines'][number]
  const baskets = [
    { card: card({ bundleId: '401', salesOrderLineId: LINE_BLK, progress: { done: 4, total: 6 } }), dept: CUT },
    { card: card({ bundleId: '402', salesOrderLineId: LINE_BLK, progress: { done: 1, total: 6 } }), dept: SEW },
    { card: card({ bundleId: '403', salesOrderLineId: LINE_RED }), dept: null },
  ]
  const partly = answer('SHIPPED', { kind: 'PARTLY_SHIPPED', shipped: 2, total: 14 })

  it('an order that left keeps the life chip on every line; otherwise the line\'s own place', () => {
    for (const life of ['SHIPPED', 'AT_OUR_WAREHOUSE', 'DELIVERED'] as const) expect(whereNowOf(line(LINE_BLK, 8, 8), baskets, answer(life)), life).toBeNull()
    expect(whereNowOf(line(LINE_BLK, 8, 2), baskets, partly)).toEqual({ kind: 'partlyShipped', shipped: 2, total: 8 })
    expect(whereNowOf(line(LINE_BLK, 8, 0), baskets, partly)).toEqual({ kind: 'dept', dept: SEW })
    // Past its last department and released: ready to ship; not released yet: it waits for Quality, never "ready".
    expect(whereNowOf(line(LINE_RED, 6, 0, 6), baskets, answer('READY_TO_SHIP'))).toEqual({ kind: 'ready' })
    expect(whereNowOf(line(LINE_RED, 6, 0), baskets, answer('IN_PRODUCTION'))).toEqual({ kind: 'release' })
    expect(whereNowOf(line(LINE_RED, 6, 0), null, answer('CONFIRMED'))).toEqual({ kind: 'life' })
    // A partly shipped order is Shipped in the nine words: a line of it with nothing shipped and no basket is never "Shipped".
    expect(whereNowOf(line(LINE_RED, 6, 0, 6), null, partly)).toEqual({ kind: 'ready' })
    expect(whereNowOf(line(LINE_RED, 6, 0, 2), null, partly)).toEqual({ kind: 'making' })
  })

  it('basketsWhereOf (the factored rule): none → null; none at a department → Ready; else the basket furthest behind', () => {
    expect(basketsWhereOf([])).toBeNull()
    expect(basketsWhereOf([baskets[2]!])).toEqual({ kind: 'ready' })
    expect(basketsWhereOf(baskets.slice(0, 2))).toEqual({ kind: 'dept', dept: SEW })
  })

  it('LinesWhere draws each line\'s chip; a line with no place of its own keeps the life chip', () => {
    const rows = [
      { id: 'a', name: 'Jacket 1', pieces: 8, picture: null, where: { kind: 'dept' as const, dept: SEW } },
      { id: 'b', name: 'Jacket 2', pieces: 6, picture: null, where: { kind: 'partlyShipped' as const, shipped: 2, total: 6 } },
      { id: 'c', name: 'Jacket 3', pieces: 4, picture: null, where: { kind: 'making' as const } },
      { id: 'd', name: 'Jacket 4', pieces: 2, picture: null, where: { kind: 'life' as const } },
      { id: 'e', name: 'Jacket 5', pieces: 1, picture: null },
    ]
    // Owner round 2026-12-17 (question 1 = A): the card draws the first two lines (lib/mockup-view/where-lines) — each pair drawn on its own.
    const html = [0, 2, 4].map((at) => render(createElement(LinesWhere, { lines: rows.slice(at, at + 2), life: 'CONFIRMED' }), 'en')).join('')
    const text = textOf(html)
    for (const words of ['Stitching', '2 of 6 shipped', 'In production']) expect(text, words).toContain(words)
    expect(html).toContain('fw-dept-chip')
    expect(text.match(/Waits for the print/g)?.length).toBe(2)
    expect(read('areas/sales/orders/record/view/overview/WhereCard.tsx')).toContain('where: whereNowOf(line, baskets, life) }))')
    expect(read('areas/sales/orders/record/view/overview/FlowProgressCard.tsx')).toContain("import { CardInfo, LineWhereChip, LinesTable } from './FlowParts'")
  })
})

describe('owr-buildc-f6 W17: Shipments › a piece row says its line\'s department and its baskets (P ship.js:25-28, :157)', () => {
  const baskets = [
    { card: card({ bundleId: '405', salesOrderLineId: LINE_BLK, progress: { done: 1, total: 6 } }), dept: CUT },
    { card: card({ bundleId: '406', salesOrderLineId: LINE_BLK, progress: { done: 3, total: 6 } }), dept: SEW },
    { card: card({ bundleId: '407', salesOrderLineId: LINE_RED }), dept: null },
    { card: card({ bundleId: '408', salesOrderLineId: LINE_RED }), dept: null, outside: true },
  ]
  it('in work: the department of the basket furthest behind; the names only on the line\'s ONLY row of its place', () => {
    const one = rowBasketsOf([{ key: 'm1', lineId: LINE_BLK, part: 'making' }], baskets)
    expect(one.get('m1')).toEqual({ dept: CUT, names: ['B-0405', 'B-0406'] })
    // A line split over sizes: two rows in work — the department on both, no basket given to either (a card names no size).
    const split = rowBasketsOf(
      [
        { key: 'm1', lineId: LINE_BLK, part: 'making' },
        { key: 'm2', lineId: LINE_BLK, part: 'making' },
      ],
      baskets,
    )
    expect(split.get('m1')).toEqual({ dept: CUT, names: [] })
    expect(split.get('m2')).toEqual({ dept: CUT, names: [] })
  })

  it('ready: its ready baskets by name (an outside step is not ready); no basket, only an outside step, or a row that left: nothing', () => {
    expect(rowBasketsOf([{ key: 'r1', lineId: LINE_RED, part: 'ready' }], baskets).get('r1')).toEqual({ dept: null, names: ['B-0407'] })
    expect(rowBasketsOf([{ key: 'm1', lineId: LINE_BLK, part: 'making' }], null).size).toBe(0)
    expect(rowBasketsOf([{ key: 'm1', lineId: LINE_RED, part: 'making' }], [baskets[3]!]).size).toBe(0)
    for (const part of ['shipped', 'delivered', 'atWarehouse', 'packed', 'draft'] as const) expect(rowBasketsOf([{ key: 'x', lineId: LINE_BLK, part }], baskets).size, part).toBe(0)
  })

  it('the section reads the page\'s baskets; the department chip comes before the making chips; today\'s rows and chips stay', () => {
    const where = read('areas/sales/orders/record/shipments/view/WhereSection.tsx')
    expect(where).toContain('const baskets = rowBasketsOf(rows, model.flow?.baskets)')
    expect(where).toContain('atWarehouse, received, labels)')
    expect(where.indexOf("if (part === 'making' && dept) return <DeptChip dept={dept} />")).toBeGreaterThan(-1)
    expect(where.indexOf("if (part === 'making' && dept)")).toBeLessThan(where.indexOf("if (part === 'making') return makingWordOf(order)"))
    expect(where).toContain('<span className="fw-os-mu fw-os-code">{baskets.names.join(\' · \')}</span>')
  })
})
