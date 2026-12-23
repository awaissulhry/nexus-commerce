import { readFileSync } from 'node:fs'
import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { composeDocument } from '@nexus/factory-domain/documents/compose'
import { arrangePaper } from '@nexus/factory-domain/documents/look/arrange'
import { BEFORE_DESIGN, READY_LOOKS, readyDesign } from '@nexus/factory-domain/documents/look/design'
import { PAPERS } from '@nexus/factory-domain/documents/look/papers'
import type { DocumentInput } from '@nexus/factory-domain/documents/model'
import { createApiClient } from '../../../../lib/api/client'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE, messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { applyAgain, applyReady, draftLook, invoicePdfHref, listPapers, samplePdfHref, stopLooks, takeBack } from './api'
import { designScreen as designerScreen } from './designer/fixtures'
import { designScreen as invoiceScreen } from './invoice/fixtures'
import { basics, designScreen, DOCUMENT, look, LOGO, LOGO_FILE, lookId, RACING, TODAY } from './fixtures'
import { bankBodyOf, bankDraftOf, cardsOf, ibanWords, lookNameKey, papersWords, whoRows } from './model'
import { legalForScreen, paperOnScreen, pictureSrcOf } from './paper/on-screen'
import { PaperView } from './paper/view/PaperView'
import { drawnSize, svgProportions } from './pictures'

/**
 * How papers look: the cards and who gets which look, the paper on the screen (the very composition the PDF is made of), the bank
 * account as typed, an SVG's size, the calls, and every design case of the page and the designer in both languages with no key left.
 */
const page = { inUse: [look(4), look(2, { scope: 'CUSTOMER', party: RACING, papers: ['INVOICE'], design: { ...readyDesign('CLEAR'), letters: 'BOOK' } })], drafts: [], asBefore: [] }
const START = { CLEAR: readyDesign('CLEAR'), BAND: readyDesign('BAND'), LETTER: readyDesign('LETTER') }
const { design: _design, ...draft } = look(5, { usedAt: null, papers: [], dresses: [] })
const t = (key: string, params?: Record<string, string | number>): string => (params ? `${key}:${Object.values(params).join(',')}` : key)

describe('the three cards', () => {
  it('the one everybody has shows as it is in use, its colour too; the others as they start', () => {
    const green = { ...readyDesign('BAND'), colour: '#0b6e69' }
    const cards = cardsOf({ inUse: [look(4, { design: green }), page.inUse[1]!], ready: START })
    expect(cards.map((card) => [card.ready, card.inUse?.revision ?? null])).toEqual([['CLEAR', null], ['BAND', 4], ['LETTER', null]])
    expect(cards[1]!.design.colour).toBe('#0b6e69')
  })
  it('a look of one’s own in use for everybody has a card before the three; a customer’s own has none', () => {
    const mine = { ...readyDesign('BAND'), letters: 'BOOK' as const }
    const cards = cardsOf({ inUse: [look(6, { design: mine }), page.inUse[1]!], ready: START })
    expect(cards.map((card) => [card.ready, card.inUse?.revision ?? null])).toEqual([[null, 6], ['CLEAR', null], ['BAND', null], ['LETTER', null]])
    // On some papers alone it is drawn on one of them; the ready one the others wear is in use too.
    const some = cardsOf({ inUse: [look(6, { design: mine, papers: ['QUOTE', 'DDT'] }), look(4, { papers: ['INVOICE'] })], ready: START })
    expect(some.map((card) => [card.ready, card.inUse?.revision ?? null, card.paper])).toEqual([[null, 6, 'QUOTE'], ['CLEAR', 4, 'INVOICE'], ['BAND', null, 'INVOICE'], ['LETTER', null, 'INVOICE']])
  })
})

describe('a ready look that is not in use', () => {
  it('is shown as one press would use it: with the words these papers say today, not bare', () => {
    const said = { ...readyDesign('LETTER'), colour: '#0b6e69' }
    const cards = cardsOf({ inUse: [look(4)], ready: { ...START, LETTER: said } })
    expect(cards.find((card) => card.ready === 'LETTER')).toMatchObject({ inUse: null, design: said })
  })
})

describe('who gets which look', () => {
  it('everybody first, a row for each look that dresses papers, then each customer by name', () => {
    expect(whoRows(page).map((row) => [row.party?.name ?? null, row.look?.revision ?? null, row.papers.length])).toEqual([[null, 4, PAPERS.length], ['Seed Racing', 2, 1]])
    const some = whoRows({ inUse: [look(4, { papers: ['INVOICE'] })], drafts: [draft, { ...draft, id: lookId(6), revision: 6 }], asBefore: ['QUOTE'] })
    expect(some.map((row) => [row.look?.revision ?? 'before', row.drafts.map((begun) => begun.revision)])).toEqual([[4, [6, 5]], ['before', []]])
  })
  it('a customer whose look is only begun has a row of their own: they still get everybody’s', () => {
    const rows = whoRows({ ...page, inUse: [look(4)], drafts: [{ ...draft, scope: 'CUSTOMER', party: RACING }] })
    expect(rows.at(-1)).toMatchObject({ party: RACING, look: null, papers: [], drafts: [{ revision: 5 }] })
  })
  it('names a look and the papers in words', () => {
    expect([null, { ready: 'BAND' as const }, { ready: null }].map(lookNameKey)).toEqual(['look.before', 'look.BAND', 'look.own'])
    expect(papersWords(PAPERS, t)).toBe('papers.all:9')
    expect(papersWords(['CREDIT_NOTE', 'INVOICE'], (key) => (key === 'paper.INVOICE' ? 'Invoice' : 'Credit note'))).toBe('Invoice, credit note')
  })
})

describe('the paper on the screen', () => {
  const ask = { basics: basics(), design: readyDesign('CLEAR'), paper: 'INVOICE' as const, language: 'en' as const, today: TODAY }
  it('is the real one when it can be drawn, else a made-up one, said to be made up', () => {
    const real = paperOnScreen({ ...ask, document: DOCUMENT })
    expect(real.madeUp).toBe(false)
    expect(JSON.stringify(real.arranged)).toContain('Example Racing')
    expect(real.arranged.banner).toBeNull()
    expect(paperOnScreen({ ...ask, document: null }).madeUp).toBe(true)
    // A draft without lines cannot be a paper yet; an invoice is no delivery note.
    expect(paperOnScreen({ ...ask, document: { ...DOCUMENT, lines: [] } }).madeUp).toBe(true)
    expect(paperOnScreen({ ...ask, paper: 'DDT', document: DOCUMENT }).madeUp).toBe(true)
  })
  it('draws every paper of every look, also for a company that is not complete, in dashes', () => {
    const bare = basics({ missing: ['company/address', 'company/vatNumber'], logoFileId: null, legal: { legalName: 'Seed Factory A', currency: 'EUR', address: null } })
    expect(legalForScreen(bare)).toMatchObject({ vatNumber: '—', address: { line1: '—', city: '—', country: 'IT' } })
    for (const design of [BEFORE_DESIGN, ...READY_LOOKS.map(readyDesign)]) for (const paper of PAPERS) for (const language of ['it', 'en'] as const) expect(paperOnScreen({ ...ask, basics: bare, design, paper, language, document: null }).arranged.paper).toBe(paper)
  })
  it('draws the plain paper of the PDF while no look is in use', () => {
    const plain = paperOnScreen({ ...ask, design: null, document: DOCUMENT }).arranged
    const input = { ...DOCUMENT, company: legalForScreen(basics()), language: 'en', sample: false } as unknown as DocumentInput
    expect(plain.sheet).toEqual(arrangePaper(composeDocument(input)).sheet)
    expect(JSON.stringify(plain)).toContain('BUYER')
    expect(JSON.stringify(paperOnScreen({ ...ask, design: BEFORE_DESIGN, document: DOCUMENT }).arranged)).not.toContain('BUYER')
  })
  it('reads a picture from the company’s own files, one just picked from this browser', () => {
    const src = pictureSrcOf(basics(), { [LOGO_FILE]: LOGO })
    expect(src('LOGO')).toBe(LOGO)
    expect(src('LOGO_DARK')).toBeNull()
    expect(src({ fileId: lookId(7) })).toBe(`/api/documents/looks/pictures/${basics().companyId}/${lookId(7)}`)
  })
  it('a picture on the paper is never pulled by the browser itself: the designer pulls it', () => {
    const { arranged } = paperOnScreen({ basics: basics(), design: readyDesign('CLEAR'), paper: 'INVOICE', language: 'en', today: TODAY, document: DOCUMENT })
    const html = renderToString(createElement(PaperView, { paper: arranged, pictureSrc: () => LOGO, label: 'x' }))
    const pictures = html.match(/<img[^>]*>/g) ?? []
    expect(pictures.length).toBeGreaterThan(0)
    for (const picture of pictures) expect(picture).toContain('draggable="false"')
  })
})

describe('what is typed once', () => {
  it('an account is read in fours and sent without gaps; an empty one takes the account off', () => {
    expect(ibanWords('IT00X0000000000000000000000')).toBe('IT00 X000 0000 0000 0000 0000 000')
    const details = { companyId: 'c', version: 1, updatedAt: '2026-12-01T09:00:00.000Z', bank: null }
    const typed = { ...bankDraftOf(details, 'Seed Factory A'), iban: 'IT00 X000', bankName: ' Banca Finta ' }
    expect(bankBodyOf(typed)).toEqual({ accountHolder: 'Seed Factory A', iban: 'IT00X000', bic: null, bankName: 'Banca Finta' })
    expect(bankBodyOf({ ...typed, iban: ' ' })).toEqual({ accountHolder: null, iban: null, bic: null, bankName: null })
  })
  it('an SVG is drawn in its own proportions, sharp on paper', () => {
    expect(svgProportions('<svg viewBox="0 0 210 60" width="10">')).toEqual({ width: 210, height: 60 })
    expect(svgProportions("<svg width='40mm' height='20mm'>")).toEqual({ width: 40, height: 20 })
    expect(svgProportions('<svg>')).toEqual({ width: 1, height: 1 })
    expect(drawnSize({ width: 210, height: 60 })).toEqual({ width: 1600, height: 457 })
  })
})

describe('the calls', () => {
  const answer = { ...look(4), design: undefined }
  function mock(answers: unknown[]) {
    const calls: { line: string; key: string | null; body: unknown }[] = []
    const fetch = (async (url: string, init: RequestInit) => {
      calls.push({ line: `${init.method} ${url}`, key: new Headers(init.headers).get('idempotency-key'), body: init.body ? JSON.parse(String(init.body)) : undefined })
      return new Response(JSON.stringify(answers.shift()), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as unknown as typeof globalThis.fetch
    return { api: createApiClient({ baseUrl: '/api', fetch, company: 'DEMO', csrfToken: () => 'csrf' }), calls }
  }
  it('use in one press, its way back with the same key on every press, an old version again, a stop', async () => {
    const { api, calls } = mock([{ look: answer }, { state: 'DELETED' }, { look: answer }, { lookIds: [lookId(4)] }, { look: look(5) }, { papers: [] }])
    await applyReady(api, basics().companyId, 'BAND', 'key-use-1')
    await takeBack(api, lookId(4), true, 'key-undo-1')
    await applyAgain(api, lookId(3), 'key-again-1')
    expect(await stopLooks(api, basics().companyId, RACING.id, 'key-stop-1')).toEqual([lookId(4)])
    await draftLook(api, { companyId: basics().companyId, ready: 'LETTER' })
    await listPapers(api, { companyId: basics().companyId, paper: 'INVOICE' })
    expect(calls.map((call) => call.line)).toEqual([
      'POST /api/documents/looks/use-ready',
      `POST /api/documents/looks/${lookId(4)}/take-back`,
      `POST /api/documents/looks/${lookId(3)}/use-again`,
      'POST /api/documents/looks/stop',
      'POST /api/documents/looks',
      `GET /api/invoicing/papers?companyId=${basics().companyId}&paper=INVOICE`,
    ])
    expect(calls.slice(0, 4).map((call) => call.key)).toEqual(['key-use-1', 'key-undo-1', 'key-again-1', 'key-stop-1'])
    expect(calls[1]!.body).toEqual({ discard: true })
  })
  it('the PDFs are plain addresses through /api', () => {
    expect(samplePdfHref('l1', 'DDT', 'it')).toBe('/api/documents/looks/l1/preview?paper=DDT&language=it')
    expect(invoicePdfHref('i1', 'l1', 'en')).toBe('/api/invoicing/invoices/i1/paper-preview?lookId=l1&language=en')
  })
})

describe('"Use this look"', () => {
  it('its foot keeps Cancel and Use it beside each other, whatever the way back says', () => {
    // A window is drawn into the page's end, not by the server: what holds the two is read from its source, how wide they stand in the browser.
    const foot = readFileSync(new URL('./designer/view/UseDialog.tsx', import.meta.url), 'utf8').match(/<span className="fw-lkd-go">([\s\S]*?)<\/span>/)?.[1] ?? ''
    expect(foot.match(/<Button/g)).toHaveLength(2)
    expect(foot).toMatch(/t\('cancel'\)[\s\S]*t\('useIt\.go'\)/)
    const css = readFileSync(new URL('./designer/designer.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.fw-lkd-back \{\s*flex: 1 1 0;\s*min-width: 0;/)
    expect(css).toMatch(/\.fw-lkd-go \{\s*flex: none;/)
  })
})

describe('every design case, in both languages', () => {
  // A key left on the screen: one of the catalogue's own first words, a dot and more.
  const roots = [...new Set(Object.keys(CATALOGUE.en['admin-looks'] ?? {}).map((key) => key.split('.')[0]!))]
  const LEFT = new RegExp(`(?<![\\w@/.-])(?:${roots.join('|')}|docs|problem)\\.[a-z][A-Za-z]+(?:\\.[A-Za-z_]+)*(?![\\w@-])`)
  for (const screen of [designScreen, designerScreen, invoiceScreen]) {
    for (const locale of LOCALES) {
      it(`${screen.screen} in ${locale}`, () => {
        for (const item of screen.cases) {
          const html = renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(screen.view as ComponentType<{ model: unknown }>, { model: item.model })))
          const text = html.replace(/<[^>]+>/g, ' ').replace(/data:image[^"' ]+/g, '')
          expect(text.match(LEFT)?.[0] ?? null, `${screen.screen} ${item.id}`).toBeNull()
          expect(html.length).toBeGreaterThan(200)
        }
      })
    }
  }
})

describe('own words in two languages', () => {
  const drawn = (id: string) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell']) }, createElement(designerScreen.view as ComponentType<{ model: unknown }>, { model: designerScreen.cases.find((item) => item.id === id)!.model })))
  it('have a box each at the side, the shown language first', () => {
    const side = drawn('words').replace(/<!-- -->/g, '')
    const [english, italian] = [side.indexOf('>Words, English'), side.indexOf('>Words, Italian')]
    expect([english > -1, italian > -1]).toEqual([true, true])
    const shown = designerScreen.cases.find((item) => item.id === 'words')!.model.language
    expect(english < italian).toBe(shown === 'en')
  })
})
