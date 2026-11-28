import { defineDesignScreen } from '../../../lib/design/design-screen'
import type { Locale } from '../../../lib/i18n/locales'
import { at, orderingWords, PAST_ORDERS, shellOf, styleDetail, TODAY } from './design-data'

import { OrderingCase, type OrderingCaseBuilder } from './view/OrderingCase'
import type { ReorderModel } from './view/ReorderPanel' // owb-po-f1c: the reorder panel's model (the window draws it)
// B-TH-220: New order as an e-mail, read by Brand Beta (brand B), the made-up reader of every wall scan.
import { CATALOGUE, createTranslator } from '../../../lib/i18n/messages'
import { COMPOSE_NS, EMPTY_COMPOSE, problemsOf, sendHeld as composeHeld, type ComposeDraft } from '../../../lib/request-compose/model'
import type { RequestComposeModel } from '../../../lib/request-compose/view/RequestCompose'
import type { ComposeFilesModel } from '../../../lib/request-compose/view/ComposeFiles' // B-TH-282
import type { HeldFile } from '../../../lib/request-compose/files' // B-TH-282
import { BRAND_BETA } from '../../../lib/testing/two-brands'
import { at as requestAt, betaShellOf, PREFIX as BETA, REQUESTS, requestView } from '../requests/design-data'
import { requestBandOf } from './band'
import { goesToOf, openItems } from './request-model'
// B-TH-304: the catalogue door, open again, read by Brand Beta (the customer's own order numbers, never the office's series).
import type { RequestPageModel } from './view/RequestPageView'

/**
 * SCR-185 › New order & reorder (design portal.customer.neworder: sec:start, sec:order-head, sec:lines, sec:reorder,
 * sec:upload, sec:summary, sec:sent; pop:style-picker, pop:new-address, pop:discard; tab:template (the band's ⋯ and the
 * upload's link), tab:style-sheet (case `style-sheet`); B-W2b-194), MADE-UP data only: the three ways in with and without
 * drafts, a draft with its lines and summary, its problems, prices that changed, a role without prices, the reorder of a
 * past order with every difference, the sheet's dry run, the pop-ups, the request sent, a request no longer a draft, a
 * draft gone, loading, a failed read, no connection, an office preview, and the page for a person without it.
 */

// ---- B-TH-304 (moved by owb-po-f1c): Brand Beta's catalogue door data — its PO and its own order numbers (the office's SO-… is in the
// data, never drawn). The New order PAGE form is gone (owb-po3: the New order window); the reorder panel still reads these.
export const BETA_PAST = PAST_ORDERS.map((row, index) => ({ ...row, customerRef: index === 0 ? BRAND_BETA.customerRef : row.customerRef && `BETA-PO-${4410 - index}` }))

/** The reorder panel as the New order window draws it (past orders, or one past order's lines). */
export const reorderModel = (over: Partial<ReorderModel> = {}): ReorderModel => ({
  q: '',
  currency: 'EUR',
  orders: { state: 'ready', rows: PAST_ORDERS },
  order: null,
  selected: [],
  colours: {},
  busy: false,
  writeHeld: null,
  ...over,
})

// ── B-TH-220: New order as an e-mail ─────────────────────────────────────────────────────────────────────────────────
const composeWords = (locale: Locale) => createTranslator(locale, CATALOGUE[locale][COMPOSE_NS] ?? {})
const time = (locale: Locale, hours: number) => new Intl.DateTimeFormat(locale === 'it' ? 'it-IT' : 'en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(requestAt(hours)))
const TYPED: ComposeDraft = { ...EMPTY_COMPOSE, subject: 'Rain jackets like last spring, 40 pieces', message: `Hello,\n${BRAND_BETA.message}\nWe would like 40 rain jackets like last spring: same colours, sizes S to XXL.\nThank you,\n${BRAND_BETA.portalPerson.name}` }
const CHOICES = [
  { id: 'b2b2b2b2-0000-4000-8000-000000000981', label: `Lager, ${BRAND_BETA.address.line1}, ${BRAND_BETA.address.postalCode} ${BRAND_BETA.address.city}`, waiting: false, isDefault: true },
  { id: 'b2b2b2b2-0000-4000-8000-000000000982', label: 'Shop, Betaweg 5, 10117 Berlin', waiting: true, isDefault: false },
]

type ComposeOver = Partial<RequestComposeModel> & { facts?: { preview?: boolean; offline?: boolean; sending?: boolean; closed?: boolean }; showAll?: boolean }

function composeOf(locale: Locale, over: ComposeOver = {}): RequestComposeModel {
  const t = orderingWords(locale).t
  const tc = composeWords(locale)
  const { facts, showAll, ...rest } = over
  const draft = rest.draft ?? EMPTY_COMPOSE
  const held = composeHeld(draft, TODAY, { preview: false, offline: false, sending: false, closed: false, ...facts })
  return {
    goesTo: goesToOf('Pelletteria Esempio', t),
    draft,
    today: TODAY,
    problems: showAll ? problemsOf(draft, TODAY) : {},
    shipTo: { state: 'ready', choices: CHOICES },
    detailsOpen: false,
    kept: { state: 'none' },
    offline: false,
    readOnly: false,
    sending: false,
    sendHeld: held ? tc(held) : null,
    failed: null,
    same: null,
    filesHeld: tc('files.closed'),
    notice: null,
    ...rest,
  }
}

function requestPage(phase: RequestPageModel['phase'], build: (locale: Locale) => Omit<Partial<RequestPageModel>, 'compose'> & { compose?: ComposeOver } = () => ({})): OrderingCaseBuilder {
  return (locale) => {
    const words = orderingWords(locale)
    const { compose, ...over } = build(locale)
    const view: RequestPageModel = {
      phase,
      prefix: BETA,
      closedWords: null,
      admins: [BRAND_BETA.portalPerson.name],
      openCheckFailed: false,
      compose: phase === 'compose' ? composeOf(locale, compose) : null,
      aside: { open: { state: 'ready', items: openItems(REQUESTS, BETA, locale, (iso) => new Intl.DateTimeFormat(locale === 'it' ? 'it-IT' : 'en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(iso))) }, allHref: `${BETA}/orders?chip=REQUESTED`, returnsHref: `${BETA}/returns` /* B-TH-304 */ },
      receipt: null,
      discardOpen: false,
      ...over,
    }
    const sent = view.receipt ? requestView('SENT') : null
    const band = requestBandOf({ words, phase: view.phase, state: sent ? { label: sent.state.words[locale], code: sent.state.code } : null, customerRef: view.receipt?.customerRef ?? null })
    return { shell: betaShellOf(locale, band, '/orders/new'), body: { kind: 'request', model: view } }
  }
}

const RECEIPT = (locale: Locale): NonNullable<RequestPageModel['receipt']> => ({
  seq: 7,
  subject: TYPED.subject,
  message: TYPED.message,
  customerRef: BRAND_BETA.customerRef,
  wantedDate: dayOf(40),
  shipTo: CHOICES[0]!.label,
  at: new Intl.DateTimeFormat(locale === 'it' ? 'it-IT' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Rome' }).format(new Date(requestAt(0))),
  requestHref: `${BETA}/orders/requests/b2b2b2b2-0000-4000-8000-000000000901`,
})
const dayOf = (days: number) => requestAt(days * 24).slice(0, 10)

// ---- B-TH-282: the customer's files on New order (made up, Brand Beta): held until Send, then how they went on the receipt.
const heldFile = (n: number, over: Partial<HeldFile>): HeldFile => ({ key: `n${n}`, name: `file-${n}.pdf`, sizeBytes: 240_000, contentType: 'application/pdf', kind: 'ATTACHMENT', sheet: false, design: false, problem: null, state: 'held', ...over })
const HELD: readonly HeldFile[] = [
  heldFile(1, { name: 'Measurements Berta B.pdf', sheet: true }),
  heldFile(2, { name: 'Jacket front.jpg', contentType: 'image/jpeg', kind: 'PHOTO', sizeBytes: 3_200_000 }),
  heldFile(3, { name: 'Logo Beta.ai', contentType: 'application/illustrator', design: true }),
  heldFile(4, { name: 'Logo.svg', contentType: 'image/svg+xml', problem: { key: 'files.problem.page' } }),
]
const AFTER: readonly HeldFile[] = [
  { ...HELD[0]!, state: 'sent', fileId: 'f1', uploaded: true },
  { ...HELD[1]!, state: 'scanning', fileId: 'f2', uploaded: true },
  { ...HELD[2]!, state: 'failed', failure: 'This already holds 50 of your files: write to us in the messages for the rest.' },
]
const filesArea = (over: Partial<ComposeFilesModel> = {}): ComposeFilesModel => ({ open: true, closedWords: null, held: HELD, leftOut: 0, when: 'hold', readOnly: false, heldReason: null, ...over })
// ---- end B-TH-282

/** SCR-185's New order as an e-mail (B-TH-220): every state of picture 18 and the receipt of picture 19. */
export const REQUEST_CASES = [
  { id: 'th-220-compose', label: 'New order as an e-mail — empty', model: requestPage('compose'), note: 'One fixed line “Goes to: Sales at Pelletteria Esempio” (no To field: the session is one company). Subject optional, the message in their own words, files held with the API’s own sentence, “Add details (optional)” folded, Send at the foot. From 1280 px: Your open requests (true states, own numbers) and the pointer to returns.' },
  { id: 'th-220-typed', label: 'Typed: the draft kept on this device', model: requestPage('compose', (locale) => ({ compose: { draft: { ...TYPED, customerRef: BRAND_BETA.customerRef, wantedDate: dayOf(40), shipToAddressId: CHOICES[0]!.id }, kept: { state: 'kept', at: time(locale, 0) } } })), note: '“Draft kept on this device · 10:42”; the folded details say what is in them.' },
  { id: 'th-220-details', label: 'Add details open: a new address waits for our check', model: requestPage('compose', (locale) => ({ compose: { draft: { ...TYPED, customerRef: BRAND_BETA.customerRef, wantedDate: dayOf(40), shipToAddressId: CHOICES[1]!.id }, detailsOpen: true, kept: { state: 'kept', at: time(locale, 0) } } })), note: 'Nothing in the fold is needed to send. Their PO, the day wanted (today or later), one of their own delivery addresses.' },
  { id: 'th-220-problems', label: 'Send held: nothing written, a day in the past', model: requestPage('compose', () => ({ compose: { draft: { ...EMPTY_COMPOSE, wantedDate: '2020-01-10' }, detailsOpen: true, showAll: true } })), note: 'Held before Send with the reason; the field says what is wrong.' },
  { id: 'th-220-long', label: 'A long message: the counter near the end', model: requestPage('compose', () => ({ compose: { draft: { ...TYPED, message: `${TYPED.message}\n${'Detail of the order. '.repeat(880)}` } } })), note: 'The counter shows from 90 % of 20 000 characters; over it Send holds.' },
  { id: 'th-220-carried', label: 'A style from the catalogue carried into the message', model: requestPage('compose', (locale) => ({ compose: { draft: { ...EMPTY_COMPOSE, subject: 'BX-200 Rain jacket Beta', message: '- BX-200 · Rain jacket Beta: ' }, notice: orderingWords(locale).t('request.styleNotice', { count: 1 }) } })), note: 'While the catalogue door is closed (B-TH-304), “Add to order” starts a request about the style; nothing is ordered until Send.' },
  { id: 'th-220-same', label: 'The same words sent ten minutes ago', model: requestPage('compose', (locale) => ({ compose: { draft: TYPED, same: { at: time(locale, -0.1), yours: locale === 'it' ? 'La vostra richiesta 7' : 'Your request 7' } } })), note: 'Asked first, never sent twice by accident (and one Idempotency-Key per content: a double click is one request).' },
  { id: 'th-220-failed', label: 'Not sent: no connection', model: requestPage('compose', (locale) => ({ compose: { draft: TYPED, failed: orderingWords(locale).t('request.failed.unavailable') } })) },
  { id: 'th-220-offline', label: 'Offline', model: requestPage('compose', () => ({ compose: { draft: TYPED, offline: true, facts: { offline: true } } })), note: 'Send holds “You are offline: your text stays here”; the text stays on this device.' },
  { id: 'th-220-preview', label: 'An office preview (read only)', model: requestPage('compose', () => ({ compose: { draft: TYPED, readOnly: true, facts: { preview: true } } })) },
  { id: 'th-220-closed', label: 'Held before typing: no request numbering for the company', model: requestPage('closed', () => ({ closedWords: 'Orders by portal are not open yet for Pelletteria Esempio — please write to your contact.' })), note: 'The API’s own words (B-TH-012); the admins get the alert REQUEST_NUMBERING_MISSING.' },
  { id: 'th-220-no-right', label: 'A colleague who may not order', model: requestPage('noRight'), note: 'Who can give the right; no dead button.' },
  { id: 'th-220-no-right-alone', label: 'Nobody to ask in the company', model: requestPage('noRight', () => ({ admins: [] })), note: '“Ask us to add a buyer” with Ask a question.' },
  { id: 'th-220-check-failed', label: 'Could not check whether orders are open', model: requestPage('compose', () => ({ openCheckFailed: true })) },
  { id: 'th-220-receipt', label: 'The receipt: “Received — your request 7.”', model: requestPage('sent', (locale) => ({ receipt: RECEIPT(locale) })), note: 'The customer’s own number (never INQ-…), what was sent, Open the request, New order; no answer-time promise; a copy by e-mail is not claimed as delivered.' },
  { id: 'th-220-loading', label: 'Loading', model: requestPage('loading') },
  // ---- B-TH-282
  { id: 'th-282-files', label: 'Files held until Send: a measurement sheet ticked, a photo, a design file, a refused SVG', model: requestPage('compose', () => ({ compose: { draft: TYPED }, files: filesArea() })), note: 'Drop, paste or browse; a PDF or a photo may be ticked “This is a measurement sheet” (body data); Illustrator, EPS, Photoshop and ZIP are kept as they are, download only; SVG is refused naming the way out. They go right after Send, through the virus scan.' },
  { id: 'th-282-files-closed', label: 'Files closed until the virus scanner runs (production)', model: requestPage('compose', () => ({ compose: { draft: TYPED }, files: filesArea({ open: false, held: [], closedWords: 'Uploads from outside are closed for now: the virus scanner is not running here yet. Please send the file to your contact by e-mail.' }) })), note: 'The API’s own sentence; the area takes nothing; the request still goes (B-TH-086 opens it with ClamAV).' },
  { id: 'th-282-receipt-files', label: 'The receipt: how the files went — sent, held for the scan, one to retry', model: requestPage('sent', (locale) => ({ receipt: RECEIPT(locale), receiptFiles: { held: AFTER, openHref: `${BETA}/orders/requests/b2b2b2b2-0000-4000-8000-000000000901` } })), note: '“1 file sent · 1 held for the virus scan · 1 file did not go” with Retry and Open the request; the request itself is made.' },
  // ---- end B-TH-282
  // ---- B-TH-287 (P-CUS-NEW.message-F02): the draft on the server.
  { id: 'th9-287-saved', label: 'Draft saved on the server', model: requestPage('compose', (locale) => ({ compose: { draft: TYPED, kept: { state: 'saved', at: time(locale, 0) } } })), note: '“Draft saved 10:42”: kept on the server for this person, so it is there on another computer too. Sending clears it.' },
  { id: 'th9-287-replaced', label: 'Two tabs: the newest wins, said', model: requestPage('compose', (locale) => ({ compose: { draft: TYPED, kept: { state: 'saved', at: time(locale, 0), replaced: true } } })), note: 'Another tab or computer had saved a newer draft: this one replaced it, and the line says so.' },
  { id: 'th9-287-not-saved', label: 'Not saved · Retry (the text stays on this device)', model: requestPage('compose', () => ({ compose: { draft: TYPED, kept: { state: 'notSaved', device: true } } })), note: 'The save failed: “Not saved — your text stays on this device · Retry”. Never a “saved” that was not.' },
  // ---- end B-TH-287
] as const

export const designScreen = defineDesignScreen<OrderingCaseBuilder>({
  screen: 'SCR-185',
  title: 'New order as an e-mail (B-TH-220); below, the catalogue door’s New order & reorder (closed until B-TH-304)',
  view: OrderingCase,
  cases: [
    ...REQUEST_CASES,
    {
      id: 'style-sheet',
      label: 'tab:style-sheet — the style sheet in its own tab',
      model: (locale) => ({ shell: shellOf(locale, { title: orderingWords(locale).t('sheet.title', { code: 'JKT-100' }) }, '/catalogue'), body: { kind: 'sheet', model: { state: 'ready', detail: styleDetail(), partyName: 'Brand Alpha S.r.l.', printedAt: at(0) } } }),
      note: 'To read beside the draft, or Print or save as PDF.',
    },
    {
      id: 'no-access',
      label: 'Not part of the person’s access',
      model: (locale) => ({ shell: shellOf(locale, { title: orderingWords(locale).t('band.title') }, '/orders/new'), body: { kind: 'noAccess', admins: ['Paolo Esempio'] } }),
      note: 'A colleague who may not order (a typed or old address): who to ask, and Home. Not in the navigation (fails closed).',
    },
  ],
})
