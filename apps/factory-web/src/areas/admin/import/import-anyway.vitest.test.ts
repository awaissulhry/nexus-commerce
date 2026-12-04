import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createApiClient, type ApiClient } from '../../../lib/api/client'
import { LOCALES } from '../../../lib/i18n/locales'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { AdminPageMessages } from '../kit/messages'
import { applyImport, listImportRows, type ImportJob, type ImportRow } from './api'
import { designScreen } from './fixtures'
import { anywayOffered, anywayWarnings, applyCount, applyHeld, warnedCount, type WizardModel } from './model'
import { ImportWizardInline } from './view/ImportWizard'

/**
 * owr-b-67 (BLOCKS.md A7; the Owner 12-04: "everything should be able to be overridden"): the import check may WARN on a row (an
 * order's PO number used before, ORDER_PO_USED). Apply writes the good rows only; "Import anyway…" (the override kit's window, a
 * reason) writes the warned rows too. P has no import: the door is the app's.
 */

const base = designScreen.cases.find((item) => item.id === 'checked-refused')!.model
const ALL = { view: true, run: true, apply: true, people: true }
const PO_WORDS = "SEED-C1's order PO-7 is SO-0012 already: the sheet was imported before, or the PO number is another order's."
const job = (over: Partial<ImportJob> = {}): ImportJob => ({ ...base.wizard!.job!, status: 'PLANNED', createCount: 3, updateCount: 0, errorCount: 0, warningCount: 2, overrideCodes: [], overrideReason: null, ...over })
const warnedRow = (rowNumber: number): ImportRow => ({
  rowNumber,
  action: 'CREATE',
  key: JSON.stringify(['1', 'DEMO-STYLE', 'BLK']),
  recordId: null,
  errors: null,
  warnings: [{ column: 'customerPo', code: 'ORDER_PO_USED', overridable: true, message: PO_WORDS }],
  after: {},
  outcome: null,
  note: null,
  appliedAt: null,
})
const wizardOn = (value: ImportJob, over: Partial<WizardModel> = {}): WizardModel => ({
  ...base.wizard!,
  job: value,
  refused: { items: [], problem: null },
  changes: { items: [], problem: null },
  skipped: { items: [], problem: null },
  warned: { items: [warnedRow(2), warnedRow(3)], problem: null },
  ...over,
})
const draw = (model: WizardModel, locale: (typeof LOCALES)[number] = 'en', can = ALL) =>
  renderToString(
    createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(AdminPageMessages, { namespace: 'admin-import', children: createElement(ImportWizardInline, { model, importers: [], companies: [], can }) })),
  )

describe('owr-b-67: the warned rows of an import check', () => {
  it('Apply counts the good rows only; the warned rows need "Import anyway…"; a kept override counts them again', () => {
    expect(warnedCount(job())).toBe(2)
    expect(applyCount(job())).toBe(1)
    expect(applyCount(job({ overrideCodes: ['ORDER_PO_USED'] }))).toBe(3)
    expect(applyCount(job({ warningCount: undefined }))).toBe(3)
    expect(anywayOffered(job())).toBe(true)
    expect(anywayOffered(job({ warningCount: 0 }))).toBe(false)
    expect(anywayOffered(job({ overrideCodes: ['ORDER_PO_USED'] }))).toBe(false)
    expect(anywayOffered(job({ status: 'APPLYING' }))).toBe(false)
  })

  it('Apply is held with its reason when every row to write is warned', () => {
    expect(applyHeld(job(), ALL)).toBeNull()
    expect(applyHeld(job({ createCount: 2 }), ALL)).toBe('imp.held.needsReason')
    expect(applyHeld(job({ createCount: 2, overrideCodes: ['ORDER_PO_USED'] }), ALL)).toBeNull()
  })

  it('the window lists each code once, in its first row\'s words', () => {
    expect(anywayWarnings([warnedRow(2), warnedRow(3)])).toEqual([{ code: 'ORDER_PO_USED', words: PO_WORDS }])
    expect(anywayWarnings([])).toEqual([])
  })

  for (const locale of LOCALES) {
    it(`${locale}: the check draws the warned rows (the API's words quoted) and "Import anyway…"; no key left on screen`, () => {
      const html = draw(wizardOn(job()), locale)
      expect(html).toContain(`<q class="fw-adm-imp-said">${PO_WORDS.replaceAll("'", '&#x27;')}</q>`)
      expect(html).toContain(locale === 'en' ? '2 rows need a reason' : '2 righe chiedono un motivo')
      expect(html).toContain(locale === 'en' ? 'Import anyway…' : 'Importa comunque…')
      expect(html).toContain(locale === 'en' ? 'Apply 1 row' : 'Applica 1 riga')
      expect(html.match(/\bimp\.[a-zA-Z]+(?:\.[a-zA-Z_]+)*\b/)?.[0] ?? null).toBeNull()
    })
  }

  it('no right to apply: "Import anyway…" is held with the reason; no warned rows: no section', () => {
    expect(draw(wizardOn(job()), 'en', { ...ALL, apply: false })).toContain('Applying needs the right to apply imports')
    const clean = draw(wizardOn(job({ warningCount: 0 }), { warned: undefined }))
    expect(clean).not.toContain('need a reason')
    expect(clean).not.toContain('Import anyway…')
  })

  it('the result says a warned row skipped without a reason in words', () => {
    const skipped: ImportRow = { ...warnedRow(2), outcome: 'SKIPPED', note: 'needs_override', appliedAt: '2026-12-04T08:00:00.000Z' }
    const html = draw(wizardOn(job({ status: 'APPLIED', appliedCount: 1, skippedCount: 2, appliedAt: '2026-12-04T08:00:00.000Z' }), { skipped: { items: [skipped], problem: null } }))
    expect(html).toContain('Needs a reason: not imported.')
    expect(html).not.toContain('needs_override')
  })
})

interface Call {
  method: string
  url: string
  body: unknown
}
function mockApi(answers: Array<{ status: number; body: unknown }>): { api: ApiClient; calls: Call[] } {
  const calls: Call[] = []
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ method: String(init.method), url, body: init.body ? JSON.parse(String(init.body)) : undefined })
    const next = answers.shift() ?? { status: 500, body: { error: { code: 'internal_error', message: 'no answer left' } } }
    return new Response(JSON.stringify(next.body), { status: next.status, headers: { 'content-type': 'application/json' } })
  }) as unknown as typeof globalThis.fetch
  return { api: createApiClient({ baseUrl: '/api', fetch, company: 'DEMO', csrfToken: () => 'csrf-demo' }), calls }
}

describe('owr-b-67: the calls', () => {
  it('"Import anyway…" sends the override with the version; plain Apply sends none; the warned rows read with warned=true', async () => {
    const value = job()
    const { api, calls } = mockApi([
      { status: 200, body: { job: { ...value, status: 'APPLYING', overrideCodes: ['ORDER_PO_USED'], overrideReason: 'Two deliveries (made-up)' } } },
      { status: 200, body: { job: { ...value, status: 'APPLYING' } } },
      { status: 200, body: { rows: [warnedRow(2)], nextAfter: null } },
    ])
    const anyway = await applyImport(api, value.id, 3, { codes: ['ORDER_PO_USED'], reason: 'Two deliveries (made-up)' })
    expect(anyway.overrideCodes).toEqual(['ORDER_PO_USED'])
    await applyImport(api, value.id, 3)
    const read = await listImportRows(api, value.id, { warned: 'true', limit: 100 })
    expect(calls[0]).toMatchObject({ method: 'POST', url: `/api/imports/${value.id}/apply`, body: { version: 3, override: { codes: ['ORDER_PO_USED'], reason: 'Two deliveries (made-up)' } } })
    expect(calls[1]!.body).toEqual({ version: 3 })
    expect(calls[2]).toMatchObject({ method: 'GET', url: `/api/imports/${value.id}/rows?warned=true&limit=100` })
    expect(read.rows[0]!.warnings![0]).toMatchObject({ code: 'ORDER_PO_USED', overridable: true })
  })
})
