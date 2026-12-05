import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { CATALOGUE, messagesFor } from '../../../../lib/i18n/messages'
import { LOCALES } from '../../../../lib/i18n/locales'
import { draftLineWaitsOf, draftPriceToSetOf } from '../../../../lib/order-draft/waits'
import { describedLine, kindsRecord } from '../../../../portal/customer/neworder/design-data'
import { ORDER_FLOW_NS } from '../record/flow-words'
import { draftAsksCountOf, draftAsksYoursOf, requestWaitsOf, type RequestWaitFacts, type RequestWaitMay } from '../record/overview/request-waits'
import { DraftOverview } from './view/DraftOverview'

/**
 * owr-s1-f4d (F4 row 8; prototype rec.js:499-525 waitingOf for a draft / sent order): the Draft / Sent page's "Asks & changes" as P —
 * P's rows from ONE pure rule (record/overview/request-waits), the request's waits from ONE rule for both doors (lib/order-draft/waits),
 * and ONE number: the card's count = the hero's Open points = the Changes tab's count.
 */
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const html = (node: ReactElement): string => renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', 'orders', ORDER_FLOW_NS]) }, node))
const ALL: RequestWaitFacts = { status: 'SENT', confirm: true, customerOnHold: true, textOrder: true, priceToSet: true, waitingLines: 2 }
const MAY: RequestWaitMay = { write: true, doors: { hold: true, sheet: true, files: true } }

describe('owr-s1-f4d: P\'s rows of a Draft / Sent order (ONE rule)', () => {
  it('in P\'s order and groups, each with its door; "your turn" only where this reader may', () => {
    const rows = requestWaitsOf(ALL, MAY)
    expect(rows.map((row) => [row.p, row.kind, row.on, row.door, row.mine])).toEqual([
      [1, 'CONFIRM', 'US', 'confirm', true],
      [2, 'CUSTOMER_HOLD', 'US', 'hold', false],
      [3, 'NO_PRODUCT', 'US', 'sheet', true],
      [4, 'NO_PRICE', 'US', 'lines', true],
      [5, 'LINES_WAIT', 'BRAND', 'files', false],
    ])
    expect(rows[4]!.words).toEqual({ ns: 'orders', key: 'waits.row.linesWait', params: { count: 2 } })
    expect(draftAsksYoursOf(rows)).toBe(3)
    expect(draftAsksCountOf(rows, 2)).toBe(7)
  })
  it('the price row on a SENT order only; nothing on a request that is no longer a Draft or Sent order', () => {
    expect(requestWaitsOf({ ...ALL, status: 'DRAFT' }, MAY).map((row) => row.kind)).not.toContain('NO_PRICE')
    expect(requestWaitsOf({ ...ALL, status: 'ACCEPTED' }, MAY)).toEqual([])
  })
  it('a door the page does not have is not drawn, and is nobody\'s turn; a reader who may not write has no turn on the sheet or the price', () => {
    const none = requestWaitsOf(ALL, { write: true, doors: { hold: false, sheet: false, files: false } })
    expect(none.find((row) => row.kind === 'CUSTOMER_HOLD')!.door).toBeNull()
    expect(none.find((row) => row.kind === 'NO_PRODUCT')).toMatchObject({ door: null, mine: false })
    expect(none.find((row) => row.kind === 'LINES_WAIT')!.door).toBeNull()
    const reader = requestWaitsOf(ALL, { write: false, doors: MAY.doors })
    expect(reader.filter((row) => row.kind !== 'CONFIRM').map((row) => row.mine)).toEqual([false, false, false, false])
  })
})

describe('owr-s1-f4d: the request\'s waits, ONE rule for both doors (lib/order-draft/waits)', () => {
  it('a line with no LOGO of its own and no picture waits for its mockup; an open SIZING waits for its sizes', () => {
    const line = describedLine({ seq: 2, description: 'Made-up gloves', colourText: null, quantity: 10, pieces: 10 }, false)
    const record = kindsRecord({ seesPrices: false, custom: [line] })
    const waits = draftLineWaitsOf(record.request)
    expect(waits.get(line.id)).toEqual({ noMockup: true, sizesLater: false })
    const sized = draftLineWaitsOf({ ...record.request, stillOpen: { items: [{ id: 'i-1', kind: 'SIZING', lineId: line.id, confirmNeeds: false, what: null }] } as never })
    expect(sized.get(line.id)).toEqual({ noMockup: true, sizesLater: true })
  })
  it('the price to set: a line that names a product with no price (a price reader); a described line never', () => {
    const record = kindsRecord({ seesPrices: true })
    expect(draftPriceToSetOf({ ...record.request, lines: record.request.lines.map((line) => ({ ...line, priceNow: null })) })).toBe(true)
    expect(draftPriceToSetOf({ ...record.request, lines: record.request.lines.map((line) => ({ ...line, priceNow: '410.00' })), customLines: (record.request.customLines ?? []).map((line) => ({ ...line, priceNow: line.kind === 'DESCRIBED' ? null : '90.00' })) })).toBe(false)
    // no price grain: the price is not read (absent), so nothing is said
    expect(draftPriceToSetOf({ ...record.request, lines: record.request.lines.map(({ priceNow: _p, ...line }) => line as never), customLines: [] })).toBe(false)
  })
  it('the customer\'s request page reads the same rules (no second copy)', () => {
    const portal = read('../../../../portal/customer/orders/request-look.ts')
    expect(portal).toContain('const waits = draftLineWaitsOf(record.request)')
    expect(portal).toContain('export const requestPriceToSet = (record: DraftRecord): boolean => draftPriceToSetOf(record.request)')
  })
})

describe('owr-s1-f4d: the Draft / Sent page draws them, ONE number', () => {
  const record = kindsRecord({ request: { status: 'SENT', number: 'SEED-RQ-0001' } })
  const base = { record, life: 'SENT' as const, number: 'SEED-RQ-0001', customer: { id: 'party-1', name: 'Brand Alpha S.r.l.' }, prefix: '/w/SCA', picture: null, linesHref: '/w/SCA/sales/orders/new?draft=x&tab=lines' }
  const hrefs = { hold: '/w/SCA/sales/customers/party-1?tab=terms', sheet: '/w/SCA/sales/orders?q=SEED-RQ-0001&cell=l-2', files: '/w/SCA/sales/orders/new?draft=x&tab=files' }

  it('Waiting on us: confirm, the hold, the text order, the price; Waiting on the customer: the lines — each with its door', () => {
    const out = html(createElement(DraftOverview, { ...base, confirm: { held: null, onOpen: () => undefined }, waits: { rows: requestWaitsOf(ALL, MAY), hrefs } }))
    expect(out).toContain('The order waits for your confirmation')
    expect(out).toContain('The customer is on hold: look at the hold before you confirm')
    expect(out).toContain('href="/w/SCA/sales/customers/party-1?tab=terms"')
    expect(out).toContain('Open the hold')
    expect(out).toContain('A line has no product yet: read the text and pick it')
    expect(out).toContain('href="/w/SCA/sales/orders?q=SEED-RQ-0001&amp;cell=l-2"')
    expect(out).toContain('A line has no factory price yet')
    expect(out).toContain('Waiting on Brand Alpha S.r.l.')
    expect(out).toContain('2 lines still wait for a mockup or the sizes')
    expect(out).toContain('href="/w/SCA/sales/orders/new?draft=x&amp;tab=files"')
    expect(out.indexOf('The order waits for your confirmation')).toBeLessThan(out.indexOf('The customer is on hold'))
    expect(out.indexOf('A line has no factory price yet')).toBeLessThan(out.indexOf('Waiting on Brand Alpha S.r.l.'))
  })
  it('an older caller (no rows given) keeps today\'s one row', () => {
    const out = html(createElement(DraftOverview, { ...base, confirm: { held: null, onOpen: () => undefined } }))
    expect(out).toContain('The order waits for your confirmation')
    expect(out).not.toContain('Open the hold')
  })
  it('the page counts ONE number for the card, Open points and the Changes tab', () => {
    const page = read('./view/OfficeDraftView.tsx')
    expect(page).toContain('const asksCount = draftAsksCountOf(waitRows, stillOpenEntries(record.request.stillOpen, productRowsOf(record.request), t).length)')
    expect(page).toContain("...(id === 'changes' ? { count: asksCount > 0 ? asksCount : null } : {})")
    expect(page).toContain('waits={{ rows: waitRows, hrefs: { hold: holdHref, sheet: sheetHref, files: filesHref } }')
    expect(read('./view/DraftOverview.tsx')).toContain('const count = draftAsksCountOf(waitRows, open.length)')
  })
  it('the words are in both languages', () => {
    for (const locale of LOCALES) for (const key of ['waits.row.customerHold', 'waits.row.noProduct', 'waits.row.noPrice', 'waits.door.hold']) expect(CATALOGUE[locale].orders?.[key], `${locale} ${key}`).toBeTruthy()
  })
})
