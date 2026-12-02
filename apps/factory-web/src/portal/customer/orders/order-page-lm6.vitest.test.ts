import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CUSTOMER_STATUS_WORDS } from '@nexus/factory-domain/sales/portal-orders/status'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { orderBandOf } from './band'
import { orderRecord, orderWords, PREFIX, progressRead, requestsOf } from './design-data'
import type { OrderRecordViewModel } from './view/OrderRecordView'
import { OverviewTab } from './view/OverviewTab'
import { designScreen as recordScreen } from './record/fixtures'

/**
 * owb-po-lm6 — the order page after the look round 3 (look/S1.md rows 0 and 4): a partly shipped order reads its chip's words, the band's
 * primary at the design's size, the open tab's thick bar, Overview's two columns in the design's order, Next dates' six steps, "All
 * lines" in its own case, the head line on a phone, the skip link in the reader's language, the sub-sidebar as an open column.
 */

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
const draw = (id: string, locale: 'en' | 'it' = 'en') => render(createElement(recordScreen.view, { model: recordScreen.cases.find((item) => item.id === id)!.model }), locale)

function overview(record = orderRecord(), over: Partial<OrderRecordViewModel> = {}) {
  const model = {
    state: 'ready',
    record,
    tab: 'overview',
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
    fileHeld: null,
    openLine: null,
    copied: null,
    dialog: null,
    ...over,
  } as unknown as OrderRecordViewModel
  return render(createElement(OverviewTab, { model, record, actions: {} }), 'en')
}

describe('item 1 — a partly shipped order says what its chip says', () => {
  it('"Shipped · 2 of 7." — never "In production." — and the Shipped step says how many left', () => {
    const record = orderRecord({ status: 'PARTLY_SHIPPED', words: CUSTOMER_STATUS_WORDS.PARTLY_SHIPPED }, { pieces: { ...orderRecord().pieces, ordered: 7, shipped: 2, open: 5 } })
    const text = textOf(overview(record))
    expect(text).toContain('Shipped · 2 of 7.')
    expect(text).not.toContain('In production.')
    expect(text).toContain('2 of 7 shipped')
  })
})

describe('items 2, 3 — the band’s primary at the design’s size; the open tab’s thick bar', () => {
  it('the primary is DS lg; the order’s tabs are the DS lg strip (a bar under the open tab, the hairline under the strip)', () => {
    // owb-po-lm6b (S1-webA's ask): the size is the band action's own (`size`), lg on the order's primary.
    expect(read('../../shell/view/PortalShellView.tsx')).toContain("size={action.size ?? 'sm'}")
    expect(read('./band.ts')).toContain("variant: 'primary', size: 'lg', phone: 'band', icon: createElement(ArrowLeftRight,")
    for (const file of ['./view/OrderRecordView.tsx', './view/RequestOrderView.tsx']) expect(read(file), file).toContain('size="lg" overflow="scroll" linkAs={TabLink}')
    expect(draw('overview')).toContain('nds-tabs lg')
  })
})

describe('item 4 — Overview in the design’s exact order; Next dates’ six steps; "All lines"', () => {
  // owr-s2-36 (pin moved, look round 6 M-47; P/rec.js:120 `secFlow(reqs, dates, pay, photos, facts, linked)`): What you pay under Next dates.
  it('two columns: LEFT Asks & changes → Next dates → What you pay, RIGHT Order facts', () => {
    const html = draw('ov-early')
    const cols = html.split('class="fw-plk-col"')
    expect(cols.length).toBe(3)
    expect(cols[1]).toContain('Asks &amp; changes')
    expect(cols[1]).toContain('Next dates')
    expect(cols[1]).toContain('What you pay')
    expect(cols[1]!.indexOf('Next dates')).toBeLessThan(cols[1]!.indexOf('What you pay'))
    expect(cols[2]).not.toContain('What you pay')
    expect(cols[2]).toContain('Order facts')
  })

  // owr-s2-28 (pin moved, look M-47; P/rec.js:103 `lvl >= 2 && …stepsLine(o)`): the six steps from + Gates & dates up; the design case
  // 'ov-early' (+ Progress) and the level Status draw none.
  it('Confirmed · Printed · In production · Quality check · Packed · Shipped, done from the status; the rest "to come" (+ Gates & dates up)', () => {
    const confirmed = overview(orderRecord({ status: 'CONFIRMED', words: CUSTOMER_STATUS_WORDS.CONFIRMED, promiseMoved: false }, { promiseHistory: [], productionLevel: 'GATES' }), { production: { state: 'hidden', read: null }, progress: { state: 'hidden', read: null } })
    expect(draw('ov-early')).not.toContain('aria-label="The steps of the order"')
    expect(overview(orderRecord({ status: 'CONFIRMED', words: CUSTOMER_STATUS_WORDS.CONFIRMED }, { productionLevel: 'STATUS' }), { production: { state: 'hidden', read: null } })).not.toContain('aria-label="The steps of the order"')
    const steps = confirmed.slice(confirmed.indexOf('aria-label="The steps of the order"'))
    for (const word of ['Confirmed', 'Printed', 'In production', 'Quality check', 'Packed', 'Shipped']) expect(steps, word).toContain(word)
    expect(steps.match(/<li class="is-done">/g)?.length).toBe(1)
    expect(textOf(steps)).toContain('to come')
    const sent = textOf(overview(orderRecord({ status: 'REQUESTED', words: CUSTOMER_STATUS_WORDS.REQUESTED })))
    expect(sent).not.toContain('Quality check')
  })

  it('"All lines" sits outside the small-caps label (its own case)', () => {
    const html = draw('ov-early')
    const head = html.slice(html.indexOf('class="fw-plk-where-h"'), html.indexOf('All lines') + 10)
    expect(head).toMatch(/<span class="fw-pord-rows-h">Progress by line<span class="fw-pord-sec-n">\d+<\/span><\/span>/)
  })
})

describe('items 5, 6, 7 — the phone head, the skip link, the sub-sidebar', () => {
  it('a narrow card keeps its head on ONE line (the ⓘ and the buttons at its right end)', () => {
    expect(read('./view/sections.css')).toMatch(/@container fw-pord-sec \(max-width: 560px\) \{\s*\.fw-pord-sec-head \{ flex-wrap: nowrap; \}/)
  })

  it('the skip link speaks the reader’s language (the portal’s own), the root one hidden while the portal shows', () => {
    const shell = read('../../shell/view/PortalShellView.tsx')
    expect(shell).toContain('<a href="#main-content" className="fw-skip">')
    expect(shell).toContain("{t('a11y.skip')}")
    expect(read('../../shell/portal-shell.css')).toMatch(/body:has\(\.fw-portal\) > \.fw-skip \{\s*display: none;/)
    expect(orderWords('en').t('look.dates.toCome')).toBe('to come')
  })

  // owb-po-lm6b (Owner rule 2026-11-28 22:14: "it isn't supposed to be a vertical bar along the left side"): lm6's open column is undone.
  it('no open column of the area’s pages at any width — they open from the band’s title button; the Orders row keeps its count', () => {
    const shell = read('../../shell/view/PortalShellView.tsx')
    expect(shell).not.toContain('useDockedNav')
    expect(shell).not.toContain('WorkspaceSubheader pinned')
    // owb-po-lm6c: the office's part (one part, both doors) — the DS WorkspaceSubheader, never pinned, its ONE button.
    expect(shell.match(/<WorkspaceSubheader\b/g)).toHaveLength(1)
    expect(shell).toMatch(/<WorkspaceSubheader\s+chrome=\{chrome\}/)
    expect(read('../../shell/portal-shell.css')).not.toContain('.fw-ppinrow')
    expect(read('../../shell/nav/portal-nav.ts')).toContain("{ id: 'orders.list', label: 'nav.orders', href: '/orders', permission: 'portal.salesOrders.view', badge: 'orders', built: true }")
  })
})

describe('items 8, 9, 10 — the pictures (look round 4)', () => {
  it('the design stage fits the WHOLE picture (contain, never cropped), as mockViewer() fills its stage', () => {
    // owr-s2-where (pin moved): the page box is the shared face's A4 across (lib/mockup-view `.fw-mk-fit`); what a line without its design
    // file lays on the page is whole too.
    expect(read('../../../lib/mockup-view/mockup-view.css')).toMatch(/\.fw-mk-fit \{\s*display: grid;\s*place-items: center;\s*width: 100%;\s*aspect-ratio: 297 \/ 210;/)
    expect(read('./view/overview/look.css')).toMatch(/\.fw-plk-side img,\nimg\.fw-plk-one \{\s*width: 100%;\s*height: 100%;\s*min-height: 0;\s*object-fit: contain;/)
  })

  it('Progress by line on every order with lines — its own section only while pieces are made at the level Progress or more', () => {
    // owr-s2-28 (pin moved, look M-47): none at the level Status (P/rec.js:104 `lvl >= 1`).
    expect(read('./view/OverviewTab.tsx')).toContain('where: statusLevel || (making && cards.progress) ? null : (line) => placeOf(line, life, words),')
    const record = orderRecord({ status: 'PARTLY_SHIPPED', words: CUSTOMER_STATUS_WORDS.PARTLY_SHIPPED })
    expect(textOf(overview(record, { production: { state: 'hidden', read: null } }))).toContain('Progress by line')
  })

  it('the band’s picture carries the order’s pictures (a line each): web A’s mark draws "+N"', () => {
    const record = orderRecord()
    const band = orderBandOf({ words: orderWords('en'), record, prefix: PREFIX, facts: { ask: { held: null } }, picture: { onOpen: null } })
    expect(band.picture?.count).toBe(record.lines.filter((line) => line.kind !== 'FEE').length)
    expect(read('../../shell/view/PortalShellView.tsx')).toContain('{...(picture.count ? { styleCount: picture.count } : {})}')
  })
})

