import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { sheetLineHrefOf } from '../list/office-sheet/sheet-link'

/** A text order with no number yet opens the sheet's Drafts with the cursor on its line. */
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owr-s1-fx18 (3): "Open the sheet" for an order with no number yet', () => {
  it('by its number when it has one; a draft with none opens the sheet\'s Drafts with the cursor on the line; anything else: no door', () => {
    expect(sheetLineHrefOf('/w/SCA', { number: 'SEED-RQ-0002', status: 'SENT' }, 'l-1')).toBe('/w/SCA/sales/orders?q=SEED-RQ-0002&cell=l-1')
    expect(sheetLineHrefOf('/w/SCA', { number: null, status: 'DRAFT' }, 'l-1')).toBe('/w/SCA/sales/orders?life=drafts&cell=l-1')
    expect(sheetLineHrefOf('/w/SCA', { number: null, status: 'DRAFT' }, null)).toBe('/w/SCA/sales/orders?life=drafts')
    expect(sheetLineHrefOf('/w/SCA', { number: null, status: 'SENT' }, 'l-1')).toBeNull()
  })
  it('the page\'s notice builds it the ONE way', () => {
    expect(read('./view/OfficeDraftView.tsx')).toContain('const sheetHref = record ? sheetLineHrefOf(model.prefix, { number: headNumber, status: record.request.status }, firstText) : null')
  })
})
