import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE, messagesFor } from '../../../../lib/i18n/messages'
import { kindsRecord } from '../../../../portal/customer/neworder/design-data'
import { ORDER_FLOW_NS } from '../record/flow-words'
import { DraftOverview, rowPiecesOf } from './view/DraftOverview'

/**
 * owb-of-lm14 (LOOK MATCH B11; prototype rec.js orderBody for a Sent order, SEED-SO-0108) — a Draft/Sent order on its office page opens on
 * the order page's Overview (the same parts, read only): Where it is now, Asks & changes with ONE door (Confirm the order…), Next dates,
 * Linked records, Order facts; its Lines tab is the draft form (every write, L2/L3); a design case keeps today's one page.
 */

const html = (node: ReactElement): string => renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', 'orders']) }, node))
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const record = kindsRecord({ request: { status: 'SENT', number: 'SEED-RQ-0001', requestedDate: '2027-01-01', customerRef: 'PO-ESEMPIO-1' } })
const base = { record, life: 'SENT' as const, number: 'SEED-RQ-0001', customer: { id: 'party-1', name: 'Brand Alpha S.r.l.' }, prefix: '/w/SCA', picture: null, linesHref: '/w/SCA/sales/orders/new?draft=x&tab=lines' }

describe('owb-of-lm14: the Draft/Sent order\'s Overview', () => {
  it('Where it is now says the life ("Sent."), its steps, the next box with its facts, the lines "Not started"', () => {
    const out = html(createElement(DraftOverview, { ...base, confirm: { held: null, onOpen: () => undefined } }))
    expect(out).toContain('Where it is now')
    expect(out).toContain('Sent.')
    expect(out).toContain('Read it and confirm the order.')
    expect(out).toContain('Open points')
    expect(out).toContain('Not started')
  })
  it('Asks & changes: the order waits for your confirmation — your turn, ONE door: Confirm the order…', () => {
    const out = html(createElement(DraftOverview, { ...base, confirm: { held: null, onOpen: () => undefined } }))
    expect(out).toContain('The order waits for your confirmation')
    expect(out).toContain('your turn')
    expect(out).toContain('Confirm the order…')
  })
  it('a reader who may not confirm reads no such row and no door', () => {
    const out = html(createElement(DraftOverview, { ...base, confirm: null }))
    expect(out).not.toContain('The order waits for your confirmation')
    expect(out).not.toContain('Confirm the order…')
  })
  it('Next dates, Linked records (the customer) and Order facts in words; no amount anywhere', () => {
    const out = html(createElement(DraftOverview, { ...base, confirm: null }))
    expect(out).toContain('Wanted for')
    expect(out).toContain('Set when the order is confirmed')
    expect(out).toContain('Brand Alpha S.r.l.')
    expect(out).toContain('PO-ESEMPIO-1')
    expect(out).not.toMatch(/€|EUR/)
  })
  it('a row\'s pieces: its total (sizes or a total), the people for a roster, else 0', () => {
    expect(rowPiecesOf({ pieces: { mode: 'TOTAL', total: 8 } })).toBe(8)
    expect(rowPiecesOf({ pieces: { mode: 'SIZES', total: 5, sizes: [] } })).toBe(5)
    expect(rowPiecesOf({ pieces: { mode: 'PEOPLE', people: 3, inSheet: true } })).toBe(3)
    expect(rowPiecesOf({ pieces: { mode: 'NONE' } })).toBe(0)
  })
})

describe('owb-of-lm14: the page — tabs on the real page only; every write on Lines; the Confirm window on both', () => {
  it('the design\'s tabs only with the picture\'s ports (the real page); a design case keeps today\'s page', () => {
    const view = read('./view/OfficeDraftView.tsx')
    expect(view).toContain('const body = model.picture ? (')
    // owr-s2-4 (C-O7, pin moved): the design's seven tabs (by recordTabs) — Lines is the draft form, Overview the order's parts, the later
    // tabs the design's words for an order before the yes (DraftTab); a design case keeps Overview · Lines.
    // owr-s2-27b (pin moved): Lines is `linesBody` — a SENT order's the order page's face (SentLines), a Draft's the draft form.
    expect(view).toContain("{tab === 'lines' ? (\n        linesBody\n      ) : tab !== 'overview' ? (\n        <DraftTab\n          tab={tab}")
    expect(view).toContain("record && record.request.status === 'SENT' ? (\n      <SentLines")
    expect(view).toContain("const shownTabs: readonly RecordTab[] = model.tabs ?? ['overview', 'lines']")
    expect(view).toContain('<Windows model={model} actions={actions} record={record} />')
    expect(view).toContain('{body}')
  })
  it('every new word is in English and Italian', () => {
    const keys = ['where', 'asks', 'onUs', 'waitsConfirm', 'yourTurn', 'stillOpen', 'openLines', 'dates', 'wanted', 'notGiven', 'promisedLater', 'linked', 'customer', 'facts', 'order', 'theirPo', 'overview', 'lines', 'tabs'].map((key) => `lm.draft.${key}`)
    for (const locale of LOCALES) for (const key of keys) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBeTruthy()
  })
})
