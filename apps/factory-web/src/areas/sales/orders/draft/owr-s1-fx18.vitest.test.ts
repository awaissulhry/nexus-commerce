import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { messagesFor } from '../../../../lib/i18n/messages'
import { kindsRecord } from '../../../../portal/customer/neworder/design-data'
import { ORDER_FLOW_NS } from '../record/flow-words'
import { requestWaitsOf, type RequestWaitFacts, type RequestWaitMay } from '../record/overview/request-waits'
import { sheetLineHrefOf } from '../list/office-sheet/sheet-link'
import { DraftOverview } from './view/DraftOverview'

/**
 * owr-s1-fx18 (S1's last look walk, 2026-12-05; prototype rec.js:499-532 waitingOf + app.js:96 sheetGo): three small gaps of the Draft /
 * Sent page's Asks & changes, as P — (1) each group head carries its count chip (P `.fg-h` + `.s2n`); (2) "The order waits for your
 * confirmation" only on a SENT order (P `if (o.life === 'sent')`); (3) a draft text order with no number yet opens the sheet's Drafts with
 * the cursor on its line (P `UI.office.filter = o.life === 'draft' ? 'draft' : 'all'`).
 */
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const html = (node: ReactElement): string => renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', 'orders', ORDER_FLOW_NS]) }, node))
const FACTS: RequestWaitFacts = { status: 'SENT', confirm: true, customerOnHold: false, textOrder: true, priceToSet: false, waitingLines: 1 }
const MAY: RequestWaitMay = { write: true, doors: { hold: true, sheet: true, files: true } }

describe('owr-s1-fx18 (2): the confirmation row on a SENT order only, as P', () => {
  it('a Sent order waits for our confirmation; a Draft does not (the band keeps its Confirm)', () => {
    expect(requestWaitsOf(FACTS, MAY).map((row) => row.kind)).toEqual(['CONFIRM', 'NO_PRODUCT', 'LINES_WAIT'])
    expect(requestWaitsOf({ ...FACTS, status: 'DRAFT' }, MAY).map((row) => row.kind)).toEqual(['NO_PRODUCT', 'LINES_WAIT'])
  })
})

describe('owr-s1-fx18 (3): "Open the sheet" for an order with no number yet', () => {
  it('by its number when it has one; a draft with none opens the sheet\'s Drafts with the cursor on the line; anything else: no door', () => {
    expect(sheetLineHrefOf('/w/SCA', { number: 'SEED-RQ-0002', status: 'SENT' }, 'l-1')).toBe('/w/SCA/sales/orders?q=SEED-RQ-0002&cell=l-1')
    expect(sheetLineHrefOf('/w/SCA', { number: null, status: 'DRAFT' }, 'l-1')).toBe('/w/SCA/sales/orders?life=drafts&cell=l-1')
    expect(sheetLineHrefOf('/w/SCA', { number: null, status: 'DRAFT' }, null)).toBe('/w/SCA/sales/orders?life=drafts')
    expect(sheetLineHrefOf('/w/SCA', { number: null, status: 'SENT' }, 'l-1')).toBeNull()
  })
  it('the page\'s notice, its Asks row and the Confirm window build it the ONE way', () => {
    expect(read('./view/OfficeDraftView.tsx')).toContain('const sheetHref = record ? sheetLineHrefOf(model.prefix, { number: headNumber, status: record.request.status }, firstText) : null')
    expect(read('./view/ConfirmOrderWindowView.tsx')).toContain('const href = model.prefix !== undefined ? sheetLineHrefOf(model.prefix, { number, status: record.request.status }, firstLineId) : null')
    expect(read('./view/ConfirmOrderWindowView.tsx')).not.toContain('sheetLineHref(')
  })
})

describe('owr-s1-fx18 (1): each group head carries its count, as P', () => {
  it('Waiting on us · Waiting on the customer · Still open, each with its count chip', () => {
    const record = kindsRecord({ request: { status: 'SENT', number: 'SEED-RQ-0001' } })
    const rows = requestWaitsOf({ ...FACTS, customerOnHold: true }, MAY)
    const out = html(createElement(DraftOverview, { record, life: 'SENT' as const, number: 'SEED-RQ-0001', customer: { id: 'party-1', name: 'Brand Alpha S.r.l.' }, prefix: '/w/SCA', picture: null, linesHref: '/w/SCA/sales/orders/new?draft=x&tab=lines', confirm: { held: null, onOpen: () => undefined }, waits: { rows, hrefs: { hold: '/w/SCA/sales/customers/party-1?tab=terms', sheet: '/w/SCA/sales/orders?q=SEED-RQ-0001&cell=l-2', files: null } } }))
    expect(out).toContain('Waiting on us <span class="fw-sec-n">3</span>')
    expect(out).toContain('Waiting on Brand Alpha S.r.l. <span class="fw-sec-n">1</span>')
    expect(read('./view/DraftOverview.tsx')).toContain("{f('lm.draft.stillOpen')} <SectionCount count={open.length} />")
  })
})
