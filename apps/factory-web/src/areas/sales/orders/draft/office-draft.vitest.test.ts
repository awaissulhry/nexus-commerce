import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { DesignScreen } from '../../../../lib/design/design-screen'
import { CATALOGUE, createTranslator, messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { productRowsOf } from '../../../../lib/order-draft/model'
import { DRAFT_NS, draftWordsFor } from '../../../../lib/order-draft/words'
import { flowWordsFor } from '../record/flow-words'
import { kindsRecord } from '../../../../portal/customer/neworder/design-data'
import { linesStartOf } from '../confirm-row/model'
import { hasMadeToMeasure, confirmBodyOf, confirmHeldOf, linesAskedOf } from './confirm-model'
import { designScreen } from './fixtures'

/**
 * THE SIMPLE ORDER START (od-tw t.2) — the office's draft order: the route's three doors, a reader who may not change it, the money
 * wall in the office (no price column and no price field without the grain), a custom-size row makes it a quote, and the Confirm
 * window's body (only what the rows left open is mapped).
 */

const td = (locale: 'it' | 'en') => draftWordsFor(createTranslator(locale, CATALOGUE[locale][DRAFT_NS] ?? {}), locale, 'office').t
const src = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const draw = (id: string, locale: 'it' | 'en' = 'en') => {
  const screen = designScreen as unknown as DesignScreen<unknown>
  const entry = screen.cases.find((item) => item.id === id)!
  return renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(screen.view, { model: entry.model })))
}

describe('the route: ?draft= the draft, nothing the start, an old ?party= the customer', () => {
  it('the office New order page is the draft order; an old address of a customer goes to their page', () => {
    expect(src('./OfficeNewOrderRoute.tsx')).toContain('return old ? null : <OfficeDraftPage />')
    expect(src('../../../../app/(office)/w/[company]/sales/orders/new/page.tsx')).toContain('<OfficeNewOrderRoute />')
    expect(src('./OfficeDraftPage.tsx')).toContain("const draftId = search?.get('draft') ?? null")
  })
})

describe('the start and the draft, drawn (it, en)', () => {
  it('the customer\'s own designs are told apart from everybody\'s in the product list: a product with a brand is theirs', () => {
    expect(src('./OfficeDraftPage.tsx')).toContain('ownLabel: !!style.brand')
  })

  it('the start: the customer first; every field waits for it ("Pick the customer first."); the message and the attachments stand on top', () => {
    for (const locale of ['it', 'en'] as const) {
      const html = draw('start', locale)
      expect(html.indexOf(td(locale)('start.customer')), locale).toBeLessThan(html.indexOf('id="od-subject"'))
      expect(html, locale).toContain(td(locale)('start.customerHeld'))
      expect(html, locale).toContain(td(locale)('window.message')) // the office's voice: "The customer's message"
      expect(html, locale).not.toContain(td(locale)('cf.title'))
    }
    expect(draw('start-customer')).not.toContain('/w/DEMO/sales/orders?new=1&amp;party=') // one way to a new order: this page itself
  })

  it('the first word makes the draft: the page stays on its lines, also before the address says so', () => {
    const screen = designScreen as unknown as DesignScreen<(locale: 'en') => { readonly start: unknown }>
    const model = (id: string) => screen.cases.find((item) => item.id === id)!.model('en')
    const picture = { read: async () => ({ small: null, large: null }), save: null, choices: [] }
    const at = (start: unknown) => {
      const html = renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell']) }, createElement(screen.view, { model: () => ({ ...model('draft-sales'), picture, start }) })))
      return /<a[^>]*aria-current="page"[^>]*>/.exec(html)?.[0] ?? ''
    }
    expect(at(model('start').start)).toContain('tab=lines')
    // Opened again from a list, with nothing in its address: the Overview.
    expect(at(null)).toContain('draft=')
    expect(at(null)).not.toContain('tab=lines')
    expect(src('./OfficeDraftPage.tsx')).toContain('&tab=lines`, { scroll: false })\n        return next')
    // What is typed while the draft is being made is never written over by its answer, and is saved as soon as it is there.
    expect(src('./OfficeDraftPage.tsx')).toContain("headerRef.current = headerOnDraft(headerRef.current, next.request, 'made')")
    expect(src('./OfficeDraftPage.tsx')).toContain('return saveHeaderNow.current()')
    // A line made the draft: a reference that was typed before it is saved too.
    expect(src('./OfficeDraftPage.tsx')).toContain('if (first.subject === undefined && first.note === undefined) void saveHeaderNow.current()')
  })

  it('a reader without orders.manage reads only: Confirm and Make style draft held with why', () => {
    const html = draw('read-only')
    expect(html).toContain(td('en')('save.readonly'))
    expect(html).toContain('aria-disabled="true"')
  })

  it('the money wall in the office: the grid\u2019s price columns and the window\u2019s price fields only with the grain', () => {
    for (const locale of ['it', 'en'] as const) expect(draw('draft-sales', locale), locale).not.toMatch(/€|EUR/)
    // The Confirm window (a DS Modal: drawn only once hydrated): its price field only with the grain (confirm-row/lines draws it).
    expect(src('./view/ConfirmOrderWindowView.tsx')).toContain('seesPrices: record.seesPrices,')
    // The columns (AG Grid draws no cell on the server): the price data is there only for a read that carries the prices; nothing is typed.
    // Session 2 PR 2 (pin moved on purpose): once a draft is read its own answer decides, alone; only the start (no draft yet, no amount to
    // draw) reads the session's same right (`money.price`), so the columns stand from the first moment as in design 1.
    expect(src('./view/OfficeDraftView.tsx')).toMatch(/const prices: LinePrices \| null = \(record \? record\.seesPrices : model\.priceRight === true\)\s*\? \{ currency: record\?\.request\.currency \?\? 'EUR', edit: false,/)
    expect(src('./OfficeDraftPage.tsx')).toContain("priceRight: may('money.price'),")
  })

  it('the band\u2019s ONE button stays "Confirm the order…"', () => {
    // od-fx8 W-26: the button opens the window; the window's final button says "Confirm as a quote". PR-5 E6 (next round 2026-12-18, R4
    // item 6; pin moved on purpose): the od-w2.6 phone bar ("Confirm order…") is gone — at 390 the page showed two Confirm buttons; the
    // band's is the ONE, at every width (⌘↵ still opens the window; the keys line keeps its words).
    const one = flowWordsFor('en', 'office')('act.confirm')
    for (const id of ['draft-owner', 'draft-order']) {
      const html = draw(id)
      expect(html.match(/<button [^>]*class="nds-btn primary[^"]*"[^>]*>/g), id).toEqual(['<button type="button" class="nds-btn primary sm" aria-keyshortcuts="Meta+Enter Control+Enter">'])
      expect(html.split(one).length - 1, id).toBe(1)
      expect(html, id).not.toContain(td('en')('cf.go'))
      expect(html, id).not.toContain('fw-od-actionbar')
    }
    expect(src('./view/OfficeDraftView.tsx')).not.toMatch(/actionBar|ConfirmButton/)
    expect(src('./view/OfficeDraftView.tsx')).toContain("keys: [{ keys: ['⌘', '↵'], words: t('cf.go') }],")
    // The window has one head and one main button, "Confirm the order"; a made-to-measure order as a quote is the button beside it.
    const window = src('./view/ConfirmOrderWindowView.tsx')
    expect(window).toContain("<span>{f(quote ? 'lm.confirm.quoteTitle' : 'lm.confirm.title')}</span>")
    expect(window).toContain("hasMadeToMeasure(lines.asks) && model.mayQuote !== false ? (")
    expect(window).toContain("{f('cf.asQuote')}")
  })
})

describe('the Confirm window maps only what the rows left open', () => {
  it('a row with its style, colour and size run is a line as it is; any other row waits until it is typed', () => {
    const record = kindsRecord()
    const rows = productRowsOf(record.request)
    const catalogue = rows.find((row) => row.catalogue)!
    const asks = linesAskedOf(rows, { mayMake: false, rows: [] })
    const facts = { mayMake: false, details: {}, kinds: [] }
    const entries = linesStartOf(asks, false)
    expect(entries.lines[catalogue.id]!.open).toBe(false)
    expect(confirmHeldOf(asks, entries, facts)).not.toBeNull()
    expect(hasMadeToMeasure(asks)).toBe(true)
    const typed = { ...entries, lines: Object.fromEntries(Object.entries(entries.lines).map(([id, entry]) => [id, entry.open ? { ...entry, styleId: 's1', colour: { by: 'ID' as const, id: 'c1' }, size: '48', pieces: '2', sizesText: '48:2' } : entry])) }
    expect(confirmHeldOf(asks, typed, facts)).toBeNull()
    const { body } = confirmBodyOf(asks, typed, facts, false)
    // A made-to-measure row confirms as an order; the quote is the button beside it.
    expect(body.as).toBe('ORDER')
    expect(body.map?.every((entry) => entry.into.length === 1 && entry.into[0]!.styleId === 's1')).toBe(true)
    expect(body.map?.some((entry) => entry.lineId === catalogue.id)).toBe(false)
    // No price key travels without the grain.
    const priced = { ...typed, lines: { ...typed.lines, [catalogue.id]: { ...typed.lines[catalogue.id]!, unitPrice: '18,50' } } }
    expect(JSON.stringify(confirmBodyOf(asks, priced, facts, false).body)).not.toContain('unitPrice')
    expect(confirmBodyOf(asks, priced, facts, true).body.lines).toEqual([{ lineId: catalogue.id, unitPrice: '18.50' }])
  })
})

describe('od-fx8 — the walk of the office draft (W-02, W-05, W-06, W-08, W-10, W-20, W-28)', () => {
  it('W-02 / W-20: the band reads "‹ Orders" (its words loaded), the start "New order"', () => {
    expect(src('./OfficeDraftPage.tsx')).toMatch(/namespaces=\{\[DRAFT_NS, [^\]]*'orders'/)
    for (const id of ['draft-owner', 'start']) expect(draw(id), id).not.toContain('record.back')
    const start = draw('start')
    expect(start).toContain('>Orders<')
    expect(start).toContain('New order')
  })

  it('W-06: Make style draft… needs only the styles right — the Production manager has it while the order is read-only', () => {
    expect(src('./view/OfficeDraftView.tsx')).toContain("...(model.mayStyles ? [{ id: 'style-draft'") // N15 (Session 3; pin moved): the reader's own mark follows it in the same list
    expect(draw('reader-styles')).toContain(td('en')('save.readonly')) // Confirm still held for the reader
  })

  it('W-08 / W-28: a reader’s start says it reads only, and reads no customer', () => {
    const reader = draw('start-reader')
    expect(reader).toContain(td('en')('save.readonly'))
    expect(reader).not.toContain(td('en')('start.customerHeld'))
    expect(src('./OfficeDraftPage.tsx')).toContain('if (draftId || !companyId || !manages) return')
  })
})

