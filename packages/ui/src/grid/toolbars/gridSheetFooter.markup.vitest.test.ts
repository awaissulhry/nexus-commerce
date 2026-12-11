/**
 * Outbound v2 round 2 — L2 (one sheet footer) and L3 (an area's phone touch sizes), rendered on the server.
 *
 *   GridSheetFooter: the count is the live region; pages + "Rows per page" only past one page (one size: no size
 *   control); the `?` with the keys, never on a phone (`touch`).
 *   AreaFrame phoneTouch: the root carries `nds-phone-touch`; off by default.
 */
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { AreaFrame } from '../../patterns/AreaFrame'
import { PHONE_TOUCH_CLASS, phoneTouchClass } from '../../lib/phoneTouch'
import { GridSheetFooter } from './GridSheetFooter'

const hints = [{ key: 'j', keyLabel: 'j', label: 'Next row', disabled: false }]
const pager = (pageCount: number, pageSizes?: number[]) => ({ page: 1, pageCount, pageSize: 50, pageSizes, onPage: () => {}, onPageSize: () => {} })
const html = (props: Parameters<typeof GridSheetFooter>[0]) => renderToStaticMarkup(h(GridSheetFooter, props))

describe('GridSheetFooter (L2): count · pages only past one page · ?', () => {
  it('one page: the count and the `?`, no pages, no rows per page', () => {
    const out = html({ count: '12 orders', hints, pager: pager(1) })
    expect(out).toContain('role="status"')
    expect(out).toContain('12 orders')
    expect(out).toContain('nds-grid-sheet-help')
    expect(out).not.toContain('nds-pager')
    expect(out).not.toContain('Rows per page')
  })

  it('more than one page: the pages and "Rows per page" beside the count, outside the live region', () => {
    const out = html({ count: '120 orders', hints, pager: pager(3) })
    expect(out).toContain('nds-pager')
    expect(out).toContain('Rows per page:')
    const live = out.slice(out.indexOf('role="status"'), out.indexOf('nds-grid-footstrip-grow'))
    expect(live).not.toContain('nds-pager')
  })

  it('a read with one page size: the pages without a size control', () => {
    const out = html({ count: '60 shipments', pager: pager(2, [50]) })
    expect(out).toContain('nds-pager')
    expect(out).not.toContain('Rows per page')
  })

  it('a phone: no key hint, 44 px page buttons', () => {
    const out = html({ count: '120 orders', hints, pager: pager(3), touch: true })
    expect(out).not.toContain('nds-grid-sheet-help')
    expect(out).toContain('nds-grid-sheetfoot touch')
  })
})

describe('AreaFrame phoneTouch (L3)', () => {
  it('marks the root only when asked', () => {
    expect(renderToStaticMarkup(h(AreaFrame, { subheader: null, phoneTouch: true }))).toContain(`class="nds-area-frame ${PHONE_TOUCH_CLASS}"`)
    expect(renderToStaticMarkup(h(AreaFrame, { subheader: null }))).toContain('class="nds-area-frame"')
    expect(phoneTouchClass(true)).toBe('nds-phone-touch')
    expect(phoneTouchClass(false)).toBe('')
  })
})
