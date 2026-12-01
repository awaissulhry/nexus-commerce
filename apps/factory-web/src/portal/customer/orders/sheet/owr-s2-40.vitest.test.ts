import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { orderRowSchema, type OrderRow } from '../api'
import { sheetOrderOf } from './adapter'

/**
 * owr-s2-40 (plan.md § 3 D3 a; prototype portal.js:22 the List's `orderPage(o, 52)`, :24 the card's `orderPage(o, 64)`, sheet.js:127-128)
 * — the portal door of the front + back pair: GET /portal/sales-orders/sheet's `pictures` (each line's, owr-s2-1; the row's, owr-s2-40)
 * read through this app's `/api` and handed to the ONE sheet part as `pair` — the Sheet's rows, the List's rows and the phone cards read
 * the same order; the List's picture column holds the 52 px page. Tests written; run at the end.
 */

const t = (key: string) => key
const ctx = { locale: 'en' as const, t, ownColumns: [] }
const small = (url: string) => ({ small: { url, expiresAt: '2026-12-01T10:01:00.000Z' } })

function row(over: Record<string, unknown> = {}): OrderRow {
  return orderRowSchema.parse({
    kind: 'ORDER',
    id: 'order-1',
    customerRef: 'PO-EX-1',
    subject: null,
    number: null,
    yourNumber: { seq: 12, words: { it: 'Il vostro ordine 12', en: 'Your order 12' } },
    orderedOn: null,
    status: 'CONFIRMED',
    words: { it: 'Confermato', en: 'Confirmed' },
    promiseDate: null,
    originalPromiseDate: null,
    promiseMoved: false,
    movedLately: false,
    requestedDate: '2027-02-01',
    pieces: { ordered: 6, shipped: 0, open: 6 },
    netAmount: 410,
    currency: 'EUR',
    nextShipment: null,
    progressPercent: null,
    page: { kind: 'order', id: 'order-1' },
    life: 'CONFIRMED',
    lines: [
      { id: 'l-1', seq: 1, model: { kind: 'OWN', words: 'Alpha race suit', garmentType: null }, material: 'Cowhide black', sizes: '2 × 50', pieces: 4, ownValues: {} },
      { id: 'l-2', seq: 2, model: { kind: 'OWN', words: 'Alpha race suit', garmentType: null }, material: 'Cowhide red', sizes: '2 × 52', pieces: 2, ownValues: {} },
    ],
    ownColumnIds: [],
    waits: [],
    may: { edit: false, send: false, delete: false, takeBack: false, picture: true },
    ...over,
  })
}

describe('owr-s2-40 the portal read\'s pair', () => {
  it('the row\'s pair and each line\'s: each side\'s small address (a path through /api), handed to the part as `pair`', () => {
    const order = sheetOrderOf(
      row({
        pictures: { front: small('/local-files?token=f'), back: small('https://store.example.com/b.webp') },
        lines: [
          { id: 'l-1', seq: 1, model: { kind: 'OWN', words: 'Alpha race suit', garmentType: null }, material: 'Cowhide black', sizes: '2 × 50', pieces: 4, ownValues: {}, pictures: { front: small('/local-files?token=f'), back: small('https://store.example.com/b.webp') } },
          { id: 'l-2', seq: 2, model: { kind: 'OWN', words: 'Alpha race suit', garmentType: null }, material: 'Cowhide red', sizes: '2 × 52', pieces: 2, ownValues: {}, pictures: { front: small('/local-files?token=r'), back: null } },
        ],
      }),
      ctx,
    )
    expect(order.pair).toEqual({ front: '/api/local-files?token=f', back: 'https://store.example.com/b.webp' })
    expect(order.lines.map((line) => line.pair)).toEqual([
      { front: '/api/local-files?token=f', back: 'https://store.example.com/b.webp' },
      { front: '/api/local-files?token=r', back: null },
    ])
    // The part's "+n" counts the order's other lines (prototype ui.js:19 `o.items.length - 1`).
    expect(order.lines).toHaveLength(2)
  })

  it('no pair (an older answer, null, no address yet, a shape this page does not know): `pair` null — the one picture as before', () => {
    for (const pictures of [undefined, null, { front: { small: null }, back: { small: null } }, { front: 'made-up', back: 7 }]) {
      const order = sheetOrderOf(row({ pictures }), ctx)
      expect(order.pair, JSON.stringify(pictures)).toBeNull()
      for (const line of order.lines) expect(line.pair, JSON.stringify(pictures)).toBeNull()
    }
  })

  it('no file id, name or price reaches the part through the pair', () => {
    const order = sheetOrderOf(row({ pictures: { front: { ...small('/local-files?token=f'), fileId: 'f-1', originalName: 'made-up.jpg' }, back: null } }), ctx)
    expect(JSON.stringify([order.pair, ...order.lines.map((line) => line.pair)])).not.toMatch(/fileId|originalName|price|amount/i)
  })
})

describe('owr-s2-40 the List\'s picture column (prototype portal.js:22 `td.pc`, v2.css:122 + :127)', () => {
  const view = readFileSync(new URL('../view/PortalListView.tsx', import.meta.url), 'utf8')
  const css = readFileSync(new URL('../list.css', import.meta.url), 'utf8')
  it('the 52 px page (74 px) + 10 px in + 2 px = 86 px; the pair at 52 px', () => {
    expect(view).toContain("{ colId: 'picture', headerName: '', headerTooltip: words('col.picture'), width: 86, minWidth: 86, resizable: false, cellRenderer: PictureCell, cellClass: ['fw-pol-cell', 'fw-pol-piccell'] },")
    expect(css).toMatch(/\.fw-pol \.fw-pair \{\s*--fw-pair-h: 52px;/)
    expect(css).toMatch(/\.fw-pol \.ag-cell\.fw-pol-piccell \{\s*padding-left: var\(--nds-space-10\);\s*padding-right: var\(--nds-space-2\);/)
  })
})
