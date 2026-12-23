import { readFileSync } from 'node:fs' // B-TH-276
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { GUEST_REFUSALS, INVOICE_KINDS, PURCHASE_SOURCES, SALES_SDI_STATES } from '@nexus/factory-domain/accounting/guest/files'
import { PORTAL_ACCOUNTING_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal-supplier'
import { ApiError } from '../../../lib/api/errors'
import { CATALOGUE, createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { accountantBandOf } from './band'
import { overviewOf, periodOf } from './design-data'
import { designScreen } from './fixtures'
import {
  accountingHref,
  addressOf,
  choicesOf,
  chosenPeriod,
  downloadHeld,
  exportElsewhere,
  exportOf,
  exportRowsOf,
  invoiceFileIds,
  invoiceRowsOf,
  invoiceSelectable,
  NS,
  periodOfKind,
  periodWords,
  periodZipHeld,
  refusalKey,
  registerRowsOf,
  sizeWords,
  stateTone,
  WORD_KEYS,
} from './model'

/**
 * SCR-268 (B-W2b-201), the accountant's room, the pure part: the address, the period picker, the three lists' rows, what
 * holds a download, the refusals by code, every word in both languages, and every design case drawn with no key on screen
 * and no amount.
 */

const t = (locale: 'it' | 'en') => createTranslator(locale, CATALOGUE[locale][NS] ?? {})
const FACTS = { preview: false, offline: false, busy: false }

// pp-fx1 (pp-w1 w1.1): under 1280 px "Messages (2 new)" rides in the band — the live frame sets it there (usePortalBandThread), the
// design case's band carries it (withThreadButton) — ONE button, before the page's main; the body draws no row of its own.
const inBand = (html: string, label: string) => {
  expect(html, label).toContain('class="fw-pband-thread')
  expect(html.indexOf('fw-pband-thread'), label).toBeLessThan(html.indexOf('id="main-content"'))
  // owb-po5.1 (brief: today's thread button "Messages (2 new)" turns into Chat in the shared band, on purpose): "Chat · 2 new".
  expect(html.match(/Chat · 2 new/g)?.length, label).toBe(1)
  expect(html, label).toContain('aria-label="Chat, 2 new messages"')
}

describe('the address and the period picker', () => {
  it('reads a month, a quarter or a year from ?period=, and nothing else', () => {
    expect(addressOf(new URLSearchParams('period=2026-10'))).toEqual({ period: '2026-10', f: '' })
    expect(addressOf(new URLSearchParams('period=2026-Q4'))).toEqual({ period: '2026-Q4', f: '' })
    expect(addressOf(new URLSearchParams('period=2026-13'))).toEqual({ period: null, f: '' })
    expect(addressOf(null)).toEqual({ period: null, f: '' })
    expect(accountingHref('/p/STUDIO', '2026-Q4')).toBe('/p/STUDIO/accounting?period=2026-Q4')
    expect(accountingHref('/p/STUDIO', null)).toBe('/p/STUDIO/accounting')
  })

  it('opens on the newest handed-over month; a typed address wins', () => {
    const overview = overviewOf()
    expect(chosenPeriod({ period: null }, overview)).toBe('2026-10')
    expect(chosenPeriod({ period: '2026-Q3' }, overview)).toBe('2026-Q3')
    expect(chosenPeriod({ period: null }, overviewOf({ months: [] }))).toBeNull()
  })

  it('a notice opens the month of its export; a period in the address wins, an export of another company opens nothing', () => {
    const september = overviewOf().months.find((entry) => entry.month === '2026-09')!.exportIds[0]!
    const at = (query: string) => {
      const params = new URLSearchParams(query)
      return chosenPeriod(addressOf(params), overviewOf(), exportOf(params))
    }
    expect(at(`export=${september}`)).toBe('2026-09')
    expect(at(`export=${september}&period=2026-Q4`)).toBe('2026-Q4')
    // An export of another company: nothing is chosen, never this company's newest month.
    const strange = '0190f0e2-2680-7000-8000-000000009999'
    expect(at(`export=${strange}`)).toBeNull()
    expect(exportElsewhere(addressOf(null), overviewOf(), strange)).toBe(true)
    expect(exportElsewhere(addressOf(null), overviewOf(), september)).toBe(false)
    expect(exportElsewhere(addressOf(null), null, strange)).toBe(false)
    expect(exportElsewhere(addressOf(new URLSearchParams('period=2026-09')), overviewOf(), strange)).toBe(false)
    expect(exportOf(new URLSearchParams('export=../elsewhere'))).toBeNull()
    // Another period leaves the export of the notice behind.
    expect(accountingHref('/p/STUDIO', '2026-08')).not.toContain('export')
  })

  it('offers each kind’s choices in the page’s language, the typed one among them', () => {
    const { choices } = overviewOf()
    expect(choicesOf(choices, 'QUARTER', 'it', '2026-Q4')).toEqual([
      { value: '2026-Q4', label: '4° trimestre 2026' },
      { value: '2026-Q3', label: '3° trimestre 2026' },
    ])
    expect(choicesOf(choices, 'MONTH', 'en', '2026-11').map((option) => option.value)).toEqual(['2026-11', '2026-10', '2026-09', '2026-08', '2026-07'])
    expect(periodWords('2026-10', 'it')).toBe('ottobre 2026')
  })

  it('switching the kind keeps the period that holds the one shown', () => {
    const { choices } = overviewOf()
    expect(periodOfKind('2026-10', 'QUARTER', choices)).toBe('2026-Q4')
    expect(periodOfKind('2026-10', 'YEAR', choices)).toBe('2026')
    expect(periodOfKind('2026-Q3', 'MONTH', choices)).toBe('2026-09')
    expect(periodOfKind(null, 'MONTH', choices)).toBe('2026-10')
  })
})

describe('the three lists', () => {
  const october = periodOf('2026-10')

  it('one row per journal file, the re-export after the batch it amends', () => {
    const rows = exportRowsOf(october)
    expect(rows.map((row) => [row.number, row.journal, row.amendedBy, row.amends])).toEqual([
      ['EXP-2026-0012', 'SALES_JOURNAL', 'EXP-2026-0014', null],
      ['EXP-2026-0012', 'PURCHASES_JOURNAL', 'EXP-2026-0014', null],
      ['EXP-2026-0012', 'PAYMENTS', 'EXP-2026-0014', null],
      ['EXP-2026-0014', 'PAYMENTS', null, 'EXP-2026-0012'],
    ])
  })

  it('sales before purchases; an invoice with no file cannot be chosen; a chosen invoice zips its XML and PDF', () => {
    const rows = invoiceRowsOf(october)
    expect(rows.slice(0, 5).every((row) => row.side === 'SALES')).toBe(true)
    const typedIn = rows.find((row) => row.state === 'MANUAL')!
    expect(invoiceSelectable(typedIn)).toBe('einvoices.noFile')
    expect(invoiceSelectable(rows[0]!)).toBeNull()
    expect(invoiceFileIds(rows, [rows[0]!.id, typedIn.id])).toEqual([rows[0]!.xml!.id, rows[0]!.pdf!.id])
  })

  it('the current register file before the one it replaced', () => {
    expect(registerRowsOf(october).map((row) => [row.number, row.current, row.replacedBy])).toEqual([
      ['EXP-2026-0014', true, null],
      ['EXP-2026-0012', false, 'EXP-2026-0014'],
    ])
  })
})

describe('what holds a download, and the refusals', () => {
  it('a preview, offline or a download on its way holds every download; the zip also waits for a period with files', () => {
    expect(downloadHeld(FACTS)).toBeNull()
    expect(downloadHeld({ ...FACTS, preview: true, offline: true })).toBe('held.preview')
    expect(downloadHeld({ ...FACTS, offline: true })).toBe('held.offline')
    expect(downloadHeld({ ...FACTS, busy: true })).toBe('held.busy')
    expect(periodZipHeld({ ...FACTS, files: null })).toBe('held.reading')
    expect(periodZipHeld({ ...FACTS, files: 0 })).toBe('held.nothing')
    expect(periodZipHeld({ ...FACTS, files: 12 })).toBeNull()
  })

  it('says a refusal from its code, never the API’s English', () => {
    const refused = (path: string, kind: 'conflict' | 'forbidden' = 'conflict') => new ApiError(kind, kind === 'conflict' ? 409 : 403, kind, 'English from the API', null, [{ path }])
    expect(refusalKey(refused('problem/PERIOD_NOT_SHARED'))).toBe('refusal.PERIOD_NOT_SHARED')
    expect(refusalKey(refused('problem/TOO_LARGE'))).toBe('refusal.TOO_LARGE')
    expect(refusalKey(refused('problem/SOMETHING_NEW'))).toBe('refusal.generic')
    expect(refusalKey(new ApiError('forbidden', 403, 'forbidden', 'x'))).toBe('refusal.NOT_ACCOUNTANT')
    expect(refusalKey(new ApiError('unavailable', 503, 'network', 'x'))).toBe('refusal.network')
    expect(Object.keys(GUEST_REFUSALS).every((code) => WORD_KEYS.includes(`refusal.${code}`))).toBe(true)
  })

  it('writes sizes and tones in the page’s language', () => {
    expect(sizeWords(900, 'en')).toBe('900 B')
    expect(sizeWords(12_800, 'it')).toBe('13 KB')
    expect(sizeWords(1_310_720, 'it')).toBe('1,3 MB')
    expect(stateTone('REJECTED')).toBe('danger')
    expect(stateTone('NOT_DELIVERABLE')).toBe('warning')
    expect(stateTone('DELIVERED')).toBe('success')
  })
})

describe('words', () => {
  it('knows every package, state, kind, period kind and refusal in both languages', () => {
    for (const locale of ['it', 'en'] as const) {
      const words = t(locale)
      for (const key of WORD_KEYS) expect(words(key), `${locale} ${key}`).not.toBe(key)
      for (const state of [...SALES_SDI_STATES, ...PURCHASE_SOURCES]) expect(words(`state.${state}`), `${locale} state.${state}`).not.toBe(`state.${state}`)
    }
  })

  it('the band: read-only with the end of access, Download period (zip) the primary, Ask a question about the firm', () => {
    const band = accountantBandOf({ t: t('en'), until: '31 Jan 2027', firmId: 'firm', zipHeld: null, onZip: () => undefined })
    expect(band.status?.label).toBe('Read-only · until 31 Jan 2027')
    expect(band.actions?.map((action) => [action.label, action.variant])).toEqual([['Download period (zip)', 'primary']])
    expect(band.ask).toEqual({ type: 'Party', id: 'firm', label: 'Ask finance' })
    expect(accountantBandOf({ t: t('it'), until: null, firmId: null, zipHeld: null, onZip: () => undefined }).status?.label).toBe('Sola lettura')
  })
})

const KEY = /\b(?:band|keys|state|held|refusal|period|exports|einvoices|registers|ask|col|standing|row|file|package|kind|side|count|bulk|done|noAccess|access|notice)\.[a-zA-Z_]+(?:\.[a-zA-Z_]+)*\b/
const MONEY = /€|EUR\b|\d+,\d{2}\s?€/

describe('SCR-268 design cases', () => {
  it('every case draws in Italian and English with no key on screen, no amount and made-up data only', () => {
    expect(designScreen.cases.length).toBeGreaterThanOrEqual(18)
    for (const locale of ['it', 'en'] as const) {
      for (const entry of designScreen.cases) {
        const html = renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'portal']) }, createElement(designScreen.view, { model: entry.model })))
        expect(html, `${entry.id} (${locale})`).not.toMatch(KEY)
        expect(html, `${entry.id} (${locale})`).not.toMatch(MONEY)
        expect(html, `${entry.id} (${locale})`).toContain('main-content')
        expect(html).not.toMatch(/@(?!example\b)[a-z0-9-]+\.(com|it|eu)\b/)
      }
    }
  })

  it('the Italian room speaks Italian', () => {
    const entry = designScreen.cases.find((item) => item.id === 'normal')!
    const html = renderToStaticMarkup(createElement(I18nProvider, { locale: 'it', messages: messagesFor('it', ['shell', 'portal']) }, createElement(designScreen.view, { model: entry.model })))
    expect(html).toContain('Fatture elettroniche')
    expect(html).not.toContain('E-invoices')
  })

  it('what is still open stands under its month, in the office’s own words; a month with nothing open says nothing', () => {
    const html = (id: string, locale: 'it' | 'en') =>
      renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'portal']) }, createElement(designScreen.view, { model: designScreen.cases.find((item) => item.id === id)!.model })))
    expect(html('normal', 'en')).toMatch(/October 2026: open when it was handed over.*1 delivery without its invoice.*On 05\/11\/2026:.*DDT 412.*2 payments not matched to what they pay.*On 12\/11\/2026:.*Written for you by Officina Demo/s)
    expect(html('normal', 'it')).toMatch(/ottobre 2026: aperto quando il mese è stato consegnato.*1 consegna senza la sua fattura/s)
    expect(html('quarter', 'en').match(/open when it was handed over/g)).toHaveLength(1)
    expect(html('month-empty', 'en')).not.toContain('open when it was handed over')
    expect(html('elsewhere', 'en')).toMatch(/This month is not on this page.*Show the months of Officina Demo/s)
    expect(html('elsewhere', 'en')).not.toContain('Accounting exports')
  })
})

// ---- B-TH-276 (P-ACC.thread [P2]; PL3-F03): Ask finance is the page's docked conversation — one place, no inline copy ----------
describe('B-TH-276 — Ask finance docked like every portal record page', () => {
  const renderCase = (id: string, locale: 'it' | 'en' = 'en') => {
    const entry = designScreen.cases.find((item) => item.id === id)!
    return renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'portal']) }, createElement(designScreen.view, { model: entry.model })))
  }

  it('from 1280 px: ONE conversation, docked beside the room (the frame’s aside #messages), none at the foot', () => {
    const html = renderCase('normal')
    expect(html.match(/id="messages"/g)?.length).toBe(1)
    expect(html).toMatch(/<aside[^>]*id="messages"[^>]*class="fw-prf-dock"|<aside[^>]*class="fw-prf-dock"[^>]*id="messages"/)
    expect(html).toContain('aria-label="Ask finance"')
    expect(html).toContain('data-mode="docked"')
    expect(html).not.toContain('fw-pacc-ask')
    // pt-w2 W2.3: ONE column of the partner face (the office's thread parts), never the DS PartnerThread.
    expect(html.match(/<section class="fw-rt-column is-docked fw-rtp"/g)?.length).toBe(1)
    expect(html).not.toContain('nds-pthread')
  })

  it('narrower: the room leads with "Messages (2 new)"; open, the conversation alone with its Back', () => {
    const narrow = renderCase('narrow')
    expect(narrow).toContain('data-mode="stacked"')
    expect(narrow).toContain('data-view="body"')
    inBand(narrow, 'narrow')
    const open = renderCase('narrow-open')
    expect(open).toContain('data-view="thread"')
    expect(open).not.toContain('Chat · 2 new')
    expect(open).not.toContain('fw-pband-thread')
    expect(renderCase('narrow-open', 'it')).toContain('Indietro')
  })

  it('no conversation before the room is read: no dock, no button (loading, a failed read)', () => {
    for (const id of ['loading', 'error']) {
      const html = renderCase(id)
      expect(html, id).not.toContain('fw-prf-dock')
      expect(html, id).not.toMatch(/Messages \(\d+ new\)/)
    }
  })

  it('no frame word is left on screen as a key, in either language', () => {
    for (const locale of ['it', 'en'] as const) for (const id of ['normal', 'narrow', 'narrow-open']) expect(renderCase(id, locale), `${id} ${locale}`).not.toMatch(/\brecord\.frame\.[a-zA-Z_]+/)
  })

  it('the live page docks PortalThread on the firm’s own account conversation (the session’s party, W09), no inline copy', () => {
    const page = readFileSync(new URL('./AccountantPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('thread={value ? <PortalThread type="Party" id={value.access.firm.id}')
    expect(page).not.toMatch(/<AccountantView[^>]*>\s*\{value \?/)
    const view = readFileSync(new URL('./view/AccountantView.tsx', import.meta.url), 'utf8')
    expect(view).toContain("<PortalRecordFrame thread={thread} threadLabel={t('ask.title')} design={frame}>")
    expect(view).not.toContain('id="messages"')
  })
})
// ---- end B-TH-276

describe('N33 F4 — the accountant’s e-invoices filter bar', () => {
  it('the term is in the address beside the period, and stays when the period changes', () => {
    expect(addressOf(new URLSearchParams('period=2026-10&f=kind:CREDIT_NOTE'))).toEqual({ period: '2026-10', f: 'kind:CREDIT_NOTE' })
    expect(accountingHref('/p/STUDIO', '2026-Q4', 'state:EMAIL')).toBe('/p/STUDIO/accounting?period=2026-Q4&f=state%3AEMAIL')
    expect(accountingHref('/p/STUDIO', null, 'kind:DEPOSIT')).toBe('/p/STUDIO/accounting?f=kind%3ADEPOSIT')
    const page = readFileSync(new URL('./AccountantPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('accountingHref(frame.prefix, next, f)')
    expect(page).toContain('fetchPeriod(api, key, control.signal, f)')
  })

  it('only the e-invoices carry the bar; "All XML of the period" still says the whole period under a filter', () => {
    const page = readFileSync(new URL('./AccountantPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('listFilter(PORTAL_ACCOUNTING_FILTERS, {')
    expect(page).toContain('xmlTotal: f && period.value ? period.value.counts.xml : null')
    const lists = readFileSync(new URL('./view/Lists.tsx', import.meta.url), 'utf8')
    expect(lists.match(/filter=\{model\.filter \?\? null\}/g)).toHaveLength(1)
    expect(lists).toContain('rows.length === 0 && !model.filter?.term')
    expect(lists).toContain('const xmlCount = model.xmlTotal ?? rows?.filter((row) => row.xml).length ?? 0')
  })

  it('fixed values only, every one with its words in both languages: never the other party', () => {
    expect(PORTAL_ACCOUNTING_FILTERS.fields.map((field) => field.key)).toEqual(['kind', 'state', 'issued'])
    for (const locale of ['it', 'en'] as const) {
      const say = createTranslator(locale, CATALOGUE[locale][NS] ?? {})
      for (const key of [...INVOICE_KINDS.map((kind) => `kind.${kind}`), ...[...SALES_SDI_STATES, ...PURCHASE_SOURCES].map((state) => `state.${state}`), 'col.state', 'col.date']) expect(say(key), `${locale} ${key}`).not.toBe(key)
    }
  })
})
