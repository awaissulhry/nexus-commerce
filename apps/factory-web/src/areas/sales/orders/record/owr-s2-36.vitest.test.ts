import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CATALOGUE, type Reader } from '../../../../lib/i18n/messages'
import { ReaderProvider } from '../../../../lib/i18n/provider'
import { render } from '../../../../lib/record-thread/parts/testing'
import { ClaimWindowBody, type ClaimWindowModel } from '../../../../lib/order-claim/view/ClaimWindow'
import { orderTitleWith } from '../../../../lib/order-cells/order-title'
import { orderTitleOf } from '../../../../portal/customer/orders/model'
import { orderWords } from '../../../../portal/customer/orders/design-data'

/**
 * owr-s2-36 step 2 (look round 6 "No-subject"; prototype rec.js:80 `officeNo(o) · (o.subject || 'New order')`, portal `portalNo(o)`) —
 * the ONE way an order is named in a band and in every window's subtitle, both doors: "<number> · <subject>", else "· New order". The
 * claim window (both doors), Ask for a change, All changes, I paid and the portal band wrote the number alone; the office band drew
 * "· New order" lighter than the number.
 */

const src = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const yourOrder = (seq: number) => ({ seq, words: { en: `Your order ${seq}`, it: `Il vostro ordine ${seq}` } })

describe('the rule', () => {
  it('"<number> · <subject>"; no subject (null, absent, only spaces) → "<number> · New order"; the subject is trimmed', () => {
    expect(orderTitleWith('SEED-SO-0101', 'Spring kit 2026', 'New order')).toBe('SEED-SO-0101 · Spring kit 2026')
    expect(orderTitleWith('SEED-SO-0002', null, 'New order')).toBe('SEED-SO-0002 · New order')
    expect(orderTitleWith('SEED-SO-0002', undefined, 'New order')).toBe('SEED-SO-0002 · New order')
    expect(orderTitleWith('SEED-SO-0002', '   ', 'Nuovo ordine')).toBe('SEED-SO-0002 · Nuovo ordine')
    expect(orderTitleWith('Your order 14', '  Race suits 2027 ', 'New order')).toBe('Your order 14 · Race suits 2027')
  })

  it('the portal: the customer\'s own number, never an office series; "New order" in en AND it (portal-orders record.noSubject)', () => {
    expect(CATALOGUE.en['portal-orders']?.['record.noSubject']).toBe('New order')
    expect(CATALOGUE.it['portal-orders']?.['record.noSubject']).toBe('Nuovo ordine')
    const en = orderWords('en')
    const it = orderWords('it')
    expect(orderTitleOf({ yourNumber: yourOrder(7), customerRef: 'PO-1', subject: null }, 'en', en.t)).toBe('Your order 7 · New order')
    expect(orderTitleOf({ yourNumber: yourOrder(7), customerRef: 'PO-1', subject: null }, 'it', it.t)).toBe('Il vostro ordine 7 · Nuovo ordine')
    expect(orderTitleOf({ yourNumber: yourOrder(13), customerRef: null, subject: 'Team suit — rider 19' }, 'en', en.t)).toBe('Your order 13 · Team suit — rider 19')
  })
})

describe('every door uses it (pins moved from "the number alone")', () => {
  it('the office band: ONE bold run — no lighter "· New order" span', () => {
    const view = src('./view/OrderRecordView.tsx')
    expect(view).toContain("orderTitleWith(order.number, subject, f('owr.band.newOrder'))")
    expect(view).not.toContain("<span className=\"fw-so-title-sub\"> · {subject ?? f('owr.band.newOrder')}</span>")
  })

  it('the office claim window (W-14f): the door composes "<number> · <subject>", else "· New order"', () => {
    expect(src('./claim/OfficeClaimDoor.tsx')).toContain("title: orderTitleWith(order.number, subject, f('owr.band.newOrder')),")
    expect(src('./use-shipments-acts.ts')).not.toContain('const title = input.subject ?')
  })

  it('the portal: the band, the claim window, Ask for a change, the review, All changes, I paid and the file windows', () => {
    expect(src('../../../../portal/customer/orders/band.ts')).toContain('const title = orderTitleOf(order, locale, t)')
    const page = src('../../../../portal/customer/orders/OrderPage.tsx')
    expect(page).toContain('title: orderTitleOf(record.order, locale, t), // owr-s2-36 step 2')
    expect(page).toContain('subtitle: orderTitleOf(record.order, locale, t) /* owr-s2-36 step 2 */')
    expect(src('../../../../portal/customer/orders/lines/PortalLines.tsx')).toContain("subtitle: `${orderTitleOf(record.order, locale, words.t)} · ${page('review.changes', { count: reviewRows.length })}`") // the grid's own Review and ask
    expect(page).not.toContain("record.order.subject ?? ''].filter(Boolean).join(' · ')")
    expect(src('../../../../portal/customer/orders/view/OrderRecordView.tsx')).toContain('title: orderTitleOf(record.order, locale, t) /* owr-s2-36 step 2 */')
    expect(src('../../../../portal/customer/orders/view/MoneyTab.tsx')).toContain('order={orderTitleOf(record.order, words.locale, words.t) /* owr-s2-36 step 2 */}')
    expect(src('../../../../portal/customer/orders/view/DocumentsTab.tsx')).toContain('const order = model.record ? orderTitleOf(model.record.order, locale, t) : \'\'')
  })
})

// ---- step 3: the W-14f leftovers (P/ship.js:167-168 the section, :188-193 the window) ---------------------------------------------------
const claimModel = (over: Partial<ClaimWindowModel> = {}): ClaimWindowModel => ({
  open: true,
  title: 'SEED-SO-0002 · New order',
  kind: 'RETURN',
  pieces: { state: 'ready', rows: [] },
  pieceKey: '',
  reasons: [],
  reasonCode: '',
  channel: null,
  text: '',
  held: null,
  busy: false,
  failed: null,
  ...over,
})
const drawClaim = (reader: Reader, over: Partial<ClaimWindowModel> = {}) =>
  render(createElement(ReaderProvider, { reader, children: createElement(ClaimWindowBody, { model: claimModel(over), actions: { onClose: () => undefined } }) }), 'en')

describe('owr-s2-36 step 3 — W-14f: the head words, no ⋯, the round arrow, the field focused', () => {
  it('the office head says "Complaints & returns" (the design\'s "&", as the portal); Italian keeps "Reclami e resi"', () => {
    expect(CATALOGUE.en.orders?.['links.title']).toBe('Complaints & returns')
    expect(CATALOGUE.it.orders?.['links.title']).toBe('Reclami e resi')
  })

  it('the head is the button + ⓘ only: no ⋯ (its words and the order-level claim link door are gone); the round arrow', () => {
    const section = src('./shipments/view/AfterSalesSection.tsx')
    expect(section).not.toContain('LineMenuButton')
    expect(section).not.toContain('more=')
    expect(section).not.toContain('Undo2')
    expect(section).toContain('icon={<RotateCcw />}')
    for (const locale of ['en', 'it'] as const) {
      for (const key of ['after.more', 'after.openReturns', 'after.openComplaints', 'after.act.claim', 'after.held.claim']) expect(CATALOGUE[locale]['order-shipments']?.[key], `${locale} ${key}`).toBeUndefined()
      expect(CATALOGUE[locale]['order-shipments']?.['after.act.case'], locale).toBeTruthy()
      expect(CATALOGUE[locale]['order-shipments']?.['ships.act.claim'], locale).toBeTruthy() // the row's own "Send a claim link…" stays
    }
  })

  it('the window, both doors: "A return" with the round arrow (lucide rotate-ccw, never undo2); the text field takes the first focus', () => {
    for (const reader of ['office', 'outside'] as const) {
      const html = drawClaim(reader)
      // ds-controls PR-D (#3319): the DS RadioCard draws the icon tile FIRST (`leading`) and its radio LAST (`markAt="end"`), so the
      // RETURN card is the label that ends at its radio: from that label's start to the radio.
      const radio = html.indexOf('value="RETURN"')
      const card = html.slice(html.lastIndexOf('<label', radio), radio)
      expect(card, reader).toContain('lucide-rotate-ccw')
      expect(html, reader).not.toContain('lucide-undo2')
      expect(html, reader).toMatch(/<input[^>]*data-autofocus="true"[^>]*>/)
      expect((html.match(/data-autofocus/g) ?? []).length, reader).toBe(1)
    }
  })
})
