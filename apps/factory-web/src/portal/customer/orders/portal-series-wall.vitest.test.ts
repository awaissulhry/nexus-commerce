import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CUSTOMER_ORDER_STATUSES, CUSTOMER_STATUS_WORDS } from '@nexus/factory-domain/sales/portal-orders/status'
import { SALES_ORDER_STATUSES } from '@nexus/factory-domain/sales/orders/orders'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { StateChip } from '../../../lib/order-cells/view/StateChip'
import { fromOrderText, productRowsOf } from '../../../lib/order-draft/model'
import type { OrderStatusCode } from '../../../lib/order-cells/model'
import type { OrderRecord } from './api'
import { orderRecord, PREFIX, progressRead, requestsOf, shipmentsRead } from './design-data'
import { draftOf } from './request/fixtures'
import { requestFrameOf } from './request-record'
import type { OrderRecordViewModel } from './view/OrderRecordView'
import { orderGridLinesOf } from '../../../lib/lines-grid/order/model'
import { linesHostOf } from './lines/design-data'
import { portalLinesIn } from './lines/model'
import { PortalLines } from './lines/PortalLines'
import { OverviewTab } from './view/OverviewTab'
import { LinesTab } from './view/LinesTab'
import { ShipmentsTab } from './view/ShipmentsTab'

/**
 * owr-s2-17 (S4's look round P1, lead 14 10:0x; look/S2.md Batch D) — THE PORTAL SERIES WALL: the customer never reads an office
 * series — no SO- (the order), no RQ- (the request), no SH- (the shipment). The portal names its orders by the customer's own number
 * ("Your order 14") and its PO. Written, not run (the Owner's rule: checks at the end).
 *
 * Where the look round saw "SEED-SO-0101" and a raw "PARTLY_SHIPPED": the portal PRICES page (S4's read `pricing/prices.ts` and its cell
 * `lib/prices-sheet` LifeChip) — fixed by S4 in owr-s4-10 (#2342; LF2/shared-asks.md 10:06 withdrawn). S2's portal surfaces are pinned here: the order
 * page's tabs drawn from reads that DO carry office series (the record's stray `number`, the shipment's `number`, the request's
 * `number` and `salesOrder.number`, a copied line's `source.orderNumber`) print none of them, and the views' code never reads them.
 * The one exception (box labels with a QR, 2026-12-22): a shipment with boxes shows each box's own code, `<shipment number>-<box number>`,
 * because it is printed on the box in the customer's hands (lib/box-receipt BoxList; `shipmentsRead()` here has no boxes).
 */

const SERIES = /\b(SO|RQ|SH)-/

/** A record whose read carries the office series in places the page must never draw (an older server, a stray key). */
function leakyRecord(): OrderRecord {
  const record = orderRecord({ status: 'PARTLY_SHIPPED' })
  return { ...record, order: { ...record.order, number: 'SEED-SO-0101' } as OrderRecord['order'] }
}

function viewModel(record: OrderRecord, tab: OrderRecordViewModel['tab']): OrderRecordViewModel {
  return {
    state: 'ready',
    record,
    tab,
    prefix: PREFIX,
    offlineSince: null,
    notice: null,
    revision: { state: 'ready', page: null },
    reconfirmHeld: null,
    progress: { state: 'ready', read: progressRead() },
    requests: { state: 'ready', items: requestsOf() },
    withdrawHeld: null,
    changeHeld: null,
    pay: {},
    shipments: { state: 'ready', read: shipmentsRead() },
    fileHeld: null,
    openLine: null,
    copied: null,
    dialog: null,
    production: { state: 'hidden', read: null },
    waitingHref: `${PREFIX}/waiting`,
  }
}

describe('the portal series wall — no SO- / RQ- / SH- on the customer’s order page', () => {
  it('Overview, Lines and Shipments drawn from reads that carry SO- and SH- print neither (en + it)', () => {
    const record = leakyRecord()
    expect(shipmentsRead().shipments[0]!.number).toMatch(SERIES) // the fixture does carry one: the test is not empty
    for (const locale of ['en', 'it'] as const) {
      const overview = render(createElement(OverviewTab, { model: viewModel(record, 'overview'), record, actions: {} }), locale)
      const lines = render(createElement(LinesTab, { model: { ...viewModel(record, 'lines'), lines: createElement(PortalLines, linesHostOf(record)) }, record }), locale)
      const shipments = render(createElement(ShipmentsTab, { model: viewModel(record, 'shipments'), actions: {} }), locale)
      for (const html of [overview, lines, shipments]) expect(textOf(html)).not.toMatch(SERIES)
    }
    // The grid draws its rows in the browser: what they hold, with a stray number on the line too.
    const lines = record.lines.map((line) => ({ ...line, number: 'SEED-SO-0101' }))
    const rows = orderGridLinesOf({ lines: portalLinesIn({ lines }, () => null), asks: [] }).rows
    expect(rows.length).toBeGreaterThan(0)
    expect(JSON.stringify(rows)).not.toMatch(SERIES)
  })

  it('a Draft / Sent order (the request) is "Your order · <subject>": never its RQ- number, never the order’s SO- number', () => {
    const sent = draftOf({ status: 'SENT' })
    const leaky = { ...sent, request: { ...sent.request, number: 'RQ-2026-0042', salesOrder: { id: 'so-1', number: 'SEED-SO-0101' } } }
    const frame = requestFrameOf(leaky, { orderName: 'Your order' }, { mayOrder: true, mayDraft: true, preview: false })
    expect(frame.title.startsWith('Your order')).toBe(true)
    expect(JSON.stringify(frame)).not.toMatch(SERIES)
  })

  it('a copied line names its past order by the customer’s own number or its day, never `source.orderNumber`', () => {
    const t = (key: string, params?: Readonly<Record<string, string | number>>) => `${key}:${JSON.stringify(params ?? {})}`
    const day = (date: string) => date
    expect(fromOrderText({ yourNumber: { seq: 14, words: { en: 'Your order 14', it: 'Il vostro ordine 14' } }, customerRef: null, orderDate: '2026-11-01' }, t, day)).toContain('"seq":14')
    expect(fromOrderText({ yourNumber: null, customerRef: 'PO-77', orderDate: '2026-11-01' }, t, day)).not.toMatch(SERIES)
    // the rows keep only the customer's own number, its PO and its day of a source — the office's `orderNumber` never enters a row
    const sent = draftOf({ status: 'SENT' })
    const line = sent.request.lines[0]
    if (line) {
      const leaky = { ...sent.request, lines: [{ ...line, source: { orderLineId: 'ol-1', orderId: 'so-1', orderNumber: 'SEED-SO-0101', yourNumber: null, customerRef: null, orderDate: '2026-11-01' } }] }
      expect(JSON.stringify(productRowsOf(leaky))).not.toMatch(SERIES)
    }
  })

  it('the views’ code never reads an office series (orderNumber, salesOrder.number, request.number, sent.number)', () => {
    const roots = ['./view', './lines', './sheet/view', '../neworder/view', '../../../lib/order-draft/view', '../../../lib/orders-sheet/view', '../../../lib/lines-grid', '../../../lib/files-cell', '../../../lib/product-cell']
    const files = roots.flatMap((root) => walk(new URL(root, import.meta.url).pathname)).filter((file) => /\.tsx?$/.test(file) && !/\.test\./.test(file))
    expect(files.length).toBeGreaterThan(10)
    for (const file of files) {
      const code = readFileSync(file, 'utf8')
      expect(code, file).not.toMatch(/\borderNumber\b|salesOrder\??\.number|request\??\.number\b|\bsent\??\.number\b/)
    }
  })
})

describe('every order state has its words — no raw status code on screen (en + it)', () => {
  it('each office, customer and request status draws the nine words (+ its note), never the code (PARTLY_SHIPPED …)', () => {
    const codes: OrderStatusCode[] = [...SALES_ORDER_STATUSES, ...CUSTOMER_ORDER_STATUSES, 'DRAFT', 'SENT', 'ACCEPTED', 'REFUSED', 'WITHDRAWN']
    for (const locale of ['en', 'it'] as const) {
      for (const code of codes) {
        const text = textOf(render(createElement(StateChip, { status: code, pieces: { shipped: 2, total: 7 } }), locale))
        expect(text, `${locale} ${code}`).not.toMatch(/\b[A-Z]{2,}(?:_[A-Z]+)+\b/)
        expect(text.trim().length, `${locale} ${code}`).toBeGreaterThan(0)
      }
    }
  })

  it('the order page’s status words (the read’s `words`, the domain’s CUSTOMER_STATUS_WORDS) cover every customer status in en and it', () => {
    for (const code of CUSTOMER_ORDER_STATUSES) {
      for (const locale of ['en', 'it'] as const) {
        const said = CUSTOMER_STATUS_WORDS[code][locale]
        expect(said.trim().length, `${locale} ${code}`).toBeGreaterThan(0)
        expect(said, `${locale} ${code}`).not.toMatch(/\b[A-Z]{2,}(?:_[A-Z]+)+\b/)
      }
    }
  })
})

function walk(dir: string): string[] {
  let out: string[] = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    out = statSync(path).isDirectory() ? [...out, ...walk(path)] : [...out, path]
  }
  return out
}
