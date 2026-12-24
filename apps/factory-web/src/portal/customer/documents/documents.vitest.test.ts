import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { KIND_RULES } from '@nexus/factory-domain/sales/portal-documents/library'
import { RECEIVED_STATES as DOMAIN_RECEIVED } from '@nexus/factory-domain/sales/portal-documents/conformity'
import { TO_PAY_KINDS } from '@nexus/factory-domain/views/filters/lists/portal'
import { CATALOGUE, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { isLibraryChip, LIBRARY_CHIPS, PAY_METHODS, type ConformityStyle, type OpenItemsRead } from './api'
import { documentsBandOf } from './band'
import { designScreen } from './fixtures'
import {
  addressOf,
  addressQuery,
  bulkDownloadHeld,
  conformityRowsOf,
  DOCUMENT_KINDS,
  dueWords,
  FAILURE_CODES,
  failureKey,
  fakeStageOf,
  groupedRows,
  kindKey,
  libraryRowOf,
  panelStateAfterStart,
  payHeld,
  payRowsOf,
  SDI_STATUSES,
  partOf,
  sectionsOf,
  START_REFUSALS,
  startRefusal,
  UNAVAILABLE_REASONS,
} from './model'
import type { CustomerDocument } from './preview/api'
// B-TH-276
import { readFileSync } from 'node:fs'
import { invoiceConversationHref, oldMessagesHref, payAskHref, payDepositHref, rowAskHref } from './model'
import { DOCUMENT_LANGUAGES, languageWords, mainFileOf, neighbourOf, openRefusal, previewRowOf, versionLines } from './preview/model'

/**
 * SCR-186 › the customer's Documents (B-W2b-195), pure: the address, which sections a chip shows, the library's rows and
 * groupings, what is to pay and why Pay waits, the payment's state as the panel shows it, the refusals in our words, the
 * conformity rows, the lifted document pop-up's rules — and every design case drawn in Italian and English with no raw key.
 */

const UUID = (n: number) => `0190f0e2-1950-7000-8000-${String(n).padStart(12, '0')}`
const params = (query: string) => new URLSearchParams(query)

const doc = (n: number, over: Partial<CustomerDocument> = {}): CustomerDocument => ({
  id: UUID(n),
  kind: 'DDT',
  kindWords: { it: 'DDT', en: 'DDT' },
  group: 'DELIVERY',
  title: { it: `Documento ${n}`, en: `Document ${n}` },
  // fix-portal-numbers-1 (B-TH-303): the API's order is its PO and the customer's own number, never the office's series.
  for: { type: 'Shipment', id: UUID(100 + n), label: `SH-${n}`, order: { id: UUID(200), customerRef: 'PO-1', yourNumber: { seq: 1, words: { it: 'Il vostro ordine 1', en: 'Your order 1' } } } },
  style: null,
  date: `2026-11-0${n}T10:00:00.000Z`,
  version: 1,
  fingerprint: 'abc',
  language: 'it',
  current: true,
  replacedBy: null,
  new: true,
  files: [{ fileId: UUID(n), format: 'PDF', name: `d${n}.pdf`, contentType: 'application/pdf', sizeBytes: 1000 }],
  ...over,
})

/** Nothing said of it and no account named. */
const UNSAID = { orders: [], bank: null, reference: '', told: null, mayTell: false }

describe('the address', () => {
  it('reads the chip, search, grouping, versions and an invoice; anything else is the default', () => {
    expect(addressOf(params('group=FINANCE&q=FT-1&by=order&versions=all&invoice=' + UUID(1)), isLibraryChip)).toEqual({ part: null, group: 'FINANCE', q: 'FT-1', by: 'order', versions: 'all', invoice: UUID(1), deposit: null, messages: false, f: '' })
    expect(addressOf(params('group=NOPE&by=x&invoice=1;drop'), isLibraryChip)).toMatchObject({ group: 'ALL', by: 'order', versions: 'current', invoice: null })
    expect(addressOf(params(`invoice=${UUID(2)}&tab=messages`), isLibraryChip)).toMatchObject({ invoice: UUID(2), messages: true })
    // "Pay" on Home names one deposit: the page opens on what is to pay, for who sees it.
    const deposit = addressOf(new URLSearchParams(payDepositHref('/p/X', UUID(3)).split('?')[1]), isLibraryChip)
    expect(deposit).toMatchObject({ deposit: UUID(3), invoice: null })
    expect(partOf(deposit, true)).toBe('pay')
    expect(addressOf(params('deposit=1;drop'), isLibraryChip).deposit).toBeNull()
    expect(addressQuery({ group: 'ALL', q: ' ', by: 'order', versions: 'current' })).toBe('')
    expect(addressQuery({ group: 'CONFORMITY', q: 'jkt', by: 'style', versions: 'all' })).toBe('?group=CONFORMITY&q=jkt&by=style&versions=all')
  })

  it('N33: the library has its bar (`f`), kept by a chip or a search; its own empty words give way to "No rows with these filters"', () => {
    const address = addressOf(params('part=papers&group=FINANCE&f=kind%3AINVOICE'), isLibraryChip)
    expect(address).toMatchObject({ part: 'papers', f: 'kind:INVOICE' })
    expect(addressQuery({ ...address, group: 'ALL' })).toBe('?part=papers&f=kind%3AINVOICE')
    const source = readFileSync(new URL('view/Library.tsx', import.meta.url), 'utf8')
    expect(source).toContain('listFilter(PORTAL_DOCUMENTS_FILTERS, {')
    expect(source).toContain("rows.length === 0 && !(filter && filter.term !== '')")
  })

  it('what is to pay opens first for who may see it; a search or a group of papers opens the papers; the address wins', () => {
    const at = (query: string) => addressOf(params(query), isLibraryChip)
    expect(partOf(at(''), true)).toBe('pay')
    expect(partOf(at('group=FINANCE'), true)).toBe('pay')
    expect(partOf(at('group=CONFORMITY'), true)).toBe('papers')
    expect(partOf(at('q=FT-1'), true)).toBe('papers')
    expect(partOf(at('part=papers'), true)).toBe('papers')
    // Without the right there is one side, whatever the address says.
    expect(partOf(at('part=pay'), false)).toBe('papers')
  })

  it('the papers show the conformity of each product under All and Conformity, only to whom may', () => {
    expect(sectionsOf('papers', 'ALL', { conformity: true })).toEqual({ toPay: false, library: true, conformity: true })
    expect(sectionsOf('papers', 'DELIVERY', { conformity: true })).toEqual({ toPay: false, library: true, conformity: false })
    expect(sectionsOf('papers', 'CONFORMITY', { conformity: false })).toEqual({ toPay: false, library: true, conformity: false })
    expect(sectionsOf('pay', 'ALL', { conformity: true })).toEqual({ toPay: true, library: false, conformity: false })
    expect(LIBRARY_CHIPS).toEqual(['ALL', 'DELIVERY', 'CONFORMITY', 'FINANCE', 'ORDERS', 'OTHER'])
  })
})

describe('all documents', () => {
  it('a row: the order with their PO first, the record beside it, NEW until opened, the newer version named', () => {
    const row = libraryRowOf(doc(1, { replacedBy: { id: UUID(9), title: { it: 'x', en: 'x' }, version: 4 }, current: false }), 'en', new Set())
    expect(row).toMatchObject({ title: 'Document 1', order: { id: UUID(200), words: 'PO-1 · #1' }, forLabel: 'SH-1', isNew: true, previewable: true, replacedBy: { id: UUID(9), version: 4 } })
    expect(libraryRowOf(doc(1), 'en', new Set([UUID(1)])).isNew).toBe(false)
    // An order's own document names the order only.
    expect(libraryRowOf(doc(2, { for: { type: 'SalesOrder', id: UUID(200), label: '#1', order: { id: UUID(200), customerRef: null, yourNumber: { seq: 1, words: { it: 'Il vostro ordine 1', en: 'Your order 1' } } } } }), 'it', new Set())).toMatchObject({ order: { words: '#1' }, forLabel: null })
    // fix-portal-numbers-1: an order with neither a PO nor a number of its own yet reads "—", never an office number.
    expect(libraryRowOf(doc(2, { for: { type: 'SalesOrder', id: UUID(200), label: null, order: { id: UUID(200), customerRef: null, yourNumber: null } } }), 'it', new Set())).toMatchObject({ order: { words: '—' } })
    // An XML alone is downloaded, never previewed.
    expect(libraryRowOf(doc(3, { files: [{ fileId: UUID(3), format: 'XML', name: 'a.xml', contentType: 'application/xml', sizeBytes: 1 }] }), 'it', new Set()).previewable).toBe(false)
  })

  it('grouping gathers each order’s (or style’s) documents, the newest group first, the rest last', () => {
    const other = { id: UUID(201), customerRef: null, yourNumber: { seq: 2, words: { it: 'Il vostro ordine 2', en: 'Your order 2' } } }
    const rows = [doc(1), doc(2, { for: { type: 'Shipment', id: UUID(5), label: 'SH', order: other } }), doc(3, { for: null }), doc(4)].map((entry) => libraryRowOf(entry, 'it', new Set()))
    expect(groupedRows(rows, 'newest').map((row) => row.id)).toEqual([UUID(1), UUID(2), UUID(3), UUID(4)])
    expect(groupedRows(rows, 'order').map((row) => row.id)).toEqual([UUID(1), UUID(4), UUID(2), UUID(3)])
    const styled = [doc(1, { style: { code: 'B', name: 'b' } }), doc(2), doc(3, { style: { code: 'A', name: 'a' } }), doc(4, { style: { code: 'B', name: 'b' } })].map((entry) => libraryRowOf(entry, 'it', new Set()))
    expect(groupedRows(styled, 'style').map((row) => row.id)).toEqual([UUID(1), UUID(4), UUID(3), UUID(2)])
  })

  it('Download N goes one logged download each, at most 20 at a time, never in a preview', () => {
    expect(bulkDownloadHeld(3, null)).toBeNull()
    expect(bulkDownloadHeld(21, null)).toEqual({ key: 'bulk.tooMany', params: { max: 20 } })
    expect(bulkDownloadHeld(1, 'held.preview')).toEqual({ key: 'held.preview' })
  })

  it('every kind the library names has our words; an unknown one reads as a document', () => {
    expect([...DOCUMENT_KINDS].sort()).toEqual(Object.keys(KIND_RULES).sort())
    expect(kindKey('CMR')).toBe('kind.CMR')
    expect(kindKey('SOMETHING_NEW')).toBe('kind.OTHER')
  })
})

describe('to pay', () => {
  const read: OpenItemsRead = {
    asOf: '2026-11-08',
    invoices: [
      { invoiceId: UUID(1), number: 'FT-2', docType: 'TD01', issueDate: '2026-10-01', dueDate: '2026-12-01', dueDateKnown: true, daysLate: 0, total: 1000, open: 1000, currency: 'EUR', sdiStatus: 'SENT', pdfFileId: UUID(11), xmlFileId: UUID(12), payment: null, canPay: true, ...UNSAID },
      { invoiceId: UUID(2), number: 'FT-1', docType: 'TD01', issueDate: '2026-09-01', dueDate: '2026-10-29', dueDateKnown: true, daysLate: 10, total: 2000, open: 500, currency: 'EUR', sdiStatus: 'DELIVERED', pdfFileId: UUID(21), xmlFileId: UUID(22), payment: null, canPay: true, ...UNSAID },
    ],
    deposits: [{ depositRequestId: UUID(3), orderNumber: '#9' /* owr-s3-11: the API names the customer's own number */, quoteDocument: 'Q-1 v1', dueDate: '2026-11-20', daysLate: 0, total: 300, open: 300, currency: 'EUR', payment: null, canPay: true, ...UNSAID }],
    byCurrency: [{ currency: 'EUR', open: 1800, overdue: 500 }, { currency: 'USD', open: 0, overdue: 0 }],
    counts: { invoices: 2, overdue: 1, deposits: 1 },
    card: { available: true, methods: ['CARD', 'SEPA_DEBIT'], provider: 'PAYMENT_FAKE', mode: 'FAKE', reason: null },
    mayPay: true,
    live: { events: [] },
  }

  it('the most overdue first, then by due date; a deposit names its order', () => {
    const rows = payRowsOf(read)
    expect(rows.map((row) => row.key)).toEqual([`invoice:${UUID(2)}`, `deposit:${UUID(3)}`, `invoice:${UUID(1)}`])
    expect(rows[1]).toMatchObject({ target: { kind: 'deposit', id: UUID(3) }, number: '#9', sdiStatus: null, pdfFileId: null })
    expect(payRowsOf(null)).toEqual([])
  })

  it('the due date in words: overdue, today, a day', () => {
    expect(dueWords({ daysLate: 3, dueDate: '2026-11-05', dueDateKnown: true }, '2026-11-08')).toEqual({ key: 'due.overdue', params: { count: 3 }, tone: 'danger' })
    expect(dueWords({ daysLate: 0, dueDate: '2026-11-08', dueDateKnown: true }, '2026-11-08')).toMatchObject({ key: 'due.today', tone: 'warning' })
    expect(dueWords({ daysLate: 0, dueDate: '2026-11-30', dueDateKnown: false }, '2026-11-08')).toEqual({ key: 'due.onIssue', tone: 'neutral' })
  })

  it('Pay waits with the reason: a preview, a role that may not pay, offline, nothing open, no card offer, not euro', () => {
    const row = { canPay: true, currency: 'EUR', open: 100 }
    const facts = { preview: false, offline: false, mayPay: true, card: { available: true, reason: null } }
    expect(payHeld(row, facts)).toBeNull()
    expect(payHeld(row, { ...facts, preview: true })).toBe('held.preview')
    expect(payHeld(row, { ...facts, mayPay: false })).toBe('held.mayPay')
    expect(payHeld(row, { ...facts, offline: true })).toBe('held.offline')
    expect(payHeld({ ...row, open: 0 }, facts)).toBe('held.nothingOpen')
    expect(payHeld(row, { ...facts, card: { available: false, reason: 'GATE_SPEND' } })).toBe('unavailable.GATE_SPEND')
    expect(payHeld(row, { ...facts, card: { available: false, reason: null } })).toBe('unavailable.NO_ACCOUNT')
    expect(payHeld({ ...row, currency: 'USD' }, facts)).toBe('held.currency')
    expect(payHeld({ ...row, canPay: false }, facts)).toBe('held.notPayable')
  })

  it('the payment as the panel shows it, and which test answers fit now', () => {
    // Started (or taken up again): the provider waits for the payer — its fields show; WAITING is our status from the start.
    expect(panelStateAfterStart('CREATED')).toBe('ready')
    expect(panelStateAfterStart('WAITING')).toBe('ready')
    expect(panelStateAfterStart('SUCCEEDED')).toBe('succeeded')
    expect(panelStateAfterStart('FAILED')).toBe('failed')
    expect(panelStateAfterStart('CANCELLED')).toBe('failed')
    expect(fakeStageOf('CARD', 'ready', null)).toBe('CARD')
    expect(fakeStageOf('CARD', 'waiting', 'requires_action')).toBe('CARD_CONFIRM')
    expect(fakeStageOf('CARD', 'waiting', 'succeeded')).toBeNull()
    expect(fakeStageOf('SEPA_DEBIT', 'ready', null)).toBe('SEPA_DEBIT')
    expect(fakeStageOf('SEPA_DEBIT', 'waiting', 'processing')).toBe('SEPA_WAITING')
    expect(fakeStageOf('CARD', 'succeeded', null)).toBeNull()
    expect(PAY_METHODS).toEqual(['CARD', 'SEPA_DEBIT'])
  })

  it('refusals and failures in our words, from the codes (never the API’s English)', () => {
    expect(startRefusal({ kind: 'conflict', issues: [{ path: 'payment/IN_PROGRESS', message: 'A payment … under way' }] })).toBe('refusal.IN_PROGRESS')
    expect(startRefusal({ kind: 'conflict', issues: [{ path: 'payment/WHATEVER' }] })).toBe('refusal.failed')
    expect(startRefusal({ kind: 'forbidden', issues: [] })).toBe('refusal.forbidden')
    expect(startRefusal(null)).toBe('refusal.failed')
    expect(failureKey('card_declined')).toBe('failure.card_declined')
    expect(failureKey('made_up')).toBe('failure.default')
    expect(failureKey(null)).toBe('failure.default')
  })
})

describe('conformity per style received', () => {
  const ref = (n: number, kind = 'DECLARATION_OF_CONFORMITY') => ({ id: UUID(n), kind, title: { it: `D${n}`, en: `D${n}` }, version: 1, language: 'it', fingerprint: 'f', new: n === 1 })
  const styles: ConformityStyle[] = [
    {
      style: { code: 'JKT', name: 'Jacket' },
      ppe: true,
      certificateRequired: true,
      standard: 'EN 17092-4',
      ppeClass: 'II',
      received: [
        { shipment: { id: UUID(10), number: 'SH-2' }, order: { id: UUID(20), customerRef: 'PO-2', yourNumber: { seq: 2, words: { it: 'Il vostro ordine 2', en: 'Your order 2' } } }, shippedOn: '2026-11-01', revision: 3, pieces: 10, state: 'COMPLETE', declaration: ref(1), userInformation: ref(2, 'USER_INFORMATION'), certificate: null, reports: [ref(3, 'TEST_REPORT')] },
        { shipment: { id: UUID(11), number: 'SH-1' }, order: null, shippedOn: '2026-10-01', revision: 3, pieces: 5, state: 'INCOMPLETE', declaration: ref(1), userInformation: null, certificate: null, reports: [] },
      ],
    },
  ]

  it('per shipment its documents; each document once for Download all; a missing one marks the style', () => {
    const [style] = conformityRowsOf(styles, 'it', new Set([UUID(1)]))
    expect(style!.received.map((row) => row.documents.map((entry) => entry.id))).toEqual([[UUID(1), UUID(2), UUID(3)], [UUID(1)]])
    expect(style!.documents.map((entry) => entry.id)).toEqual([UUID(1), UUID(2), UUID(3)])
    expect(style!.incomplete).toBe(true)
    expect(style!.received[0]!.order).toBe('PO-2 · #2') // fix-portal-numbers-1
    // Opened in this visit: no longer NEW.
    expect(style!.received[0]!.declaration!.isNew).toBe(false)
  })

  it('every received state of the API has our words; the one that says nothing has none', () => {
    for (const locale of ['it', 'en'] as const) for (const state of DOMAIN_RECEIVED.filter((entry) => entry !== 'NOTHING')) expect(CATALOGUE[locale]['portal-documents']?.[`received.${state}`]).toBeTruthy()
    expect(CATALOGUE.en['portal-documents']?.['received.NOTHING']).toBeUndefined()
  })
})

describe('the document pop-up (lifted from Home)', () => {
  it('versions newest first, each naming the one it replaced; J / K stop at the ends', () => {
    expect(versionLines([{ id: 'a', version: 1, date: 'x', current: false }, { id: 'c', version: 3, date: 'z', current: true }, { id: 'b', version: 2, date: 'y', current: false }]).map((line) => [line.version, line.previous, line.current])).toEqual([
      [3, 2, true],
      [2, 1, false],
      [1, null, false],
    ])
    expect(neighbourOf(['a', 'b', 'c'], 'b', 1)).toBe('c')
    expect(neighbourOf(['a', 'b', 'c'], 'a', -1)).toBeNull()
  })

  it('opens the PDF of an invoice, names its order, and says a withdrawn version in our words', () => {
    const invoice = doc(5, { files: [{ fileId: UUID(51), format: 'XML', name: 'a.xml', contentType: 'application/xml', sizeBytes: 1 }, { fileId: UUID(5), format: 'PDF', name: 'a.pdf', contentType: 'application/pdf', sizeBytes: 1 }] })
    expect(mainFileOf(invoice)?.fileId).toBe(UUID(5))
    expect(previewRowOf(invoice, 'it')).toMatchObject({ forOrder: 'PO-1 · #1', forLabel: null, previewable: true, fileName: 'a.pdf' })
    expect(openRefusal({ kind: 'conflict', issues: [{ path: 'document/WITHDRAWN', message: 'This version was withdrawn' }] })).toEqual({ key: 'preview.problem.withdrawn', withdrawn: true })
    expect(openRefusal({ kind: 'not_found', issues: [] }).key).toBe('preview.problem.gone')
    expect(openRefusal(null).key).toBe('preview.problem.failed')
  })

  it('a language in our words; another one as its code', () => {
    const t = (key: string) => `<${key}>`
    expect(languageWords(t, 'EN')).toBe('<language.en>')
    expect(languageWords(t, 'pt')).toBe('PT')
    for (const locale of ['it', 'en'] as const) for (const code of DOCUMENT_LANGUAGES) expect(CATALOGUE[locale]['portal-documents']?.[`language.${code}`]).toBeTruthy()
  })
})

describe('words', () => {
  it('every code the page words has words in Italian and English', () => {
    for (const locale of ['it', 'en'] as const) {
      const words = CATALOGUE[locale]['portal-documents'] ?? {}
      const keys = [
        ...DOCUMENT_KINDS.map((kind) => `kind.${kind}`),
        ...LIBRARY_CHIPS.map((chip) => `group.${chip}`),
        ...SDI_STATUSES.map((status) => `sdi.${status}`),
        ...FAILURE_CODES.map((code) => `failure.${code}`),
        'failure.default',
        ...START_REFUSALS.map((code) => `refusal.${code}`),
        ...UNAVAILABLE_REASONS.map((reason) => `unavailable.${reason}`),
        ...PAY_METHODS.map((method) => `method.${method}`),
        // N33: the bars' own words (To pay's kinds are docType.* and pay.deposit).
        'bar.new',
        'bar.expires',
        'bar.otherInvoice',
        ...TO_PAY_KINDS.filter((kind) => kind !== 'DEPOSIT' && kind !== 'OTHER').map((kind) => `docType.${kind}`),
        'pay.deposit',
        'pay.col.due',
        'pay.col.sdi',
      ]
      expect(keys.filter((key) => !words[key])).toEqual([])
    }
  })

  it('the band: two sides for who sees both, the statement, the keys; the papers alone else', () => {
    const t = (key: string) => key
    const band = documentsBandOf({ t, tabs: { active: 'pay', href: (part) => `?part=${part}`, owed: 3 }, asOf: '10:42', onStatement: () => undefined, statementHeld: null })
    expect(band.tabs?.items.map((item) => [item.id, item.href, item.count])).toEqual([['pay', '?part=pay', 3], ['papers', '?part=papers', undefined]])
    expect(band.actions?.map((action) => action.id)).toEqual(['statement'])
    expect(band.keys?.map((entry) => entry.keys.join(' '))).toContain('d')
    const alone = documentsBandOf({ t, tabs: null, asOf: null, onStatement: null, statementHeld: null })
    expect([alone.title, alone.tabs, alone.actions]).toEqual(['titlePapers', null, []])
  })
})

const KEY = /\b(bar|band|keys|state|held|unavailable|noAccess|chips|group|kind|language|groupBy|library|col|row|for|bulk|docType|sdi|due|pay|method|fake|failure|refusal|invoice|conformity|received|certificate|preview)\.[a-zA-Z_-]+/

describe('SCR-186 design cases', () => {
  it('every case draws in Italian and English with no raw key and made-up data only', () => {
    expect(designScreen.cases.length).toBeGreaterThanOrEqual(30)
    for (const locale of ['it', 'en'] as const) {
      for (const entry of designScreen.cases) {
        const html = renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'portal']) }, createElement(designScreen.view, { model: entry.model })))
        expect(html, `${entry.id} (${locale})`).not.toMatch(KEY)
        expect(html, `${entry.id} (${locale})`).toContain('main-content')
        expect(html).not.toMatch(/@(?!example\b)[a-z0-9-]+\.(com|it|eu)\b/)
      }
    }
  })

  it('the Italian page speaks Italian, on both sides', () => {
    const draw = (id: string) => renderToStaticMarkup(createElement(I18nProvider, { locale: 'it', messages: messagesFor('it', ['shell', 'portal']) }, createElement(designScreen.view, { model: designScreen.cases.find((item) => item.id === id)!.model })))
    expect(draw('papers')).toContain('Quali documenti')
    expect(draw('papers')).not.toContain('All documents')
    expect(draw('finance')).toContain('Con bonifico')
    expect(draw('finance')).not.toContain('To pay')
  })
})

// ---- B-TH-276 (P-CUS-DOCS.library [P10]; PL3-F03: no Ask modal; walls W09, W11–W14) ---------------------------------------------
describe('B-TH-276 — an invoice’s conversation is its own page, never a pop-up', () => {
  const PREFIX = '/p/BRAND-BETA'

  it('the conversation page is the portal’s generic page with view=conversation (the route does not send it on to Documents)', () => {
    expect(invoiceConversationHref(PREFIX, UUID(7))).toBe(`/p/BRAND-BETA/open/Invoice/${UUID(7)}?view=conversation`)
  })

  it('an old ?invoice=<id>&tab=messages goes to that page; ?invoice= alone still opens Pay here; a bad id asks nothing', () => {
    expect(oldMessagesHref(PREFIX, addressOf(params(`invoice=${UUID(2)}&tab=messages`), isLibraryChip))).toBe(`/p/BRAND-BETA/open/Invoice/${UUID(2)}?view=conversation`)
    expect(oldMessagesHref(PREFIX, addressOf(params(`invoice=${UUID(2)}`), isLibraryChip))).toBeNull()
    expect(oldMessagesHref(PREFIX, addressOf(params('invoice=1;drop&tab=messages'), isLibraryChip))).toBeNull()
    expect(oldMessagesHref(PREFIX, addressOf(params('tab=messages'), isLibraryChip))).toBeNull()
  })

  it('the page replaces the old address with the conversation (Back does not bounce) and opens no pop-up for it', () => {
    const page = readFileSync(new URL('./DocumentsPage.tsx', import.meta.url), 'utf8')
    expect(page).toMatch(/const conversation = oldMessagesHref\(frame\.prefix, address\)\s*if \(conversation\) \{\s*handled\.current = id\s*router\.replace\(conversation\)/)
    expect(page).not.toContain("frame.ask({ type: 'Invoice'")
  })

  it('a To pay invoice row links its own invoice’s conversation (a deposit request: none; no prefix: none)', () => {
    const invoice = { target: { kind: 'invoice' as const, id: UUID(31) } }
    const deposit = { target: { kind: 'deposit' as const, id: UUID(32) } }
    expect(payAskHref(PREFIX, invoice)).toBe(`/p/BRAND-BETA/open/Invoice/${UUID(31)}?view=conversation`)
    expect(payAskHref(PREFIX, deposit)).toBeNull()
    expect(payAskHref(undefined, invoice)).toBeNull()
  })

  it('a library row of an invoice (a credit note’s too) asks about that invoice; any other record: no such line', () => {
    const credit = libraryRowOf(doc(3, { kind: 'CREDIT_NOTE', group: 'FINANCE', for: { type: 'Invoice', id: UUID(61), label: 'FT-2', order: null } }), 'en', new Set())
    expect(credit.forId).toBe(UUID(61))
    expect(rowAskHref(PREFIX, credit)).toBe(`/p/BRAND-BETA/open/Invoice/${UUID(61)}?view=conversation`)
    expect(rowAskHref(PREFIX, libraryRowOf(doc(4), 'en', new Set()))).toBeNull()
    expect(rowAskHref(PREFIX, libraryRowOf(doc(5, { for: null }), 'en', new Set()))).toBeNull()
    expect(readFileSync(new URL('./view/Library.tsx', import.meta.url), 'utf8')).toContain("...(ask ? [{ id: 'ask', label: t('row.askInvoice'), href: ask }] : [])")
  })

  it('the links carry only the row’s own invoice id (the page reads it through the partner view: another customer’s is “not found”)', () => {
    const href = payAskHref(PREFIX, { target: { kind: 'invoice', id: UUID(40) } })!
    expect(href.match(/[0-9a-f-]{36}/g)).toEqual([UUID(40)])
  })

  it('the new words exist in both languages', () => {
    for (const locale of ['it', 'en'] as const) {
      const words = CATALOGUE[locale]['portal-documents'] ?? {}
      for (const key of ['desk.ask', 'row.askInvoice']) expect(words[key], `${locale} ${key}`).toBeTruthy()
    }
  })
})
// ---- end B-TH-276
