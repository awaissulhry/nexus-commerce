import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createTranslator, catalogueFor } from '../../../../../lib/i18n/messages'
import { readLine, readRow } from './fixtures'
import { sheetRowSchema } from './api'
import { sheetOrderOf } from './map'

/**
 * owr-s2-40 (plan.md § 3 D3 a; prototype office.js:28 the List's `orderPage(o, 46)`, sheet.js:127-128, :237 the cards' `orderPage(o, 64)`)
 * — the office door of the front + back pair: GET /sales/orders/sheet's `pictures` (a line's and the row's, additive) read through this
 * app's `/api` and handed to the ONE sheet part as `pair`; the List's picture column holds the 46 px page. Tests written; run at the end.
 */

const t = createTranslator('en', catalogueFor('en', 'orders-sheet', 'office'))
const PREFIX = '/w/demo'
const small = (url: string) => ({ small: { url, expiresAt: '2026-12-01T10:01:00.000Z' } })

describe('owr-s2-40 the office read\'s pair', () => {
  it('a row\'s and a line\'s pair: each side\'s small address (a path through /api), handed to the part as `pair`', () => {
    const read = sheetRowSchema.parse({
      ...readRow({ lines: [readLine(1), readLine(2)] }),
      pictures: { front: small('/local-files?token=f'), back: small('https://store.example.com/b.webp') },
      lines: [
        { ...readLine(1), pictures: { front: small('/local-files?token=f'), back: small('https://store.example.com/b.webp') } },
        { ...readLine(2), pictures: { front: small('/local-files?token=f2'), back: null } },
      ],
    })
    const order = sheetOrderOf(read, PREFIX, t)
    expect(order.pair).toEqual({ front: '/api/local-files?token=f', back: 'https://store.example.com/b.webp' })
    expect(order.lines[0]!.pair).toEqual({ front: '/api/local-files?token=f', back: 'https://store.example.com/b.webp' })
    expect(order.lines[1]!.pair).toEqual({ front: '/api/local-files?token=f2', back: null })
  })

  it('no pair (an older answer, null, no address yet, a shape this page does not know): `pair` null — the one picture as before', () => {
    for (const pictures of [undefined, null, { front: { small: null }, back: { small: null } }, { front: 'made-up', back: 7 }]) {
      const read = sheetRowSchema.parse({ ...readRow(), pictures, lines: [{ ...readLine(1), pictures }] })
      const order = sheetOrderOf(read, PREFIX, t)
      expect(order.pair, JSON.stringify(pictures)).toBeNull()
      expect(order.lines[0]!.pair, JSON.stringify(pictures)).toBeNull()
    }
  })

  it('no file id, name or price reaches the part through the pair', () => {
    const read = sheetRowSchema.parse({ ...readRow(), pictures: { front: { ...small('/local-files?token=f'), fileId: 'f-1' }, back: null } })
    expect(JSON.stringify(sheetOrderOf(read, PREFIX, t).pair)).not.toMatch(/fileId|price|amount/i)
  })
})

describe('owr-s2-40 the List\'s picture column (prototype office.js:28 `td.pc`, v2.css:122 + :127)', () => {
  const view = readFileSync(new URL('./OfficeListView.tsx', import.meta.url), 'utf8')
  const css = readFileSync(new URL('./office-sheet.css', import.meta.url), 'utf8')
  it('the 46 px page (65 px) + 10 px in + 2 px = 78 px; the pair at 46 px', () => {
    expect(view).toContain("picture: { width: 78, minWidth: 78, resizable: false, cellRenderer: PictureCell, cellClass: ['fw-osl-cell', 'fw-osl-piccell'] },")
    expect(css).toMatch(/\.fw-osl \.fw-pair \{\s*--fw-pair-h: 46px;/)
    expect(css).toMatch(/\.fw-osl \.ag-cell\.fw-osl-piccell \{\s*padding-left: var\(--nds-space-10\);\s*padding-right: var\(--nds-space-2\);/)
  })
})
