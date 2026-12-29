import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { ComponentType } from 'react'
import { renderView, textOf } from '../../../lib/record-thread/parts/testing'
import { REQUEST_STATE_WORDS } from '@nexus/factory-domain/sales/portal-requests/state'
import { customerSeesOf, MERGED_TABS, QUOTE_TABS, tabOf } from './model'
// TH-6 part B (B-TH-257 follow-up)
import { requestWithdrawnOf } from './model'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { designScreen as listScreen } from './list/fixtures'
import { designScreen, quote } from './record/fixtures'

/**
 * B-TH-257 — the quote on the record frame (O-SAL-QUO-REC; the rule of picture 38, the tabs of 08-tabs.tsv): the band in the area row,
 * ONE thread docked beside the five tabs, Activity's tools in the thread's "⋯" (R-ACT), Documents merged into "Approval & sending"
 * (R-1), one notice, the old addresses (R-8); "Made from INQ-… — Open" and "Customer sees: …" from the quote's own state (B-TH-078);
 * the Quotes list's New messages and the accepted rows' orders.
 */

const view = designScreen.view as ComponentType<{ model: unknown }>
const draw = (id: string, locale: 'it' | 'en' = 'en') => renderView(view, designScreen.cases.find((item) => item.id === id)!.model, locale)
const list = (id: string, locale: 'it' | 'en' = 'en') => renderView(listScreen.view as ComponentType<{ model: unknown }>, listScreen.cases.find((item) => item.id === id)!.model, locale)

describe('the quote on RecordFrame', () => {
  it('ONE thread on the page: the docked thread, no Activity tab and no record panels', () => {
    const html = draw('thread-docked')
    expect(html.match(/class="fw-rcf-dock"/g)?.length).toBe(1)
    expect(html.match(/class="fw-rt-column[ "]/g)?.length).toBe(1)
    expect(html).toContain('class="fw-rt-column is-docked"')
    expect(html).not.toContain('fw-rp-tabs')
    expect(html).not.toContain('fw-q-dock')
    expect(textOf(html)).not.toMatch(/\bActivity\b/)
  })

  it('R-ACT: the thread’s "⋯" is reachable on every tab (Activity’s tools moved there)', () => {
    for (const id of ['owner-lines', 'price-owner', 'terms-edit', 'versions', 'sending-draft', 'accepted', 'thread-docked']) expect(draw(id), id).toContain('aria-label="Thread tools"')
  })

  it('the tabs 7 → 5: Lines · Price & margin · Terms & delivery · Revisions · Approval & sending', () => {
    expect(QUOTE_TABS).toEqual(['lines', 'price', 'terms', 'versions', 'approval'])
    const text = textOf(draw('thread-docked'))
    for (const tab of ['Lines', 'Price & margin', 'Terms & delivery', 'Versions', 'Approval & sending']) expect(text).toContain(tab)
    const html = draw('thread-docked')
    expect(html).not.toContain('?tab=documents')
    expect(html).not.toContain('?tab=activity')
    const italian = textOf(draw('thread-docked', 'it'))
    for (const tab of ['Righe', 'Prezzo e margine', 'Condizioni e consegna', 'Versioni', 'Approvazione e invio']) expect(italian).toContain(tab)
  })

  it('Approval & sending keeps all of Documents’ work: the rules, the PDF (live and frozen), the accept link, the evidence, the deposit', () => {
    const draft = textOf(draw('sending-draft'))
    expect(draft).toContain('Rule check')
    expect(draft).toContain('Quote PDF — preview')
    const accepted = draw('accepted')
    const text = textOf(accepted)
    expect(accepted).toContain('class="fw-quo-merged"')
    for (const part of ['Rule check', 'Quote PDF — as sent', 'Accept link', 'Acceptance evidence', 'Deposit request']) expect(text, part).toContain(part)
    expect(text.indexOf('Rule check')).toBeLessThan(text.indexOf('Quote PDF — as sent'))
  })

  it('every old ?tab= keeps working (R-8): Documents → Approval & sending, Activity → Lines with the thread opened', () => {
    expect(MERGED_TABS).toEqual({ documents: 'approval', activity: 'lines' })
    expect(tabOf('documents')).toBe('approval')
    expect(tabOf('activity')).toBe('lines')
    for (const tab of QUOTE_TABS) expect(tabOf(tab)).toBe(tab)
    expect(tabOf('nope')).toBe('lines')
    expect(tabOf(null)).toBe('lines')
    for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) expect(tabOf(name)).toBe('lines') // TH-6 part B
  })

  it('one notice: the most serious shows in the body column, never above the thread', () => {
    const html = draw('th-257-order-waits')
    expect(html).toContain('class="fw-rcf-notices"')
    const dockAt = html.indexOf('class="fw-rcf-dock"')
    expect(html.slice(html.indexOf('class="fw-rcf-body"'), dockAt)).toContain('fw-rcf-notices-list')
    expect(html.slice(dockAt)).not.toContain('fw-rcf-notices')
  })

  it('the page mounts the office thread docked with this quote’s customer only; no dock hook, no ?tab=activity push', () => {
    const container = readFileSync(new URL('./record/QuoteRecord.tsx', import.meta.url), 'utf8')
    expect(container).toMatch(/<OfficeRecordThread\s+docked/)
    expect(container).toContain("record={{ type: 'Quote', id: value.id, companyId: value.companyId, siteId: null }}")
    expect(container).toContain('party={{ id: value.partyId, name: value.party.legalName }}')
    expect(container).toContain('partyRole="customer"')
    expect(container).not.toContain("tabHref('activity')")
    expect(container).not.toContain('DOCK_KEY')
    const viewSource = readFileSync(new URL('./record/view/QuoteRecordView.tsx', import.meta.url), 'utf8')
    expect(viewSource).toContain('<RecordFrame')
    expect(viewSource).not.toContain('RecordPanelsView')
    expect(viewSource).not.toContain("'activity'")
  })
})

// owr-b-22a (brief owr-b-22 B3): these facts left the band (ONE pill + at most 2 state flags) for the Lines summary (QuoteTrail).
const trailOf = (html: string): string => {
  const at = html.indexOf('class="fw-q-trail"')
  return at < 0 ? '' : html.slice(at, html.indexOf('</div>', at))
}
const bandChipsOf = (html: string): string => {
  const at = html.indexOf('class="fw-rcf-dchips"')
  return at < 0 ? '' : html.slice(at, html.indexOf('class="fw-rcf-dacts"', at))
}

describe('B-TH-078 in the Lines summary (owr-b-22a: out of the band): where the quote came from and where it went', () => {
  it('"Made from INQ-… — Open" opens the request; "Customer sees" says what the customer reads of a draft', () => {
    for (const locale of ['en', 'it'] as const) {
      const html = draw('th-257-made-from', locale)
      expect(trailOf(html)).toContain('/sales/incoming/0190f0e2-5151-7000-8000-000000000042')
      expect(bandChipsOf(html)).not.toContain('/sales/incoming/')
      expect(textOf(bandChipsOf(html))).not.toMatch(/Made from|Creato da|Customer sees|Il cliente legge/)
      expect(textOf(trailOf(html))).toContain(locale === 'en' ? 'Customer sees: Quote being prepared' : 'Il cliente legge: Offerta in preparazione')
      expect(textOf(html)).toContain(locale === 'en' ? 'Made from INQ-2026-0042 — Open' : 'Creato da INQ-2026-0042 — Apri')
      expect(textOf(html)).toContain(locale === 'en' ? 'Customer sees: Quote being prepared' : 'Il cliente legge: Offerta in preparazione')
    }
  })

  it('"Customer sees" comes from the quote’s own state with the portal’s own words: a draft is never "Quote sent"; no request → nothing', () => {
    expect(customerSeesOf(quote({ madeFrom: { inquiryId: 'i', number: 'INQ-1' }, order: null }))).toBe('QUOTE_BEING_PREPARED')
    expect(customerSeesOf(quote({ status: 'PENDING_APPROVAL', madeFrom: { inquiryId: 'i', number: 'INQ-1' } }))).toBe('QUOTE_BEING_PREPARED')
    expect(customerSeesOf(quote({ status: 'SENT', madeFrom: { inquiryId: 'i', number: 'INQ-1' } }))).toBe('QUOTE_SENT')
    expect(customerSeesOf(quote({ status: 'ACCEPTED', madeFrom: { inquiryId: 'i', number: 'INQ-1' }, order: { state: 'MADE', id: 'o', number: 'SO-1', status: 'PENDING_APPROVAL', reason: null, words: null } }))).toBe('ORDER_WAITING')
    expect(customerSeesOf(quote({ status: 'ACCEPTED', madeFrom: { inquiryId: 'i', number: 'INQ-1' }, order: { state: 'WAITS', id: null, number: null, status: null, reason: 'NOT_MADE', words: 'x' } }))).toBe('QUOTE_ACCEPTED')
    expect(customerSeesOf(quote({ madeFrom: null }))).toBeNull()
    expect(customerSeesOf(quote())).toBeNull()
    expect(textOf(draw('th-257-customer-sees-sent'))).toContain(`Customer sees: ${REQUEST_STATE_WORDS.QUOTE_SENT.en}`)
    // no request → no "Customer sees: …" line anywhere on the page (the thread composer's own "Customer sees it" chip, owr-s1-5, is another thing)
    expect(textOf(draw('owner-lines'))).not.toMatch(/Customer sees:/)
  })

  it('without the requests right the number stays, without a link', () => {
    const html = draw('th-257-no-request-right')
    expect(textOf(html)).toContain('Made from INQ-2026-0042')
    expect(html).not.toContain('/sales/incoming/0190f0e2-5151-7000-8000-000000000042')
  })

  it('accepted: "Order SO-… — Open"; no order yet: the notice says why, Make the order now (held without orders.manage)', () => {
    const made = draw('th-257-order')
    expect(trailOf(made)).toContain('/sales/orders/0190f0e2-4444-7000-8000-000000000088')
    expect(textOf(trailOf(made))).toContain('Order SO-2026-0088 — Open')
    expect(bandChipsOf(made)).not.toContain('/sales/orders/')
    const waits = textOf(draw('th-257-order-waits'))
    expect(waits).toContain('Order waits: the customer accepted the quote and its order is not made yet.')
    expect(waits).toContain('Make the order now')
    expect(draw('th-257-order-waits-held')).toContain('Making an order needs the right to manage orders.') // B-W2b-F51: the right in words, never its code
    const series = textOf(draw('th-257-order-waits-series'))
    expect(series).toContain('Order waits: the numbers for orders are closed at the company.')
    expect(series).not.toContain('Make the order now')
  })
})

describe('the Quotes list: New messages, "from INQ-…", an accepted row’s order', () => {
  // The grid's cells draw in a browser only (AG Grid): the column, its door and its read are held in the sources and the words.
  const listView = readFileSync(new URL('./list/view/QuotesListView.tsx', import.meta.url), 'utf8')
  const page = readFileSync(new URL('./list/use-quotes-list.ts', import.meta.url), 'utf8') // F-SA-277: the container's body moved to the hook

  it('New messages: one read per page of the quotes on screen, only with threads.read; the cell opens the thread at the first new one', () => {
    expect(page).toContain("const readsThreads = session.permissions.includes('threads.read')")
    expect(page).toContain("recordType: 'Quote'")
    expect(page).toContain('useUnread(readsThreads ? readUnreadWith(api) : null')
    expect(page).toContain('unread: readsThreads ? unread : null')
    expect(listView).toContain("...(model.unread ? ([{ colId: 'newMessages'")
    expect(listView).toContain('href={`${recordHref(data)}?thread=new`}')
  })

  it('"from INQ-…" (a door with the requests right) and an accepted row’s order ("Order SO-…", "Order waits"), in it and en', () => {
    expect(listView).toContain("t('list.madeFrom', { number: data.madeFrom.number })")
    // F-CQ-102: "Order waits" now lives in the ONE chips cell ("Where it is"): the chip says why, its title the words.
    expect(listView).toContain("t('list.orderWaits')")
    expect(listView).toContain('const cell = quoteWhereOf(data, m.today, m.customerName ?? data.partyName)')
    expect(listScreen.cases.some((item) => item.id === 'th-257-sources')).toBe(true)
    for (const locale of ['en', 'it'] as const) expect(textOf(list('th-257-sources', locale)).length).toBeGreaterThan(100)
  })

  // ---- TH-6 part B (B-TH-257 follow-up; grid-F01): the quote row's Picture, as the Orders sheet's. F-SA-212: the ONE picture part
  // (lib/record-picture) — its API: GET /sales/quotes rows' `picture` + POST /sales/quotes/pictures (one read per page, files.read only).
  it('Picture: the first column, the one picture part read once per page (never the original), the picture large on click', () => {
    expect(listView).toContain("{ colId: 'picture', headerName: t('list.col.picture')")
    expect(listView).toContain('<RecordPicture')
    expect(listView).toContain('source="quote"')
    expect(listView).toContain('read={latest.current.actions?.readPictures}')
    expect(listView).toContain('<PictureViewer')
    expect(page).toContain('const readPictures = useMemo(() => pictureReader(api), [api])')
    // fix-pr-6: #1649 opens the small preview through /api (browserAddress), so the local store's picture shows — now in the one part.
    const reads = readFileSync(new URL('../../../lib/record-picture/api.ts', import.meta.url), 'utf8')
    expect(reads).toContain('browserAddress(picture.small.url)')
    expect(existsSync(new URL('./list/view/QuotePicture.tsx', import.meta.url))).toBe(false)
  })

  it('the Picture words: the column in the quotes catalogue, the part\'s own in record-picture (one word set)', () => {
    for (const locale of ['en', 'it'] as const) {
      const words = CATALOGUE[locale].sales ?? {}
      expect(words['list.col.picture'], `${locale} list.col.picture`).toBeTruthy()
      expect(Object.keys(words).filter((key) => key.startsWith('list.picture.')), locale).toEqual([])
      const part = CATALOGUE[locale]['record-picture'] ?? {}
      for (const key of ['open', 'noneOf', 'alt', 'viewerOf', 'small', 'none', 'openStyle', 'close', 'more', 'moreStyles_other']) expect(part[key], `${locale} ${key}`).toBeTruthy()
    }
  })
  // ---- end TH-6 part B
})

// ---- TH-6 part B (B-TH-257 follow-up; B-TH-090's WITHDRAWN, #1564): "Customer sees" reads the request's own state ----------------
describe('TH-6 part B: a request the customer withdrew is never "Quote being prepared"', () => {
  it('the request’s own state decides, as the portal reads it; an older answer without it reads QUOTED as before', () => {
    // B-TH-095 (on main) gives WITHDRAWN its own word in the portal: the office reads the same.
    expect(customerSeesOf(quote({ madeFrom: { inquiryId: 'i', number: 'INQ-1', status: 'WITHDRAWN', declineReason: null, closedAt: '2026-10-28T10:15:00.000Z' }, order: null }))).toBe('WITHDRAWN')
    expect(customerSeesOf(quote({ status: 'SENT', madeFrom: { inquiryId: 'i', number: 'INQ-1', status: 'WITHDRAWN' } }))).toBe('WITHDRAWN')
    expect(customerSeesOf(quote({ status: 'SENT', madeFrom: { inquiryId: 'i', number: 'INQ-1', status: 'QUOTED' } }))).toBe('QUOTE_SENT')
    expect(customerSeesOf(quote({ status: 'SENT', madeFrom: { inquiryId: 'i', number: 'INQ-1' } }))).toBe('QUOTE_SENT')
    expect(customerSeesOf(quote({ madeFrom: { inquiryId: 'i', number: 'INQ-1', status: 'DECLINED', declineReason: 'NOT_AN_ORDER' } }))).toBe('CLOSED')
    expect(customerSeesOf(quote({ madeFrom: { inquiryId: 'i', number: 'INQ-1', status: 'DECLINED', declineReason: 'PRICE' } }))).toBe('DECLINED')
  })

  it('the office reads when: "The customer withdrew the request on …" beside the customer’s "Withdrawn"; nothing for any other state', () => {
    expect(requestWithdrawnOf(quote({ madeFrom: { inquiryId: 'i', number: 'INQ-1', status: 'WITHDRAWN', closedAt: '2026-10-28T10:15:00.000Z' } }))).toEqual({ at: '2026-10-28T10:15:00.000Z' })
    expect(requestWithdrawnOf(quote({ madeFrom: { inquiryId: 'i', number: 'INQ-1', status: 'WITHDRAWN' } }))).toEqual({ at: null })
    expect(requestWithdrawnOf(quote({ madeFrom: { inquiryId: 'i', number: 'INQ-1', status: 'QUOTED' } }))).toBeNull()
    expect(requestWithdrawnOf(quote({ madeFrom: null }))).toBeNull()
    const en = textOf(draw('th-6b-request-withdrawn'))
    expect(en).toContain(`Customer sees: ${REQUEST_STATE_WORDS.WITHDRAWN.en}`)
    expect(en).toContain('The customer withdrew the request on')
    // owr-b-22a (22a.5): the band's flag says "Withdrawn"; the date is in the Lines summary (QuoteTrail)
    expect(textOf(trailOf(draw('th-6b-request-withdrawn')))).toContain('The customer withdrew the request on')
    expect(textOf(bandChipsOf(draw('th-6b-request-withdrawn')))).toContain('Withdrawn')
    expect(textOf(bandChipsOf(draw('th-6b-request-withdrawn')))).not.toContain('withdrew')
    expect(en).not.toContain('Quote being prepared')
    const it = textOf(draw('th-6b-request-withdrawn', 'it'))
    expect(it).toContain(`Il cliente legge: ${REQUEST_STATE_WORDS.WITHDRAWN.it}`)
    expect(it).toContain('Il cliente ha ritirato la richiesta il')
    expect(textOf(draw('th-257-made-from'))).not.toContain('withdrew')
  })

  it('the order’s link to its accepted quote opens Approval & sending (where the quote’s Documents went), not an old tab', () => {
    // F-OC-203: the order's accepted quote is shown in its Changes › Customer's agreement (the old Documents card went).
    const orderDocs = readFileSync(new URL('../orders/record/changes/view/AgreementSection.tsx', import.meta.url), 'utf8')
    expect(orderDocs).toContain('/sales/quotes/${quote.id}?tab=approval')
    expect(orderDocs).not.toContain('?tab=documents')
  })
})
// ---- end TH-6 part B
