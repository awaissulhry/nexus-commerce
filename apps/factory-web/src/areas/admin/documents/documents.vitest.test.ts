import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { createApiClient, type ApiClient } from '../../../lib/api/client'
import { LOCALES } from '../../../lib/i18n/locales'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { bulkHeld } from '../kit/bulk-model'
import { AdminPageMessages } from '../kit/messages'
import { COMPANIES } from '../shared/fixtures'
import { closeSeries, createSeries, listSeries, sampleHref, seriesAllocations, setSeriesStart, type Series } from './api'
import { designScreen, SERIES } from './fixtures'
import { NextCell, SeriesCell, useSeriesColumns } from './view/DocumentsView'
import {
  chipsPattern,
  closeReach,
  draftBody,
  draftPreview,
  draftProblems,
  fiscalRows,
  hasOtherActive,
  leftWithout,
  legalOf,
  newDraft,
  withKind,
  newSeriesHeld,
  patternChips,
  printsRandom,
  patternIssue,
  proofWords,
  seriesRows,
  skippedWords,
  startEditable,
  type DocumentsViewModel,
} from './model'

/**
 * SCR-014 Documents & numbering: the pattern rules in this web's words, the new-series form, the lists' order, the
 * Fiscal check's words, the calls to platform/numbering, and every design case in it and en with no key on screen.
 */

const series = (extra: Partial<Series>): Series => ({ ...SERIES[0]!, ...extra })

describe('the pattern', () => {
  it('says what is wrong in this web\'s words, as factory-domain\'s rules', () => {
    expect(patternIssue('', 'YEARLY', false)).toBe('docs.pattern.issue.empty')
    expect(patternIssue('X'.repeat(41) + '{N}', 'YEARLY', false)).toBe('docs.pattern.issue.tooLong')
    expect(patternIssue('FT-{DATE}-{N}', 'YEARLY', false)).toBe('docs.pattern.issue.badToken')
    expect(patternIssue('FT-{YYYY}', 'YEARLY', false)).toBe('docs.pattern.issue.noNumber')
    expect(patternIssue('{N}-{N}', 'YEARLY', false)).toBe('docs.pattern.issue.twoNumbers')
    expect(patternIssue('FT {N}', 'YEARLY', false)).toBe('docs.pattern.issue.badText')
    expect(patternIssue('LOT-{YY}-{N}', 'NEVER', false)).toBe('docs.pattern.issue.yearNeedsYearly')
    expect(patternIssue('FATTURA-ITALIA-{YYYY}-{N:9}', 'YEARLY', true)).toBe('docs.pattern.issue.fiscalTooLong')
    expect(patternIssue('FATTURA-ITALIA-{YYYY}-{N:9}', 'YEARLY', false)).toBeNull()
    expect(patternIssue('FT-{YYYY}-{N:5}', 'YEARLY', true)).toBeNull()
    expect(patternIssue('{N:13}', 'NEVER', false)).toBe('docs.pattern.issue.digits')
  })

  it('draws a pattern as chips: fixed text, the year, the counter with its digits', () => {
    expect(patternChips('FT-{YYYY}-{N:5}')).toEqual([{ kind: 'text', text: 'FT-' }, { kind: 'year', digits: 4 }, { kind: 'text', text: '-' }, { kind: 'number', digits: 5 }])
    expect(patternChips('E/{N}/{YY}')).toEqual([{ kind: 'text', text: 'E/' }, { kind: 'number', digits: 1 }, { kind: 'text', text: '/' }, { kind: 'year', digits: 2 }])
    expect(patternChips('bad {X}')).toBeNull()
  })

  it('builds the pattern from the chips, the year only for a yearly series', () => {
    expect(chipsPattern({ prefix: 'FT', separator: '-', yearToken: 'YYYY', digits: '5', random: false, reset: 'YEARLY' })).toBe('FT-{YYYY}-{N:5}')
    expect(chipsPattern({ prefix: 'LOT', separator: '-', yearToken: 'YYYY', digits: '6', random: true, reset: 'NEVER' })).toBe('LOT-{R:6}')
    expect(chipsPattern({ prefix: '', separator: '/', yearToken: 'YY', digits: '1', random: false, reset: 'YEARLY' })).toBe('{YY}/{N}')
  })
})

describe('the new-series form', () => {
  const TODAY = '2026-11-03'

  it('takes the year of today in Rome: the new year begins there an hour before it does in UTC', () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-12-31T22:59:59.000Z'))
      expect(newDraft('c1', 'INVOICE').year).toBe('2026')
      vi.setSystemTime(new Date('2026-12-31T23:00:00.000Z'))
      expect(newDraft('c1', 'INVOICE').year).toBe('2027')
      expect(draftPreview(newDraft('c1', 'INVOICE'))).toBe('FT-2027-00001')
      // Another kind keeps the year a person typed; an emptied one is today's again.
      expect(withKind({ ...newDraft('c1', 'INVOICE'), year: '2028', code: 'B' }, 'DDT')).toMatchObject({ kind: 'DDT', year: '2028', code: 'B' })
      expect(withKind({ ...newDraft('c1', 'INVOICE'), year: '' }, 'DDT').year).toBe('2027')
    } finally {
      vi.useRealTimers()
    }
  })

  it('starts from the kind\'s defaults and shows the first number as it will print', () => {
    const draft = newDraft('c1', 'INVOICE', TODAY)
    expect(draft).toMatchObject({ kind: 'INVOICE', code: 'MAIN', reset: 'YEARLY', prefix: 'FT', yearToken: 'YYYY', digits: '5' })
    expect(draftPreview(draft)).toBe('FT-2026-00001')
    expect(draftPreview({ ...draft, start: '143' })).toBe('FT-2026-00143')
    expect(newDraft('c1', 'LOT', TODAY)).toMatchObject({ reset: 'NEVER', yearToken: 'none', digits: '6' })
    expect(draftPreview(newDraft('c1', 'LOT', TODAY))).toBe('LOT-••••••')
    expect(draftPreview({ ...newDraft('c1', 'LOT', TODAY), random: false })).toBe('LOT-000001')
  })

  it('counts 1, 2, 3 for a fiscal document and draws random digits for the rest, unless the admin chooses', () => {
    expect(newDraft('c1', 'INVOICE', TODAY).random).toBe(false)
    expect(draftBody(newDraft('c1', 'SALES_ORDER', TODAY))).toMatchObject({ pattern: 'SO-{YYYY}-{R:5}', startValue: 1 })
    expect(draftBody({ ...newDraft('c1', 'SALES_ORDER', TODAY), random: false })).toMatchObject({ pattern: 'SO-{YYYY}-{N:5}' })
    expect(draftProblems({ ...newDraft('c1', 'INVOICE', TODAY), typed: true, pattern: 'FT-{YYYY}-{R:5}' })).toEqual({ pattern: 'docs.pattern.issue.fiscalRandom' })
    expect(draftProblems({ ...newDraft('c1', 'SALES_ORDER', TODAY), typed: true, pattern: 'SO-{R:13}' })).toEqual({ pattern: 'docs.pattern.issue.digits' })
    expect(patternChips('SO-{YYYY}-{R:5}')).toEqual([{ kind: 'text', text: 'SO-' }, { kind: 'year', digits: 4 }, { kind: 'text', text: '-' }, { kind: 'random', digits: 5 }])
    expect([printsRandom('SO-{YYYY}-{R:5}'), printsRandom('FT-{YYYY}-{N:5}'), printsRandom('bad {X}')]).toEqual([true, false, false])
  })

  it('lists each problem by field and sends only a clean draft', () => {
    const bad = { ...newDraft('', 'INVOICE', TODAY), code: 'b c', year: '99', start: '0', typed: true, pattern: 'FT' }
    expect(draftProblems(bad)).toEqual({ companyId: 'docs.form.required', code: 'docs.form.code', year: 'docs.form.year', pattern: 'docs.pattern.issue.noNumber', start: 'docs.form.start' })
    expect(draftPreview(bad)).toBeNull()
    expect(draftProblems(newDraft('c1', 'DDT', TODAY))).toEqual({})
    expect(draftBody({ ...newDraft('c1', 'DDT', TODAY), start: '101' })).toEqual({ companyId: 'c1', kind: 'DDT', code: 'MAIN', reset: 'YEARLY', year: 2026, pattern: 'DDT-{YYYY}-{N:5}', startValue: 101 })
    expect(draftBody(newDraft('c1', 'LOT', TODAY))).not.toHaveProperty('year')
  })
})

describe('the lists', () => {
  const model = designScreen.cases[0]!.model as DocumentsViewModel
  const companies = model.companies.items!

  it('orders by company, document, code and newest period; filters one company', () => {
    const rows = seriesRows(SERIES, 'all', companies)
    expect(rows.map((row) => `${row.kind}:${row.scopeKey}`)).toEqual(['QUOTE:2026', 'SALES_ORDER:2026', 'PURCHASE_ORDER:2026', 'WORK_ORDER:2026', 'DDT:2026', 'INVOICE:2026', 'INVOICE:2025', 'CREDIT_NOTE:2026', 'LOT:ALL', 'INVOICE:2026'])
    expect(rows.at(-1)!.companyId).toBe(companies[1]!.id)
    expect(seriesRows(SERIES, companies[1]!.id, companies).map((row) => row.kind)).toEqual(['INVOICE'])
  })

  it('a start can change only while nothing was issued; the fiscal check takes the active fiscal series', () => {
    expect(startEditable(series({ startValue: 5, nextValue: 5 }))).toBe(true)
    expect(startEditable(series({ startValue: 5, nextValue: 6 }))).toBe(false)
    expect(startEditable(series({ startValue: 5, nextValue: 5, status: 'CLOSED' }))).toBe(false)
    expect(fiscalRows(SERIES).map((row) => row.kind)).toEqual(['DDT', 'INVOICE', 'CREDIT_NOTE', 'INVOICE'])
  })

  it('says the proof in words: nothing issued, reading, failed, no gaps, numbers not issued by Nexus', () => {
    const issued = series({ startValue: 1, nextValue: 42 })
    expect(proofWords(series({ startValue: 1, nextValue: 1 }), undefined).key).toBe('docs.fiscal.none')
    expect(proofWords(issued, { state: 'checking' }).key).toBe('docs.fiscal.checking')
    expect(proofWords(issued, { state: 'failed', problem: 'problem.unavailable' })).toMatchObject({ key: 'docs.fiscal.failed', tone: 'danger' })
    const proof = { count: 41, first: 1, last: 41, firstFormatted: 'FT-2026-00001', lastFormatted: 'FT-2026-00041', lastDocumentDate: '2026-10-28', skipped: [], moreSkipped: false }
    expect(proofWords(issued, { state: 'ok', proof })).toEqual({ key: 'docs.fiscal.noGaps', params: { first: 'FT-2026-00001', last: 'FT-2026-00041', count: 41 }, tone: 'success' })
    const skipped = { ...proof, skipped: [{ from: 3, to: 9 }, { from: 14, to: 14 }] }
    expect(proofWords(issued, { state: 'ok', proof: skipped })).toMatchObject({ key: 'docs.fiscal.skipped', params: { ranges: '3–9, 14' }, tone: 'warning' })
    expect(skippedWords({ skipped: [{ from: 2, to: 2 }], moreSkipped: true })).toBe('2, …')
  })

  it('warns before closing the last active series of a document; holds New series with its reason', () => {
    const creditNote = SERIES.find((row) => row.kind === 'CREDIT_NOTE')!
    const invoice = SERIES.find((row) => row.kind === 'INVOICE' && row.status === 'ACTIVE' && row.companyId === creditNote.companyId)!
    expect(hasOtherActive(creditNote, SERIES)).toBe(false)
    expect(hasOtherActive(invoice, [...SERIES, { ...invoice, id: 'x', code: 'B' }])).toBe(true)
    expect(newSeriesHeld({ can: { manage: false, documents: true }, companies: model.companies })).toBe('docs.held.manage')
    expect(newSeriesHeld({ can: { manage: true, documents: true }, companies: { items: [], problem: null } })).toBe('docs.held.noCompany')
    expect(newSeriesHeld(model)).toBeNull()
  })
})

describe('closing several series at once', () => {
  const ddt = SERIES.find((row) => row.kind === 'DDT')!
  const creditNote = SERIES.find((row) => row.kind === 'CREDIT_NOTE')!
  const closed2025 = SERIES.find((row) => row.status === 'CLOSED')!
  const quote = SERIES.find((row) => row.kind === 'QUOTE')!

  it('applies to the active series only; a closed one is left out with the reason', () => {
    const reach = closeReach([ddt, closed2025, creditNote])
    expect(reach.applies.map((row) => row.id)).toEqual([ddt.id, creditNote.id])
    expect(reach.left).toEqual([{ item: closed2025, why: 'docs.bulk.left.closed' }])
    expect(closeReach([closed2025]).applies).toEqual([])
  })

  it('is held without the right, and when none of the selected is active; never for a reach', () => {
    const keys = { right: 'docs.held.manage', none: 'docs.bulk.none' }
    expect(bulkHeld(closeReach([ddt]), false, keys)).toBe('docs.held.manage')
    expect(bulkHeld(closeReach([closed2025]), true, keys)).toBe('docs.bulk.none')
    expect(bulkHeld(closeReach([ddt, closed2025]), true, keys)).toBeNull()
  })

  it('warns for each company and document left without an active series, once each', () => {
    expect(leftWithout([ddt, creditNote], SERIES)).toEqual([
      { companyId: ddt.companyId, kind: 'DDT' },
      { companyId: creditNote.companyId, kind: 'CREDIT_NOTE' },
    ])
    // Another active quote series of the same company: closing one leaves the other.
    const quoteB = { ...quote, id: 'quote-b', code: 'B' }
    expect(leftWithout([quote], [...SERIES, quoteB])).toEqual([])
    // Closing both leaves none: one warning, not two.
    expect(leftWithout([quote, quoteB], [...SERIES, quoteB])).toEqual([{ companyId: quote.companyId, kind: 'QUOTE' }])
  })
})

describe('a company\'s documents can be printed only with its legal data (the API\'s own rule)', () => {
  it('ready with the registered office, VAT number, codice fiscale and REA; each missing fact counted', () => {
    expect(legalOf(COMPANIES[0]!)).toEqual({ legalReady: true, legalMissing: 0 })
    expect(legalOf({ ...COMPANIES[0]!, fiscalCode: null })).toEqual({ legalReady: false, legalMissing: 1 })
    expect(legalOf(COMPANIES[1]!).legalReady).toBe(false)
    expect(legalOf(COMPANIES[1]!).legalMissing).toBeGreaterThan(2)
  })
})

interface Call {
  method: string
  url: string
  headers: Headers
  body: unknown
}
function mockApi(answers: Array<{ status: number; body: unknown }>): { api: ApiClient; calls: Call[] } {
  const calls: Call[] = []
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ method: String(init.method), url, headers: new Headers(init.headers), body: init.body ? JSON.parse(String(init.body)) : undefined })
    const next = answers.shift() ?? { status: 500, body: { error: { code: 'internal_error', message: 'no answer left' } } }
    return new Response(JSON.stringify(next.body), { status: next.status, headers: { 'content-type': 'application/json' } })
  }) as unknown as typeof globalThis.fetch
  return { api: createApiClient({ baseUrl: '/api', fetch, company: 'DEMO', csrfToken: () => 'csrf-demo' }), calls }
}

describe('the numbering calls (platform/numbering)', () => {
  it('lists, creates with an Idempotency-Key, sets a start, closes and reads the numbers issued', async () => {
    const one = SERIES[5]!
    const { api, calls } = mockApi([
      { status: 200, body: { series: SERIES } },
      { status: 201, body: { series: one } },
      { status: 200, body: { series: one } },
      { status: 200, body: { series: { ...one, status: 'CLOSED' } } },
      { status: 200, body: { series: one, summary: { count: 0, first: null, last: null, firstFormatted: null, lastFormatted: null, lastDocumentDate: null, skipped: [], moreSkipped: false }, allocations: [] } },
    ])
    expect(await listSeries(api)).toHaveLength(SERIES.length)
    await createSeries(api, { companyId: 'c1', kind: 'INVOICE', startValue: 1 }, 'key-1')
    await setSeriesStart(api, one.id, { startValue: 7, version: 1 })
    expect((await closeSeries(api, one.id, { version: 2, reason: 'Moved' })).status).toBe('CLOSED')
    await seriesAllocations(api, one.id, 50)
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      'GET /api/numbering/series',
      'POST /api/numbering/series',
      `PUT /api/numbering/series/${one.id}/start`,
      `POST /api/numbering/series/${one.id}/close`,
      `GET /api/numbering/series/${one.id}/allocations?limit=50`,
    ])
    expect(calls[1]!.headers.get('idempotency-key')).toBe('key-1')
    expect(calls[2]!.body).toEqual({ startValue: 7, version: 1 })
    expect(calls[3]!.body).toEqual({ version: 2, reason: 'Moved' })
    expect(calls[3]!.headers.get('x-csrf-token')).toBe('csrf-demo')
  })

  it('a sample document is a plain address through /api (a GET in a new tab)', () => {
    expect(sampleHref('c1', 'INVOICE_COPY', 'en')).toBe('/api/documents/sample?companyId=c1&type=INVOICE_COPY&language=en')
  })
})

const LEFT_KEY = /\b(?:docs|common|list|problem|stepUp|held|form)\.[a-zA-Z]+(?:\.[a-zA-Z_]+)*\b/

function render(model: unknown, locale: (typeof LOCALES)[number]): string {
  const View = designScreen.view as ComponentType<{ model: unknown }>
  return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(View, { model })))
}

describe('SCR-014 draws every case in both languages with no key left on screen', () => {
  it('has every state: loading, error, empty, read-only, dialogs', () => {
    const ids = designScreen.cases.map((item) => item.id)
    for (const id of ['loading', 'error', 'forbidden', 'empty', 'read-only', 'new-series', 'series-issued', 'close', 'numbers-issued']) expect(ids).toContain(id)
  })
  for (const locale of LOCALES) {
    it(`in ${locale}`, () => {
      for (const item of designScreen.cases) {
        const html = render(item.model, locale)
        expect(html.length, item.id).toBeGreaterThan(500)
        expect(html.match(LEFT_KEY)?.[0] ?? null, `${item.id} (${locale})`).toBeNull()
      }
    })
  }

  it('says the fiscal proof, the moved-past range, and the held reasons in words', () => {
    const draw = (id: string) => render(designScreen.cases.find((item) => item.id === id)!.model, 'en')
    expect(draw('numbers')).toContain('not issued by Nexus: 181–188')
    expect(draw('numbers')).toContain('41 numbers issued, FT-2026-00001 to FT-2026-00041, no gaps.')
    expect(draw('read-only')).toContain('Needs the right: Manage number series')
    expect(render(designScreen.cases.find((item) => item.id === 'numbers')!.model, 'it')).toContain('Controllo fiscale')
  })

  it('the lists are the list frame: the count, the keys in the footer icon, never a key hint above the table', () => {
    const draw = (id: string) => render(designScreen.cases.find((item) => item.id === id)!.model, 'en')
    const numbers = draw('numbers')
    expect(numbers).toContain('10 series')
    expect(numbers).toContain('aria-label="Keyboard keys of this list"')
    expect(numbers).not.toContain('switch list')
  })

  it('selected series: the bulk bar says its reach; the result notice names each refused series with the reason', () => {
    const draw = (id: string) => render(designScreen.cases.find((item) => item.id === id)!.model, 'en')
    const selected = draw('numbers-selected')
    expect(selected).toContain('3 selected')
    expect(selected).toContain('Close 2 series')
    const after = draw('closed-many').replace(/<!-- -->/g, '')
    expect(after).toContain('1 of 2 series closed. Not closed:')
    expect(after).toContain('DDT 2026 · MAIN: Someone else changed this meanwhile.')
    expect(render(designScreen.cases.find((item) => item.id === 'numbers-selected')!.model, 'it')).toContain('Chiudi 2 serie')
  })
})

/** A cell drawn alone (AG Grid draws its cells only in a browser). */
function cell(node: ReturnType<typeof createElement>, locale: (typeof LOCALES)[number] = 'en'): string {
  return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(AdminPageMessages, { namespace: 'admin-documents' }, node)))
}

describe('the lists\' cells', () => {
  const model = designScreen.cases[0]!.model as DocumentsViewModel
  const invoice = SERIES.find((row) => row.kind === 'INVOICE' && row.status === 'ACTIVE')!

  it('a series: its document and period as a link to the series, its code, the fiscal lock', () => {
    const html = cell(createElement(SeriesCell, { model, series: invoice }))
    expect(html).toContain('href="/w/DEMO/admin/documents?series=' + invoice.id + '"')
    expect(html).toContain('Invoice 2026')
    expect(html).toContain('Series MAIN')
    expect(html).toContain('Fiscal')
  })

  it('the Numbers columns in words; the company has a column only while every company is listed', () => {
    const Probe = ({ companyId }: { companyId: string }) => createElement('i', null, useSeriesColumns({ ...model, companyId }).map((column) => column.headerName).join('|'))
    expect(cell(createElement(Probe, { companyId: 'all' }))).toContain('Document|Company|Next number|Pattern|Starts again|Started at|Last issued|State')
    expect(cell(createElement(Probe, { companyId: invoice.companyId }))).toContain('Document|Next number|Pattern')
    expect(cell(createElement(Probe, { companyId: 'all' }, ), 'it')).toContain('Documento|Società|Prossimo numero')
  })

  it('the next number as it will print, or Closed', () => {
    expect(cell(createElement(NextCell, { series: invoice }))).toContain('FT-2026-00042')
    expect(cell(createElement(NextCell, { series: SERIES.find((row) => row.status === 'CLOSED')! }))).toContain('Closed')
  })
})
