import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CUSTOMER_STATUS_WORDS } from '@nexus/factory-domain/sales/portal-orders/status'
import type { ApiClient } from '../../../lib/api/client'
import { ApiError, type ApiErrorKind } from '../../../lib/api/errors'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { readRequestRoute } from './request-record'
import { RequestOrderView, type RequestOrderViewModel } from './view/RequestOrderView'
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
    expect(read('./band.ts')).toContain("variant: 'primary' as const, size: 'lg' as const, phone: 'band' as const, icon: icon(ArrowLeftRight)")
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
  it('a narrow card keeps its head on one line while it fits (the title gives way first); what does not fit goes below and never leaves the card', () => {
    const narrow = read('./view/sections.css').split('@container fw-pord-sec (max-width: 560px) {')[1]!.split('\n}')[0]!
    expect(narrow).toContain('.fw-pord-sec-head { flex-wrap: wrap; }')
    expect(narrow).toMatch(/\.fw-pord-sec-h2 \{ flex: 1 1 min-content;/)
    expect(narrow).toMatch(/\.fw-pord-sec-acts \{ flex: 0 1 auto; flex-wrap: wrap;[^}]*max-width: 100%;/)
  })

  it('the skip link speaks the reader’s language (the portal’s own), the root one hidden while the portal shows', () => {
    const shell = read('../../shell/view/PortalShellView.tsx')
    expect(shell).toContain('<a href="#main-content" className="fw-skip">')
    expect(shell).toContain("{t('a11y.skip')}")
    expect(read('../../shell/portal-shell.css')).toMatch(/\[data-fw-door='portal'\] body > \.fw-skip \{\s*display: none;/)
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


// Next round 2026-12-18 (B12, Owner D5 = A): a Draft or Sent order for a person without the drafts right (portal.orderDrafts.edit) says
// honestly that it is not part of their access — who to ask, the way back to the orders — never "could not be read · Try again".
describe('next round B12 (D5 = A): a draft page without the drafts right is "not part of your access", no Try again', () => {
  const refused = (kind: ApiErrorKind, status: number) => new ApiError(kind, status, kind, 'in English')
  // The draft read answers on /portal/order-requests/:id, the e-mail request on /portal/inquiries/:id, the e-mail requests' list on
  // /portal/inquiries (look fault row 11).
  const apiOf = (answers: { draft?: unknown; email?: unknown; list?: unknown }) => {
    const asked: string[] = []
    const queries: unknown[] = []
    const answer = (value: unknown) => (value instanceof Error ? Promise.reject(value) : Promise.resolve(value))
    const api = {
      get: (path: string, options?: { query?: unknown }) => {
        asked.push(path)
        if (path === '/portal/inquiries') queries.push(options?.query)
        return answer(path.startsWith('/portal/order-requests/') ? answers.draft : path === '/portal/inquiries' ? answers.list : answers.email)
      },
    } as unknown as ApiClient
    return { api, asked, queries }
  }
  // Request ids are UUIDs (the route's address); `listOf` the e-mail requests' list as GET /portal/inquiries answers it.
  const EMAIL_ID = '01a28114-5ed4-718a-9c90-5d6b04915700'
  const ORDER_ID = '01a28114-5ed4-718a-9c90-5d6b04915757'
  const listOf = (ids: readonly string[], complete = true) => ({ rows: ids.map((id) => ({ id })), counts: { needsYou: 0, open: 0 }, complete })
  const DRAFTS = { mayDraft: true, reads: true }
  const READS = { mayDraft: false, reads: true }

  it('with the drafts right: 403 → noAccess (it threw, and the page said "could not be read · Try again"); 404 → the e-mail page; a failure still throws', async () => {
    expect(await readRequestRoute(apiOf({ draft: refused('forbidden', 403) }).api, 'r1', DRAFTS)).toEqual({ kind: 'noAccess' })
    expect(await readRequestRoute(apiOf({ draft: refused('not_found', 404) }).api, 'r1', DRAFTS)).toEqual({ kind: 'email' })
    await expect(readRequestRoute(apiOf({ draft: refused('unavailable', 503) }).api, 'r1', DRAFTS)).rejects.toBeInstanceOf(ApiError)
  })
  it('without it the draft read is never made (it always answers 403): an e-mail request opens; any other id is noAccess', async () => {
    // Look fault row 11: the e-mail requests are LISTED and the id looked for there — never asked one by one (a Draft or Sent order's id
    // answered 404 there: a console error on every open). The list read asks every state, as many as one list holds.
    const email = apiOf({ list: listOf([EMAIL_ID, '01a28114-5ed4-718a-9c90-5d6b04915701']) })
    expect(await readRequestRoute(email.api, EMAIL_ID, READS)).toEqual({ kind: 'email' })
    expect(email.asked).toEqual(['/portal/inquiries'])
    expect(email.queries).toEqual([{ state: 'ALL', limit: 200, f: undefined }])
    const order = apiOf({ list: listOf([EMAIL_ID]) })
    expect(await readRequestRoute(order.api, ORDER_ID, READS)).toEqual({ kind: 'noAccess' })
    expect(order.asked).toEqual(['/portal/inquiries'])
    // An address that names no request at all: the e-mail page says so in its own words; nothing is asked here.
    const bare = apiOf({})
    expect(await readRequestRoute(bare.api, 'x', READS)).toEqual({ kind: 'email' })
    expect(bare.asked).toEqual([])
    // Neither right: the e-mail page, which says "not in your access" in its own words; nothing is read.
    const none = apiOf({})
    expect(await readRequestRoute(none.api, ORDER_ID, { mayDraft: false, reads: false })).toEqual({ kind: 'email' })
    expect(none.asked).toEqual([])
  })
  it('look fault row 11: only a list cut short (more e-mail requests than one list holds) asks the one read; a failed list still throws', async () => {
    const found = apiOf({ list: listOf([EMAIL_ID], false), email: { request: {} } })
    expect(await readRequestRoute(found.api, '01a28114-5ed4-718a-9c90-5d6b04915799', READS)).toEqual({ kind: 'email' })
    expect(found.asked).toEqual(['/portal/inquiries', '/portal/inquiries/01a28114-5ed4-718a-9c90-5d6b04915799'])
    for (const kind of ['not_found', 'forbidden'] as const) expect(await readRequestRoute(apiOf({ list: listOf([], false), email: refused(kind, kind === 'forbidden' ? 403 : 404) }).api, ORDER_ID, READS)).toEqual({ kind: 'noAccess' })
    await expect(readRequestRoute(apiOf({ list: refused('unavailable', 503) }).api, ORDER_ID, READS)).rejects.toBeInstanceOf(ApiError)
  })
  it('the page: the honest words and who to ask, a way back to the orders, no Try again — in both languages', () => {
    const model = (admins?: string[]): RequestOrderViewModel => ({ state: 'noAccess', frame: null, tab: 'overview', href: `${PREFIX}/orders/requests/r1`, prefix: PREFIX, notice: null, look: null, ...(admins ? { admins } : {}) })
    const en = render(createElement(RequestOrderView, { model: model(['Anna Rossi']) }), 'en')
    expect(textOf(en)).toContain('This order is not part of your access')
    expect(textOf(en)).toContain('ask your admin: Anna Rossi.')
    expect(en).toContain(`href="${PREFIX}/orders"`)
    expect(textOf(en)).toContain('Back to your orders')
    expect(textOf(en)).not.toMatch(/Try again|could not be read/i)
    const it = textOf(render(createElement(RequestOrderView, { model: model() }), 'it'))
    expect(it).toContain('Questo ordine non fa parte del vostro accesso')
    expect(it).toContain('chiedete all’amministratore della vostra organizzazione')
    expect(it).toContain('Tornate ai vostri ordini')
    expect(it).not.toMatch(/Riprova/i)
  })
  it('the route asks readRequestRoute and draws noAccess with the band (Your order, Back to Orders)', () => {
    const page = read('./RequestOrderPage.tsx')
    expect(page).toContain('const route = await readRequestRoute(api, id, { mayDraft, reads, email })') // FR-10 (R2 #3): + the e-mail mark
    expect(page).toContain("if (kind === 'noAccess')")
    expect(page).toContain("state: 'noAccess'")
  })
})
