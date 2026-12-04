import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CUSTOMER_STATUS_WORDS } from '@nexus/factory-domain/sales/portal-orders/status'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { OrderFilesBody } from '../../../lib/record-thread/files-view/view/FilesView'
import { orderSectionsOf, portalFilesRead } from '../../../lib/record-thread/files-view/model'
import { ddmmOf } from '../../../lib/record-thread/files-view/day' // owr-s2-36
import { scanText } from '../../../lib/testing/brand-scan'
import { BRAND_BETA } from '../../../lib/testing/two-brands'
import { orderRecordSchema, type PortalFileAsk } from './api'
import type { OrderBookModel } from './book-doors'
import { MARCO } from '../book/fixtures'
import { orderRecord, orderWords, PREFIX, productionReadOf, requestsOf, withoutPrices, withMockups } from './design-data'
import { withGroupWords } from './files-tab'
import { orderBandOf } from './band'
import { overviewOf } from './overview/model'
import { linesAnswerOf } from './overview/look'
import { waitingHrefOf } from '../production/model'
import { askStoriesOf, AsksChangesBody } from './view/AsksChangesWindow'
import { ChangeLog } from '../../../lib/change-log/view/ChangeLog'
import { rowKindOf, withStories, type LogRow } from '../../../lib/change-log/model'
import type { OrderRecordViewModel } from './view/OrderRecordView'
import { OverviewTab, waitRowsOf } from './view/OverviewTab'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

/**
 * owr-s2-28 (look round 3, LF2/look/S2.md § "Real-side round 3" › Batch C + the re-check on 4b70be85c2) — the portal order page and the
 * New order window as the prototype draws them (P/files.js FILE_GROUPS, P/rec.js waitingOf / waitingGroups / changesWindow /
 * agreementOf, P/portal.js composeWin). Made-up data only. Written, run through heavy.sh with the touched folders.
 */

// ── M-40 Files: the deposit invoice is no shipment ─────────────────────────────────────────────────────────────────────────────────
describe('M-40 Files — an invoice of the order sits in "Invoices & credit notes", never under "Shipments" (P/files.js FILE_GROUPS money)', () => {
  const file = (id: string, name: string, documentKind: string | null, documentWords: { it: string; en: string } | null, from: { type: string; id: string; label: string | null }) => ({
    id,
    name,
    kind: 'DOCUMENT',
    category: null,
    documentKind,
    documentWords,
    contentType: name.endsWith('.xml') ? 'application/xml' : 'application/pdf',
    sizeBytes: 4096,
    versionNo: 1,
    at: '2026-10-29T10:00:00Z',
    from,
    line: null,
  })
  // The server's read after owr-s2-28: FINANCE entries in their own group (the order is what an invoice is for: `from.type` SalesOrder).
  const READ = {
    order: { id: 'o-alpha' },
    groups: [
      { key: 'ORDER', words: { en: 'Order & thread', it: 'Ordine e conversazione' }, files: [file('f1', 'Sizes-order-7.xlsx', null, null, { type: 'SalesOrder', id: 'o-alpha', label: '#7' })] },
      { key: 'SHIPMENTS', words: { en: 'Shipments', it: 'Spedizioni' }, files: [file('f2', 'DDT-2026-0144.pdf', 'DDT', { en: 'Delivery note (DDT)', it: 'DDT' }, { type: 'Shipment', id: 's1', label: null })] },
      { key: 'INVOICES', words: { en: 'Invoices & credit notes', it: 'Fatture e note di credito' }, files: [file('f3', 'IT00000000001_00001.xml', 'DEPOSIT_INVOICE', { en: 'Deposit invoice', it: 'Fattura di acconto' }, { type: 'SalesOrder', id: 'o-alpha', label: '#7' })] },
      { key: 'RETURNS', words: { en: 'Returns & complaints', it: 'Resi e reclami' }, files: [] },
    ],
    total: 3,
  }
  const read = portalFilesRead(READ, 'Your order 7')

  it('the sections: Your order · Shipments · Invoices & credit notes — the deposit invoice in the last, the DDT alone under Shipments', () => {
    const sections = orderSectionsOf(read, 'customer')
    expect(sections.map((section) => section.key)).toEqual(['ORDER', 'SHIPMENTS', 'INVOICES'])
    expect(sections.find((section) => section.key === 'SHIPMENTS')!.blocks.flatMap((block) => block.files).map((one) => one.id)).toEqual(['f2'])
    expect(sections.find((section) => section.key === 'INVOICES')!.blocks.flatMap((block) => block.files).map((one) => one.id)).toEqual(['f3'])
    // The web's own words for both (OWN_WORDS_GROUPS), never the read's.
    expect(sections.find((section) => section.key === 'INVOICES')!.words).toBeNull()
  })

  it('drawn in both languages: the group heads in the design’s words, the invoice under its own head', () => {
    for (const locale of ['en', 'it'] as const) {
      const named = withGroupWords(read, (key) => (key === 'ORDER' ? (locale === 'en' ? 'Your order' : 'Il vostro ordine') : key))
      const html = render(createElement(OrderFilesBody, { model: { read: named, problem: null, selected: [], canShare: false, face: 'customer' }, party: null, actions: {} }), locale)
      const text = textOf(html)
      const shipments = text.indexOf(locale === 'en' ? 'Shipments' : 'Spedizioni')
      const invoices = text.indexOf(locale === 'en' ? 'Invoices & credit notes' : 'Fatture e note di credito')
      expect(shipments, 'Shipments head').toBeGreaterThan(-1)
      expect(invoices, 'Invoices head').toBeGreaterThan(shipments)
      // The invoice comes after its own head, the DDT before it.
      expect(text.indexOf('IT00000000001_00001.xml')).toBeGreaterThan(invoices)
      expect(text.indexOf('DDT-2026-0144.pdf')).toBeGreaterThan(shipments)
      expect(text.indexOf('DDT-2026-0144.pdf')).toBeLessThan(invoices)
      expect(text).not.toContain(locale === 'en' ? 'Shipments & invoices' : 'Spedizioni e fatture')
    }
  })
})

// ── S2-7 + M-7 Waiting: ONE row per thing, in the design's words (P/rec.js waitingOf ptext, waitingGroups 'portal') ───────────────────
const ask = (over: Partial<PortalFileAsk>): PortalFileAsk => ({ id: 'ask-1', from: 'FACTORY', words: { en: 'Upload the document we asked for on #11', it: 'Carica il documento richiesto per #11' }, dueOn: null, lateDays: 0, state: 'OPEN', ...over })
const OPEN_DEPOSIT = { id: '0190f0e2-1910-7000-8000-000000000302', kind: 'ACCONTO', status: 'OPEN', amount: 56700, currency: 'EUR', dueDate: '2026-12-03', paidAt: null, paidAmount: 0 }
function modelOf(record = orderRecord({ status: 'IN_PRODUCTION', words: CUSTOMER_STATUS_WORDS.IN_PRODUCTION }), over: Partial<OrderRecordViewModel> = {}, asks: readonly PortalFileAsk[] = []): OrderRecordViewModel {
  return {
    state: 'ready',
    record: withMockups(record), // owr-s1-p3: lines with their mockup — these tests are about the other rows (line-waits: its own test)
    tab: 'overview',
    prefix: PREFIX,
    offlineSince: null,
    notice: null,
    revision: { state: 'ready', page: null },
    reconfirmHeld: null,
    progress: { state: 'hidden', read: null },
    requests: { state: 'ready', items: [] },
    withdrawHeld: null,
    changeHeld: null,
    pay: {},
    fileHeld: null,
    openLine: null,
    copied: null,
    dialog: null,
    production: { state: 'ready', read: productionReadOf({ gates: null }) },
    waitingHref: waitingHrefOf(PREFIX),
    files: { read: null, problem: null, selected: [], canShare: false, face: 'customer', notFound: false, portal: { asks, may: null } },
    ...over,
  } as unknown as OrderRecordViewModel
}
const rowsOf = (model: OrderRecordViewModel, locale: 'en' | 'it' = 'en') => {
  const words = orderWords(locale)
  return waitRowsOf(model, overviewOf({ ...model, record: model.record!, words }).where.strips, words)
}

describe('S2-7 / M-7 — Waiting: the design’s rows per thing, never ONE generic "We are waiting for you on this order"', () => {
  it('an open deposit (price holder): "The deposit is open · Open Money" — and the generic row goes', () => {
    const record = orderRecord({ status: 'IN_PRODUCTION', words: CUSTOMER_STATUS_WORDS.IN_PRODUCTION }, { deposits: [OPEN_DEPOSIT] })
    const { you } = rowsOf(modelOf(record))
    expect(you.map((row) => row.text)).toEqual(['The deposit is open'])
    expect(you[0]!.door).toEqual({ kind: 'link', words: 'Open Money', href: `${PREFIX}/orders/${record.order.id}?tab=money` })
    // Part paid: its own words. owr-s2-31 (look round 5 M-47, moved on purpose; P/rec.js waitingOf): its door is "Open Money" too, also where
    // the page can take the payment (the online "Pay the deposit" stays in the band's menu).
    const part = rowsOf(modelOf(orderRecord({ status: 'IN_PRODUCTION', words: CUSTOMER_STATUS_WORDS.IN_PRODUCTION }, { deposits: [{ ...OPEN_DEPOSIT, paidAmount: 10000 }] }), { pay: { [OPEN_DEPOSIT.id]: { held: null } } as unknown as OrderRecordViewModel['pay'] }))
    expect(part.you[0]!.text).toBe('The deposit is part paid')
    expect(part.you[0]!.door).toMatchObject({ kind: 'link', words: 'Open Money' })
    // No price right: no money row at all (the design's `seesMoney() ? … : null`); owr-s2-31: and no generic row in its place.
    expect(rowsOf(modelOf(withoutPrices(record))).you.map((row) => row.id)).toEqual([])
  })

  it('the files: the factory’s open ask (you), your own ask that arrived (you), your own open ask (the factory) — each "Open Files"', () => {
    const asks = [ask({}), ask({ id: 'ask-2', from: 'YOU', words: { en: 'Logo as a vector file', it: 'Logo in vettoriale' }, state: 'ARRIVED' }), ask({ id: 'ask-3', from: 'YOU', words: { en: 'Photos of the finished suit', it: 'Foto della tuta finita' } })]
    const { you, factory } = rowsOf(modelOf(undefined, {}, asks))
    expect(you.map((row) => row.text)).toEqual(['The factory asks you for a file', 'The factory sent your file: check it (Logo as a vector file)'])
    expect(factory.map((row) => row.text)).toContain('You asked the factory for a file: Photos of the finished suit')
    for (const row of [...you, ...factory.filter((one) => one.id.startsWith('file-'))]) expect(row.door).toMatchObject({ kind: 'link', words: 'Open Files', href: expect.stringContaining('tab=files') })
    const it = rowsOf(modelOf(undefined, {}, asks), 'it')
    expect(it.you[1]!.text).toBe('La fabbrica ha inviato il vostro file: controllatelo (Logo in vettoriale)')
  })

  it('the design waits (Look at the design), the changed order to accept (Accept the new order); the designer’s help and a sent order on the factory', () => {
    const design = rowsOf(modelOf(orderRecord({ status: 'CONFIRMED', words: CUSTOMER_STATUS_WORDS.CONFIRMED, design: 'WAITING_YOU' }), { production: { state: 'hidden', read: null } }))
    expect(design.you[0]).toMatchObject({ text: 'The design waits for your approval', door: { kind: 'link', words: 'Look at the design', href: waitingHrefOf(PREFIX) } })
    const help = rowsOf(modelOf(orderRecord({ status: 'REQUESTED', words: CUSTOMER_STATUS_WORDS.REQUESTED, design: 'HELP' }), { production: { state: 'hidden', read: null } }))
    expect(help.factory.map((row) => row.text)).toEqual(['The factory reads your order and confirms it', 'The factory designer works on your graphics'])
    expect(help.you).toEqual([])
  })

  // owr-s2-31 (look round 5 M-40, moved on purpose; P/rec.js waitingOf: a row always names its thing): the generic row goes — the frame's
  // open tasks of the order say what (order-page-owr31's tests); with none, no row.
  it('the production read waits on you and no read says what: no generic row; an approval says what', () => {
    expect(rowsOf(modelOf()).you.map((row) => row.text)).toEqual([])
    const approval = rowsOf(modelOf(undefined, { production: { state: 'ready', read: productionReadOf() } }))
    expect(approval.you.map((row) => row.text)).toEqual(['Black leather swatch waits for your answer'])
  })

  it('drawn on Overview › Asks & changes and in the window: Waiting on you, "your turn", the design’s words and doors; no series, no Beta', () => {
    const record = orderRecord({ status: 'IN_PRODUCTION', words: CUSTOMER_STATUS_WORDS.IN_PRODUCTION }, { deposits: [OPEN_DEPOSIT] })
    const model = modelOf(record, {}, [ask({})])
    const html = render(createElement(OverviewTab, { model, record, actions: {} }))
    const text = textOf(html)
    for (const words of ['Asks & changes', 'Waiting on you', 'The factory asks you for a file', 'The deposit is open', 'your turn', 'Open Files', 'Open Money']) expect(text, words).toContain(words)
    expect(text).not.toContain('We are waiting for you on this order')
    expect(text).not.toContain('See what waits for you')
    expect(html).not.toMatch(/\b(SO|RQ|SH)-\d/)
    expect(scanText(html, BRAND_BETA)).toEqual([])
    const words = orderWords('en')
    const rows = waitRowsOf(model, overviewOf({ ...model, record, words }).where.strips, words)
    const window = textOf(render(createElement(AsksChangesBody, { model: { open: true, title: 'Your order 11', record, ...rows, requests: null, items: [], log: null, ask: true } })))
    expect(window).toContain('The deposit is open')
    expect(window).not.toContain('We are waiting for you on this order')
    expect(textOf(render(createElement(OverviewTab, { model, record, actions: {} }), 'it'))).toContain("L'acconto è aperto")
  })

  it('every new word in en AND it', () => {
    for (const key of ['accept', 'fileAsked', 'fileSent', 'fileAskedFactory', 'deposit', 'depositPart', 'reads', 'designHelp', 'openFiles', 'openMoney']) {
      expect(CATALOGUE.en['portal-orders']![`look.asks.${key}`], key).toBeTruthy()
      expect(CATALOGUE.it['portal-orders']![`look.asks.${key}`], key).toBeTruthy()
    }
  })
})

// ── M-7 "Asks & changes": 760 wide, Close filled, the factory's confirmation by ONE name ──────────────────────────────────────────────
describe('M-7 — the window: the design’s 760, "Close" its ONE filled act, "The factory’s confirmation · The factory · <day>"', () => {
  it('the window names the design width and gives Close as the act with no second way out (owr-b-18 18.3)', () => {
    const view = read('./view/AsksChangesWindow.tsx')
    // owr-s2-31 (look round 5 M-7, moved on purpose): "Ask for a change…" right beside Close (`before`), never at the foot's left edge.
    expect(view).toContain('size="xl" width={760} before={ask} act={{ words: t(\'dialog.close\'), onAct: onClose }} leave={false}>')
  })

  it('the confirmation row says the factory and the day it confirmed', () => {
    const record = orderRecord({ status: 'CONFIRMED', words: CUSTOMER_STATUS_WORDS.CONFIRMED })
    const confirmedOn = record.milestones.find((step) => step.key === 'CONFIRMED')?.date ?? record.order.orderDate
    const text = textOf(render(createElement(AsksChangesBody, { model: { open: true, title: 'Your order 11', record, you: [], factory: [], requests: null, items: [], log: null, ask: true } })))
    // owr-s2-36 (pin moved, look round 6 M-7; P/core.js:343 fmtT): the design's dd/mm — the day only (the read has no time of day).
    expect(text).toContain(`The factory’s confirmation The factory · ${ddmmOf(confirmedOn.slice(0, 10), 'en')}`)
    expect(CATALOGUE.it['portal-order-page']!['changes.agree.byFactory']).toBe('La fabbrica · {date}')
  })
})

// ── the windows at the design's widths (P/v2.css:852 `.modal.paymodal{--mw:520px}`) and the empty date words ──────────────────────────
describe('S2-6 · S2-8 · C-P7 · M-53 — the portal order page’s small windows at 520; an empty date says "dd/mm/yyyy"', () => {
  it('Ask for a change, Report a complaint, I paid, Add a file, Ask the factory for a file, Ask again: width 520', () => {
    expect(read('./view/AskChangeWindow.tsx')).toContain('size="md" width={520')
    expect(read('../../../lib/order-claim/view/ClaimWindow.tsx')).toContain('width={520}') // owr-s2-33: the ONE window of both doors
    expect(read('./view/MoneyTab.tsx')).toContain('width={520}')
    expect(read('./view/DocumentsTab.tsx').match(/size="md" width=\{520\}>/g)).toHaveLength(3)
  })

  it('the due day and "Wanted for" show the design’s empty date words in both languages', () => {
    expect(read('./view/DocumentsTab.tsx')).toContain("placeholder={page('filesTab.ask.duePh')}")
    expect(read('../../../lib/order-draft/view/DraftWindow.tsx')).toContain("placeholder={t('window.wantedPh')")
    expect(CATALOGUE.en['portal-order-page']!['filesTab.ask.duePh']).toBe('dd/mm/yyyy')
    expect(CATALOGUE.it['portal-order-page']!['filesTab.ask.duePh']).toBe('gg/mm/aaaa')
    expect(CATALOGUE.en['order-draft']!['window.wantedPh']).toBe('dd/mm/yyyy')
    expect(CATALOGUE.it['order-draft']!['window.wantedPh']).toBe('gg/mm/aaaa')
  })
})

// ── S2-5 the New order window: the side panel is a column on the window's edge (P/v2.css:1253-1255, :1269, :1276) ────────────────────
describe('S2-5 — the New order side panel: a 280 px column on the window’s right edge, one line before it, not a card on the grey', () => {
  const css = read('../../../lib/order-draft/order-draft.css')
  it('the body fills the window edge to edge; the order scrolls on the grey ground; the side is white with one line before it', () => {
    expect(css).toContain('.nds-modal.full.fw-wsh-full > .nds-modal-b:has(> .fw-wsh-body > .fw-odw) { display: flex; flex-direction: column; padding: 0; overflow: hidden; }')
    expect(css).toContain('.fw-odw-main { display: grid; grid-template-columns: minmax(0, 1fr) 17.5rem; gap: 0; align-items: stretch; }')
    expect(css).toContain('.fw-odw-main > .fw-odw-body { overflow-y: auto; padding: var(--nds-space-14) var(--nds-space-16); gap: var(--nds-space-14); background: var(--nds-surface-sunken); }')
    expect(css).toContain('.fw-odw-main > .fw-odw-side { overflow-y: auto; padding: var(--nds-space-14); background: var(--nds-surface); border-inline-start: 1px solid var(--nds-border-subtle); }')
    // The old grey box with its own padding and corners around both columns is gone.
    expect(css).not.toContain('.fw-odw-main { background: var(--nds-surface-sunken); padding: var(--nds-space-12); border-radius: var(--nds-radius-md); }')
  })

  it('under 900 px of room (and on a phone) the panel goes under the order with one line above it — the twins', () => {
    expect(css).toMatch(/@container fwroom \(max-width: 899px\) \{\s*\.fw-wsh-body > \.fw-odw > \.fw-odw-main \{ display: block; overflow-y: auto; \}/)
    expect(css).toMatch(/@media \(max-width: 719px\) \{\s*\.fw-wsh-body > \.fw-odw > \.fw-odw-main \{ display: block; overflow-y: auto; \}/)
    expect(css.match(/border-inline-start: 0; border-top: 1px solid var\(--nds-border-subtle\);/g)).toHaveLength(2)
    // No raw colour in the new rules.
    expect(css.slice(css.indexOf('owr-s2-28 (look round 3 S2-5'))).not.toMatch(/#[0-9a-f]{3,6}\b|rgb\(/i)
  })
})

// ── M-47 at the share level Status: no PROGRESS BY LINE, no steps (P/rec.js:103-104) ───────────────────────────────────────────────────
describe('M-47 — at the share level Status the design draws neither PROGRESS BY LINE nor the steps of Next dates', () => {
  const draw = (level: 'STATUS' | 'PROGRESS' | 'GATES') => {
    const record = orderRecord({ status: 'CONFIRMED', words: CUSTOMER_STATUS_WORDS.CONFIRMED }, { productionLevel: level })
    return render(createElement(OverviewTab, { model: modelOf(record, { production: { state: 'hidden', read: null } }), record, actions: {} }))
  }
  it('Status: neither; Progress: the lines, no steps; Gates & dates: both', () => {
    expect(textOf(draw('STATUS'))).not.toContain('Progress by line')
    expect(draw('STATUS')).not.toContain('aria-label="The steps of the order"')
    expect(textOf(draw('PROGRESS'))).toContain('Progress by line')
    expect(draw('PROGRESS')).not.toContain('aria-label="The steps of the order"')
    expect(textOf(draw('GATES'))).toContain('Progress by line')
    expect(draw('GATES')).toContain('aria-label="The steps of the order"')
  })
})

// ── step 5 · C-P3 "The order as it was written" + a Sent order has no promise yet (P/ui.js orderTextCard, P/rec.js:84 + datesRows) ──────
describe('C-P3 — the order page draws what the customer wrote, and a Sent order says "No promised date yet."', () => {
  const WRITTEN = { subject: 'Look test order', text: 'Four race suits, sizes 50 to 54, black kangaroo.', lines: [{ seq: 1, words: 'Race suit as in the photo' }], files: [{ id: 'f-1', name: 'team-logo.pdf' }] }
  const draw = (record: ReturnType<typeof orderRecord>, over: Partial<OrderRecordViewModel> = {}, locale: 'en' | 'it' = 'en') => textOf(render(createElement(OverviewTab, { model: modelOf(record, { production: { state: 'hidden', read: null }, ...over }), record, actions: {} }), locale))

  it('Sent (REQUESTED) with a promise in the read: Next dates "No promised date yet." · "Set when the order is confirmed"; NEXT STEP "—"', () => {
    const sent = orderRecord({ status: 'REQUESTED', words: CUSTOMER_STATUS_WORDS.REQUESTED, promiseDate: '2031-03-17' })
    const text = draw(sent)
    expect(text).toContain('No promised date yet.')
    expect(text).toContain('Set when the order is confirmed')
    expect(text).not.toContain('Promised for')
    expect(text).not.toContain(orderWords('en').day('2031-03-17'))
    expect(draw(sent, {}, 'it')).toContain('Ancora nessuna data promessa.')
    // Once confirmed the promise is the factory's: drawn as before.
    expect(draw(orderRecord({ status: 'CONFIRMED', words: CUSTOMER_STATUS_WORDS.CONFIRMED, promiseDate: '2031-03-17' }))).toContain(`Promised for ${orderWords('en').day('2031-03-17')}`)
    // The Lines tab's answer says no "promised" either while Sent.
    expect(linesAnswerOf(sent, orderWords('en')).promised).toBeNull()
    expect(linesAnswerOf(orderRecord({ status: 'CONFIRMED', words: CUSTOMER_STATUS_WORDS.CONFIRMED, promiseDate: '2031-03-17' }), orderWords('en')).promised).toBe(orderWords('en').day('2031-03-17'))
  })

  it('the written card after the two columns: its text, the lines in the customer’s words, the files (names only); none without a request', () => {
    const record = orderRecord({ status: 'REQUESTED', words: CUSTOMER_STATUS_WORDS.REQUESTED })
    const text = draw(record, { written: WRITTEN })
    expect(text).toContain('The order as it was written')
    for (const words of [WRITTEN.text, 'Race suit as in the photo', 'team-logo.pdf']) expect(text, words).toContain(words)
    expect(text.indexOf('The order as it was written')).toBeGreaterThan(text.indexOf('Order facts'))
    expect(text.indexOf('The order as it was written')).toBeGreaterThan(text.indexOf('Next dates'))
    expect(draw(record, { written: null })).not.toContain('The order as it was written')
    expect(draw(record, { written: WRITTEN }, 'it')).toContain("L'ordine come è stato scritto")
    // A remake with nothing written still draws it, with "Remake of …" in its head (P/ui.js orderTextCard).
    const remake = orderRecord({ status: 'CONFIRMED', words: CUSTOMER_STATUS_WORDS.CONFIRMED, remakeOf: { id: 'o-old', yourNumber: { seq: 13, words: { en: 'Your order 13', it: 'Il vostro ordine 13' } } } })
    const again = draw(remake, { written: null })
    expect(again).toContain('The order as it was written')
    expect(again).toContain('No text. Only a subject.')
  })

  it('the page reads it from the request the order was confirmed from (the read’s requestId), by the ONE model of both doors', () => {
    const page = read('./OrderPage.tsx')
    expect(page).toContain('const requestId = record?.order.requestId ?? null')
    expect(page).toContain('fetchRequestRecord(api, requestId, controller.signal)')
    expect(page).toContain('.then((answer) => setWritten(textCardOf(answer?.request)))')
    expect(page).toContain('written, // owr-s2-28 step 5 (look C-P3)')
    // The read keeps the field; an older answer without it parses (absent).
    const base = orderRecord()
    expect(orderRecordSchema.parse({ ...base, order: { ...base.order, requestId: 'r-1' } }).order.requestId).toBe('r-1')
    expect(orderRecordSchema.parse(base).order.requestId).toBeUndefined()
  })
})

// ── step 6 · S2-7 Order facts › "For your customer" as the design's own fact (P/crm.js:176-178 orderCustFact, P/v2.css:168 + :824) ──────
describe('S2-7 — "For your customer": its own row under the facts; linked = the name + WhatsApp · e-mail · phone; not linked = the pick', () => {
  const LINKED: OrderBookModel = { state: 'ready', customer: { id: MARCO.id, name: MARCO.name }, full: MARCO, deliver: null, manage: true, choices: null, busy: false, said: null }
  const PICK: OrderBookModel = { state: 'ready', customer: null, deliver: null, manage: true, choices: [{ id: MARCO.id, name: MARCO.name }], busy: false, said: null }
  const draw = (book: OrderBookModel, locale: 'en' | 'it' = 'en') => {
    const record = orderRecord({ status: 'CONFIRMED', words: CUSTOMER_STATUS_WORDS.CONFIRMED })
    return render(createElement(OverviewTab, { model: modelOf(record, { production: { state: 'hidden', read: null }, book }), record, actions: { onBookPick: () => undefined } }), locale)
  }
  const factOf = (html: string) => html.slice(html.indexOf('class="fw-plk-fact"'), html.indexOf('</section>', html.indexOf('class="fw-plk-fact"')))

  it('linked: the label in plain words OUT of the grid, the name as a link, then the three talk links of its main contact (the text ready)', () => {
    const html = draw(LINKED)
    expect(html).not.toMatch(/<dt>For your customer<\/dt>/)
    const fact = factOf(html)
    expect(fact).toContain('<div class="fw-plk-fact-k">For your customer</div>')
    expect(textOf(fact)).toContain('Marco Milano')
    expect(fact).toContain(`href="/p/BRAND-ALPHA/customers/${MARCO.id}"`)
    expect(fact).toMatch(/class="fw-bk-tk is-wa" href="https:\/\/wa\.me\/390005550101\?text=/)
    expect(fact).toMatch(/class="fw-bk-tk is-mail" href="mailto:marco%40example\.com/)
    expect(fact).toContain('class="fw-bk-tk is-tel" href="tel:+390005550101"')
    // The order of the design: name, then WhatsApp, e-mail, phone.
    expect(fact.indexOf('Marco Milano')).toBeLessThan(fact.indexOf('is-wa'))
    expect(fact.indexOf('is-wa')).toBeLessThan(fact.indexOf('is-mail'))
    expect(fact.indexOf('is-mail')).toBeLessThan(fact.indexOf('is-tel'))
    expect(factOf(draw(LINKED, 'it'))).toContain('<div class="fw-plk-fact-k">Per il vostro cliente</div>')
    // An older model without the book's customer: the name alone (no dead link).
    expect(factOf(draw({ ...LINKED, full: null }))).not.toContain('fw-bk-tk')
  })

  it('not linked: the select "Not linked yet…" takes the row (who keeps the book); a reader only: the words', () => {
    const fact = factOf(draw(PICK))
    expect(fact).toContain('<div class="fw-plk-fact-k">For your customer</div>')
    expect(fact).toContain('fw-pord-bookfact is-pick')
    expect(textOf(fact)).toContain('Not linked yet…')
    expect(textOf(factOf(draw({ ...PICK, manage: false })))).toContain('Not linked yet')
    // A shut book: no fact at all.
    expect(draw({ ...PICK, state: 'closed' })).not.toContain('class="fw-plk-fact"')
  })

  it('the book model carries the read customer; the page loads the book’s words; the fact’s look in tokens only', () => {
    expect(read('./book-doors.ts')).toContain('full: value.customer, // owr-s2-28 step 6: the talk links')
    expect(read('./OrderPage.tsx')).toContain("BOOK_NS /* owr-s2-28 step 6: For your customer's talk links (S3's words) */")
    const css = read('./view/sections.css')
    const ours = css.slice(css.indexOf('owr-s2-28 step 6'))
    expect(ours).toContain('.fw-plk-fact-k { color: var(--nds-text-2); font-size: var(--nds-font-size-xs); font-weight: var(--nds-font-weight-semibold); }')
    expect(ours).not.toMatch(/#[0-9a-f]{3,6}\b|rgb\(/i)
  })
})

// ── step 7 · M-7 What changed: the customer's asks are stories, so the kind chips count them (P/rec.js changeStories + storiesTable) ─────
describe('M-7 — What changed: each ask of the customer is ONE story under "Asks"; the chips and "No change of this kind."', () => {
  const [open, refused] = requestsOf()
  const accepted = { ...open!, id: 'ask-accepted', status: 'ACCEPTED' as const, words: { en: 'Accepted', it: 'Accettata' }, askedAt: '2026-11-20T09:00:00Z' }
  const logRow = (id: string, action: string, at: string): LogRow => ({ id, at, who: { face: 'THE_FACTORY', name: null, departmentNo: null }, action, icon: 'git-pull-request', subject: { kind: 'ORDER', label: null }, from: null, to: null, reason: null })

  it('askStoriesOf: one row per ask — "You", its kind in the server’s words, the line and its pieces before → asked, the answer as a chip', () => {
    const [story] = askStoriesOf([open!], 'en')
    expect(story).toMatchObject({ id: `ask:${open!.id}`, at: open!.askedAt, who: { face: 'YOU' }, icon: 'arrow-left-right', subject: { kind: 'LINE', label: '2' }, from: { kind: 'COUNT', n: 6 }, to: { kind: 'COUNT', n: 8 }, reason: null })
    expect(story!.story).toEqual({ what: open!.kindWords.en, answer: { tone: 'warning', words: open!.words.en } })
    expect(askStoriesOf([refused!], 'it')[0]!.story).toEqual({ what: refused!.kindWords.it, answer: { tone: 'danger', words: refused!.words.it } })
    expect(askStoriesOf([accepted], 'en')[0]!.story!.answer!.tone).toBe('success')
    // Never the office's note or answer in a story.
    expect(JSON.stringify(askStoriesOf(requestsOf(), 'en'))).not.toContain('La pelle è già tagliata')
  })

  it('withStories: newest first; the audit’s "Change accepted" line goes once the asks are stories; no stories: the rows as read', () => {
    const rows = [logRow('l1', 'CONFIRMED', '2026-11-18T10:00:00Z'), logRow('l2', 'CHANGE_ACCEPTED', '2026-11-21T10:00:00Z')]
    expect(withStories(rows, [])).toBe(rows)
    const merged = withStories(rows, askStoriesOf([accepted], 'en'))
    expect(merged.map((row) => row.id)).toEqual(['ask:ask-accepted', 'l1'])
    expect(merged.map(rowKindOf)).toEqual(['asks', 'status'])
  })

  it('drawn: the chips All · Asks · Lines · Dates · Design · Status with their counts, the story’s words and chip; a kind with none held', () => {
    const rows = withStories([], askStoriesOf([accepted], 'en'))
    const html = render(createElement(ChangeLog, { model: { rows, status: 'ready', more: 'none', departments: [], kinds: true } }))
    const text = textOf(html)
    for (const words of ['All 1', 'Asks 1', 'Lines 0', 'Dates 0', 'Design 0', 'Status 0', accepted.kindWords.en, 'Accepted', 'You']) expect(text, words).toContain(words)
    expect(text).not.toContain('No change yet.')
    expect(CATALOGUE.en['change-log']!['kind.none']).toBe('No change of this kind.')
    expect(CATALOGUE.it['change-log']!['kind.none']).toBeTruthy()
  })

  it('the window passes the order’s asks to the ONE log', () => {
    const view = read('./view/AsksChangesWindow.tsx')
    expect(view).toContain('const stories = useMemo(() => askStoriesOf(model.items, locale), [model.items, locale]) // owr-s2-28 step 7')
    expect(view).toContain('stories={stories} />')
    expect(read('../../../lib/change-log/OrderChangeLog.tsx')).toContain('const rows = useMemo(() => withStories(state.rows, stories), [state.rows, stories]) // owr-s2-28 step 7')
  })
})

// ── step 8 · the band: "Your order n · subject · state", NO "Your ref." (lead 04, shared-asks 20:04; P/rec.js orderBand ref none) ────────
describe('S2-6 / M-40 — the portal order band holds no "Your ref. X"; their PO stays in Order facts › Your reference', () => {
  it('the order page: no ref in the band; Order facts still says Your reference', () => {
    const record = orderRecord({ status: 'CONFIRMED', words: CUSTOMER_STATUS_WORDS.CONFIRMED, subject: 'Race suits 2027' })
    const band = orderBandOf({ words: orderWords('en'), record, prefix: PREFIX, facts: { ask: { held: null } } })
    expect(band.refs ?? null).toBeNull()
    expect(band.title).toBe('Your order 11 · Race suits 2027')
    expect(JSON.stringify(band, (_key, value) => (typeof value === 'function' ? undefined : value))).not.toContain(record.order.customerRef!)
    const facts = textOf(render(createElement(OverviewTab, { model: modelOf(record, { production: { state: 'hidden', read: null } }), record, actions: {} })))
    expect(facts).toContain(`Your reference ${record.order.customerRef}`)
  })

  it('the Draft/Sent page and its design case: no ref in the band; its Order facts keep "Your reference"', () => {
    const page = read('./RequestOrderPage.tsx')
    expect(page).toContain('          refs: null,\n')
    expect(page).not.toContain('refs: shown.customerRef')
    expect(read('./request/fixtures.ts')).toContain('refs: null, // owr-s2-28 step 8')
    // owr-portal-fb (H7, pin moved: the request draws the confirmed order's Order facts, P/rec.js:145 "Your reference").
    expect(read('./view/RequestTabs.tsx')).toContain("...(frame.customerRef ? [[t('look.facts.yourRef'), frame.customerRef] as const] : []),")
  })
})
