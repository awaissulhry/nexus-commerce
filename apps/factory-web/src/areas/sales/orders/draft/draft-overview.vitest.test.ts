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
 * the order page's Overview (the same parts, read only): Where it is now, "Before the work starts", what the customer wrote,
 * Linked records, Order facts; its Lines tab is the draft form (every write, L2/L3); a design case keeps today's one page.
 */

const html = (node: ReactElement): string => renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', 'orders']) }, node))
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const record = kindsRecord({ request: { status: 'SENT', number: 'SEED-RQ-0001', requestedDate: '2027-01-01', customerRef: 'PO-ESEMPIO-1' } })
const base = { record, life: 'SENT' as const, number: 'SEED-RQ-0001', customer: { id: 'party-1', name: 'Brand Alpha S.r.l.' }, prefix: '/w/SCA', picture: null, linesHref: '/w/SCA/sales/orders/new?draft=x&tab=lines' }

describe('owb-of-lm14: the Draft/Sent order\'s Overview', () => {
  it('Where it is now says the life ("Sent."), its steps, the next box with its facts, the lines "Not started"', () => {
    const out = html(createElement(DraftOverview, base))
    expect(out).toContain('Where it is now')
    expect(out).toContain('Sent.')
    expect(out).toContain('Read it and confirm the order.')
    expect(out).toContain('Not started')
  })
  it('"Before the work starts" stands right under it, before what the customer wrote; the page gives the card, for it reads', () => {
    const out = html(createElement(DraftOverview, { ...base, beforeWork: createElement('p', null, 'the four lines') }))
    expect(out.indexOf('Where it is now')).toBeLessThan(out.indexOf('the four lines'))
    expect(out.indexOf('the four lines')).toBeLessThan(out.indexOf('Linked records'))
    // One Confirm on the page: the band's.
    expect(out).not.toContain('Confirm the order…')
  })
  it('Linked records (the customer) and Order facts in words; no amount anywhere', () => {
    const out = html(createElement(DraftOverview, base))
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
    // Three tabs before the Confirm: the order, its lines, its files. An old address of a later tab opens the Overview.
    expect(view).toContain("export const BEFORE_CONFIRM_TABS: readonly RecordTab[] = ['overview', 'lines', 'files']")
    expect(view).toContain("{tab === 'lines' ? (\n        page\n      ) : tab !== 'overview' ? (\n        <>\n          <DraftFilesTab\n")
    // The band's Confirm opens its window on every tab (Lines draws its own in `page`).
    expect(view.split('<Windows model={model} actions={actions} record={record} confirmDoor={confirmDoor} />').length - 1).toBeGreaterThanOrEqual(3)
    expect(view).toContain("(shownTabs as readonly string[]).includes(asked) ? (asked as RecordTab) : 'overview'")
    expect(view).toContain('<Windows model={model} actions={actions} record={record} confirmDoor={confirmDoor} />')
    expect(view).toContain('{body}')
  })
  it('every new word is in English and Italian', () => {
    const keys = ['where', 'wanted', 'notGiven', 'promisedLater', 'linked', 'customer', 'facts', 'order', 'theirPo', 'overview', 'lines', 'tabs'].map((key) => `lm.draft.${key}`)
    for (const locale of LOCALES) for (const key of keys) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBeTruthy()
  })
})
