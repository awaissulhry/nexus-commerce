import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { backPlaceOf, cameFromBack } from './back'

/**
 * owr-b-58 (FINISH row 1, part 3; P nav.js:3-6 + ui.js:306-311; the Owner's round 15: "go back from anywhere") — every office record
 * page with an address of its own: its band's plain Back link goes where the person came from (the office frame's one rule).
 */
const A = '/w/A'
const here = `${A}/products/materials/m1`
const own = `${A}/products/materials`

describe('owr-b-58: the office frame\'s Back for a plain Back link', () => {
  it('nothing before → the page\'s own link', () => {
    expect(cameFromBack(own, here, backPlaceOf([], { prefix: A, here }))).toBeNull()
  })

  it('the page\'s own list with the filter the person had → that address, the page\'s own word', () => {
    const place = backPlaceOf([`${here}?tab=stock`, `${own}?q=lining`], { prefix: A, here })
    expect(cameFromBack(own, here, place)).toEqual({ href: `${own}?q=lining`, ownWord: true })
  })

  it('an order the person came from → the order, the place\'s word', () => {
    const place = backPlaceOf([`${A}/sales/orders/o1?tab=lines`], { prefix: A, here })
    expect(place).toEqual({ href: `${A}/sales/orders/o1?tab=lines`, kind: 'order' })
    expect(cameFromBack(own, here, place)).toEqual({ href: `${A}/sales/orders/o1?tab=lines`, ownWord: false })
  })

  it('a record that is a query on its own Back\'s page keeps its own link (its address cannot name it)', () => {
    const list = `${A}/finance/invoices`
    const place = backPlaceOf([`${A}/home/today`], { prefix: A, here: list })
    expect(cameFromBack(list, list, place)).toBeNull()
  })

  it('the frame draws it in the design band and in the classic header (pins)', () => {
    const frame = readFileSync(new URL('../../areas/_shared/record-frame/RecordFrame.tsx', import.meta.url), 'utf8')
    expect(frame).toContain('const back = useCameFromBack(band.back, pathname)')
    expect(frame).toContain('<ChevronLeft size={14} aria-hidden />\n        {back}')
    expect(frame).toContain('backLabel={back}')
    expect(frame).not.toContain('{band.back}')
    const link = readFileSync(new URL('./BackLink.tsx', import.meta.url), 'utf8')
    expect(link).toContain('isValidElement(back) && back.type === Link')
  })
})
