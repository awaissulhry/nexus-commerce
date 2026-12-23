import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE, catalogueFor, createTranslator, messagesFor } from '../../../../lib/i18n/messages'
import { SENT_ROW, TEXT_ROW, readRow } from '../../orders/list/office-sheet/fixtures'
import { incomingMoreItems, othersOf, showsTodayList, sentFactsOf, waitingOf } from './model'
import { SentOrdersView } from './SentOrders'

/**
 * owb-of-lm1 (LOOK MATCH, prototype office.js officeIncoming) — Sales › Incoming as the prototype draws it: ONE card of the Sent orders,
 * each with Confirm the order…; empty "Nothing waits for you."; today's list of every request one press away (and every deep link).
 */
const html = (node: ReactElement): string => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['orders-sheet', 'record-picture']) }, node))
const view = (rows: Parameters<typeof SentOrdersView>[0]['read'], mayConfirm = true) => html(createElement(SentOrdersView, { read: rows, prefix: '/w/demo', allHref: '/w/demo/sales/incoming?all=1', pictures: null, mayConfirm }))

describe('owb-of-lm1 — Incoming is the prototype’s card of the Sent orders', () => {
  it('the card head, a row per Sent order with its line, and ONE door Confirm the order…', () => {
    const drawn = view({ status: 'ready', rows: [SENT_ROW, TEXT_ROW], others: {} })
    expect(drawn).toContain('Every order that a customer sent, in one list.')
    expect(drawn).toContain('RQ-0042 · ')
    expect(drawn).toContain('2 details still open')
    expect(drawn).toContain('sent as text · the product is not picked yet')
    expect(drawn.match(/Confirm the order…/g)?.length).toBe(2)
    expect(drawn).toContain('/w/demo/sales/orders/new?draft=req-sent')
    // owr-s2-39b step 2 (look round 7 M-2; the design draws no act in the card head; D12): "All requests" left the head for its ONE More.
    expect(drawn).toContain('aria-label="More for Incoming"')
    expect(drawn).not.toContain('>All requests<')
  })
  it('owr-s2-39b step 2 — the card head’s ONE More holds "All requests", a real link to today’s list (?all=1) with its hint', () => {
    const t = createTranslator('en', catalogueFor('en', 'orders-sheet', 'office'))
    expect(incomingMoreItems('/w/demo/sales/incoming?all=1', t)).toEqual([{ id: 'all', label: 'All requests', description: 'Every request: phone calls, mail, prospects, change requests and quotes', href: '/w/demo/sales/incoming?all=1' }])
    const source = readFileSync(new URL('./SentOrders.tsx', import.meta.url), 'utf8')
    expect(source).not.toContain('nds-btn sm ghost')
    for (const locale of LOCALES) for (const key of ['incoming.face.more', 'incoming.face.moreLabel']) expect(CATALOGUE[locale]['orders-sheet']?.[key], `${locale} ${key}`).toBeTruthy()
  })
  it('an order whose Confirm was taken back stands here with the same door: it opens the Confirm window on its page', () => {
    const back = (confirm: boolean) => view({ status: 'ready', rows: [readRow({ kind: 'ORDER', id: 'o-back', life: 'SENT', may: { confirm, deleteDraft: false, editLines: null } } as never)], others: {} })
    expect(back(true)).toContain('/w/demo/sales/orders/o-back?confirm=1')
    expect(back(true)).toContain('Confirm the order…')
    expect(back(false)).not.toContain('Confirm the order…')
  })
  it('the requests and the changes that wait have a line each, which opens exactly those; the card’s number is the number in the menu', () => {
    const others = othersOf({ REQUEST: 2, CHANGE_REQUEST: 1 })
    const drawn = view({ status: 'ready', rows: [SENT_ROW, TEXT_ROW], others })
    expect(waitingOf(2, others)).toBe(5)
    expect(drawn).toMatch(/>5</)
    expect(drawn).toContain('2 requests to answer')
    expect(drawn).toContain('1 change to answer')
    expect(drawn).toContain('/w/demo/sales/incoming?tile=TO_ANSWER&amp;kind=REQUEST')
    expect(drawn).toContain('/w/demo/sales/incoming?tile=TO_ANSWER&amp;kind=CHANGE_REQUEST')
    // None of a kind: no line. Only requests wait: the card does not say "Nothing waits for you."
    expect(othersOf({ REQUEST: 0, CHANGE_REQUEST: null })).toEqual({})
    expect(view({ status: 'ready', rows: [], others: { REQUEST: 1 } })).not.toContain('Nothing waits for you.')
    // Not read: no number, and it says so.
    const failed = view({ status: 'ready', rows: [SENT_ROW], others: null })
    expect(failed).toContain('The other requests could not be read now')
    expect(failed).not.toMatch(/>1</)
  })
  it('no door without orders.manage; all details given; empty says it calmly', () => {
    expect(view({ status: 'ready', rows: [SENT_ROW], others: {} }, false)).not.toContain('Confirm the order…')
    expect(view({ status: 'ready', rows: [readRow({ kind: 'REQUEST', id: 'r9', life: 'SENT', may: { confirm: true, deleteDraft: false, editLines: null } })], others: {} })).toContain('all details given')
    expect(view({ status: 'ready', rows: [], others: {} })).toContain('Nothing waits for you.')
    expect(sentFactsOf(TEXT_ROW)).toEqual({ text: true, open: 0 })
  })
  it('today’s list opens with ?all=1 or any of its own terms (deep links: ?open=, ?new=1, ?mail=); the page keeps both', () => {
    const at = (query: string) => showsTodayList(new URLSearchParams(query))
    expect(at('')).toBe(false)
    expect(at('all=1')).toBe(true)
    expect(at('open=abc')).toBe(true)
    expect(at('new=1')).toBe(true)
    const page = readFileSync(new URL('../InquiriesPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain("session.permissions.includes('orders.view') && !showsTodayList(search)")
  })
  // owr-s2-39b step 1 (look round 7 M-2: the cards' sub line said the legal name; design "Volta Riders · 1 piece · …"): the customer's SHORT
  // name through the ONE rule (lib/order-cells/customer-name.ts), and the title through the ONE "<number> · <subject>" rule.
  it('the card says the customer’s short name, never the legal one; no subject: the number alone (PR-22)', () => {
    const named = view({ status: 'ready', rows: [readRow({ ...SENT_ROW, party: { id: 'p-1', code: 'C-ALPHA', name: 'Alpha Racing S.r.l.', tradeName: 'Alpha Racing' } })], others: {} })
    expect(named).toContain('Alpha Racing · ')
    expect(named).not.toContain('S.r.l.')
    const plain = view({ status: 'ready', rows: [readRow({ ...SENT_ROW, party: { id: 'p-1', code: 'C-ALPHA', name: 'Alpha Racing S.r.l.', tradeName: null } })], others: {} })
    expect(plain).toContain('Alpha Racing S.r.l. · ')
    const blank = view({ status: 'ready', rows: [readRow({ ...SENT_ROW, number: 'RQ-0042', subject: '  ' })], others: {} })
    expect(blank).toContain('RQ-0042')
    expect(blank).not.toContain('RQ-0042 · New order')
    expect(blank).not.toContain('No subject yet')
  })
  it('every new word in English and Italian', () => {
    const en = Object.keys(CATALOGUE.en['orders-sheet'] ?? {}).filter((key) => key.startsWith('incoming.face.'))
    expect(en.length).toBeGreaterThan(5)
    for (const locale of LOCALES) for (const key of en) expect(CATALOGUE[locale]['orders-sheet']?.[key], `${locale} ${key}`).toBeTruthy()
  })
})
