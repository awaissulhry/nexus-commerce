import { createElement } from 'react'
import { failureWords } from '@nexus/factory-domain/payments/online/rules'
import { defineDesignScreen } from '../../../../lib/design/design-screen'
import type { Locale } from '../../../../lib/i18n/locales'
import type { OrderRecord } from '../api'
import { bandProductionOf, orderBandOf, type OrderBandFacts } from '../band'
import { problemChipOf } from '../../production/problem/model' // pp-w2: the design's problem strip
import {
  approvalPage,
  at,
  dayAt,
  mtmRecord,
  NO_WITHDRAWAL_WORDS,
  orderRecord,
  orderWords,
  PREFIX,
  productionReadOf,
  progressRead,
  requestsOf,
  rulesOf,
  shellOf,
  shipmentsRead,
  threadOf,
  withoutPrices,
  words,
} from '../design-data'
import { sampleBoxes } from '../../../../lib/box-receipt/design-data'
import { cancelHeld, EMPTY_CANCEL, recordHref, type CancelDraft, type RecordTab } from '../model'
// B-TH-275: the customer's own reference in the pop-ups; what the order was made from.
import { orderNameOf, orderRefOf, orderTitleOf } from '../model'
import { CUSTOMER_STATUS_WORDS } from '@nexus/factory-domain/sales/portal-orders/status'
import type { ReadingAsk } from '../../../../lib/order-waits/reading'
import { linesHostOf, typedPieces } from '../lines/design-data'
import { PortalLines } from '../lines/PortalLines'
import { CustomerCase, type CustomerCaseBuilder } from '../view/CustomerCase'
import type { PortalFileAsk } from '../api' // owb-po-lm4
import type { FilesActsModel } from '../files-tab' // owb-po-lm4
import { portalFilesRead } from '../../../../lib/record-thread/files-view/model' // owb-po-lm4
import type { AskChangeWindowModel } from '../view/AskChangeWindow'
import type { OrderDialog, OrderRecordActions, OrderRecordViewModel } from '../view/OrderRecordView'
// ---- F-PR-13: the Ask dialog's cases (made-up limits: urgency on; pause, resume, ship what is ready, another sample open)
import type { AskImpact, AskVerdict, ChangeRules } from '../api'
import { askChoicesOf, askHeld, EMPTY_ASK, impactViewOf, type AskDraft, type StepKind } from '../ask-model'
import { askDoorsOf } from '../ask-doors'
import { CATALOGUE, createTranslator } from '../../../../lib/i18n/messages'
import { orderActsOf } from '../acts/model'
import { actMenuItems } from '../acts/view/RowActs'
import { lifeOfStatus } from '../../../../lib/order-cells/model'
// ---- end F-PR-13
// ---- F-CP-148 (the money wall, Owner O4): the customer's own price check on its order, seen as each of its people ----
import type { PortalPriceCheck } from '../price-check'
import type { PriceCheckModel } from '../view/PriceCheck'
import { BOOK_OFF, type OrderBookModel } from '../book-doors' // owr-s2-7 step 1: For your customer
// ---- end F-CP-148
// ---- F-CP-158 (follow-up 12): the price check card's own states and its window; the thread's "Ask the factory designer" box ----
import { priceDraftOf, priceDraftProblems } from '../price-check'
import type { ThreadViewModel } from '../../../shell/view/ThreadView'
// ---- end F-CP-158

/**
 * SCR-184 › one order (design portal.customer.orders rec "Order"; B-W2b-191; B-TH-275, picture 22), MADE-UP data only: the four
 * tabs (pp-w2: Overview — where the order is with its strips, progress by line, dates, requests & changes, quality and photos,
 * what you pay and the facts; Lines with each size run and the totals; Shipments with parcels, steps, papers and what is
 * still to ship; Files by version) beside the order's conversation docked at 1440 (the portal
 * record frame; narrower: "Messages (2 new)" and its full-width view), "Please re-confirm", every pop-up (Ask for a change: edit, held cells, review, a refusal, discard; Ask
 * to cancel; Re-confirm version 2: choose, decline, signed, held; Pay the deposit on the FAKE provider: idle, its fields,
 * waiting, failed, paid; a document's preview), a role without prices, an office preview, no connection, loading, a failed
 * read and a missing order.
 */

const FACTS = { mayAsk: true, preview: false, offline: false, busy: false }

function recordModel(record: OrderRecord, over: Partial<OrderRecordViewModel> = {}): OrderRecordViewModel {
  return {
    state: 'ready',
    record,
    // B-TH-275: docked beside the body (the 1440 picture); the narrow cases say `stacked`.
    frame: { mode: 'docked' },
    tab: 'overview', // pp-w1 (w1.3): the first tab
    prefix: PREFIX,
    offlineSince: null,
    notice: null,
    revision: { state: 'ready', page: null },
    reconfirmHeld: null,
    progress: { state: 'ready', read: progressRead() },
    requests: { state: 'ready', items: requestsOf() },
    withdrawHeld: null,
    pay: {},
    shipments: { state: 'ready', read: shipmentsRead() },
    fileHeld: null,
    openLine: null,
    copied: null,
    dialog: null,
    ...over,
  }
}

interface CaseInput {
  record?: OrderRecord
  tab?: RecordTab
  model?: (locale: Locale) => Partial<OrderRecordViewModel>
  facts?: (locale: Locale) => Partial<OrderBandFacts>
  preview?: boolean
  /** F-CP-158: the docked conversation's own state over the made-up one (the "Ask the factory designer" box). */
  thread?: (locale: Locale) => Partial<ThreadViewModel>
  /** owb-po-lm4: the doors the case shows (a door is drawn only with its action). */
  actions?: OrderRecordActions
  /** A press is still reading this question. */
  reading?: ReadingAsk
}

/** ⋯ of the order's page: the acts of its card and its row, for a person who may do all of them. */
function moreOf(record: OrderRecord, locale: Locale) {
  const { life } = lifeOfStatus(record.order.status)
  const acts = orderActsOf({ id: record.order.id, kind: 'ORDER', life, row: null }, { mayMark: true, mayAsk: true, mayWrite: true, mayChat: true, mayOrder: true, mayDraft: true, urgencyOn: true, readsWork: true, asks: ['HOLD', 'CANCEL'], held: null })
  return actMenuItems(createTranslator(locale, CATALOGUE[locale]['portal-order-acts'] ?? {}), acts, () => undefined)
}

function recordCase(input: CaseInput = {}): CustomerCaseBuilder {
  return (locale) => {
    const record = input.record ?? orderRecord()
    const tab = input.tab ?? 'overview'
    const built = recordModel(record, { tab, ...(tab === 'lines' ? { lines: createElement(PortalLines, linesHostOf(record)) } : {}), ...(input.model?.(locale) ?? {}) })
    // pp-fx4 (walk W-17): every pop-up names the order as the band does ("Your order 11"), in the case's language.
    const model = built.dialog && 'number' in built.dialog.model ? { ...built, dialog: { ...built.dialog, model: { ...built.dialog.model, number: orderNameOf(record.order, locale, orderWords(locale).t) } } as OrderDialog } : built
    const facts: OrderBandFacts = {
      ask: { held: null }, // pp-w1 (w1.2): the ONE "Ask for a change…"
      production: bandProductionOf(model.production?.read ?? null, model.production?.state === 'ready'), // pp-w2: the band's chips
      ...(input.facts?.(locale) ?? {}),
    }
    return {
      // owb-po6.4 / owb-f1d (lead decision, design § 5d): the order page docks no conversation — the band's Chat (with its new messages)
      // opens the top bar's panel at this order; a case about the conversation itself draws that panel open (F-CP-158).
      shell: shellOf(locale, orderBandOf({ words: orderWords(locale), record, prefix: PREFIX, facts, onAsk: () => undefined, onWrong: () => undefined, onAgain: () => undefined, more: moreOf(record, locale) }), { path: `/orders/${record.order.id}`, preview: input.preview ?? false, chat: { count: 2, open: input.thread !== undefined, here: 2 } }),
      body: { kind: 'record', model, thread: input.thread ? { ...threadOf(locale), ...input.thread(locale) } : null /* F-CP-158: in the Chat panel */, ...(input.actions ? { actions: input.actions } : {}) /* owb-po-lm4 */, ...(input.reading ? { reading: input.reading } : {}) },
    }
  }
}

/** B-TH-275: a design order's own reference (#11): the pop-ups name the customer's number, never the office's SO- series. pp-fx4
 * (walk W-17): recordCase names it as the band does ("Your order 11") in the case's language. */
const own = (record: OrderRecord): string => orderRefOf(record.order, () => '—')

const RECORD = orderRecord()
function cancelDialog(draft: Partial<CancelDraft> = {}, rules = rulesOf(), number = own(RECORD)): OrderDialog {
  const full: CancelDraft = { ...EMPTY_CANCEL, ...draft }
  return { kind: 'cancel', model: { state: 'ready', number, rules, draft: full, held: cancelHeld(rules, full, FACTS), busy: false, problem: null } }
}

// ---- F-PR-13 ----
const say = (en: string, it: string) => ({ en, it })
const FREE: AskVerdict = { possible: true, code: 'FREE', day: null, words: say('You can ask: we decide and answer you', 'Potete chiederlo: decidiamo noi e vi rispondiamo') }
function askRules(): ChangeRules {
  const base = rulesOf()
  return {
    ...base,
    lines: base.lines.map((line, index) => ({
      ...line,
      split: FREE,
      samples: [
        { sampleKind: 'PRE_PRODUCTION' as const, verdict: index === 0 ? { possible: false, code: 'LEATHER_CUT' as const, day: dayAt(-4), words: say('Not possible: the leather was cut', 'Non possibile: la pelle è stata tagliata') } : FREE },
        { sampleKind: 'SIZE_SET' as const, verdict: FREE },
        { sampleKind: 'TOP_OF_PRODUCTION' as const, verdict: FREE },
      ],
    })),
    asks: [
      { kind: 'RUSH', words: say('Urgent – asked', 'Urgente – richiesto'), open: true, verdict: FREE, waitingRequestId: null },
      { kind: 'HOLD', words: say('Pause', 'Pausa'), open: true, verdict: FREE, waitingRequestId: null },
      { kind: 'RESUME', words: say('Resume', 'Ripresa'), open: true, verdict: { possible: false, code: 'NOT_PAUSED', day: null, words: say('The order is not paused', "L'ordine non è in pausa") }, waitingRequestId: null },
      { kind: 'SPLIT_SHIPMENT', words: say('Ship what is ready', 'Spedire ciò che è pronto'), open: true, verdict: FREE, waitingRequestId: null },
      { kind: 'SAMPLE_ROUND', words: say('Another sample', 'Un altro campione'), open: true, verdict: FREE, waitingRequestId: null },
    ],
    frozen: { deliveryDate: { state: 'OPEN', words: say('Still open', 'Ancora modificabile') }, shipTo: { state: 'OPEN', words: say('Still open', 'Ancora modificabile') } },
  }
}
const RUSH_IMPACT: AskImpact = { kind: 'RUSH', frozen: [], blocked: false, priced: false, earliest: { date: dayAt(12), partial: false, meetsWanted: true }, notes: [say('We look at the date again', 'Rivediamo la data')] }
function askDialog(over: { kind?: StepKind; draft?: Partial<AskDraft>; impact?: AskImpact | null; problem?: string | null } = {}): OrderDialog {
  const rules = askRules()
  const kind = over.kind ?? 'RUSH'
  const impact = over.impact ? { state: 'ready' as const, view: impactViewOf(kind, over.impact, { seesPrices: true, fee: null, money: String, sizesAsked: false }) } : null
  return {
    kind: 'ask',
    model: { state: 'ready', number: own(RECORD), rules, kind, draft: { ...EMPTY_ASK, ...over.draft }, held: askHeld(kind, rules, askChoicesOf(rules, []), FACTS), impact, busy: false, problem: over.problem ?? null, today: dayAt(0) },
  }
}
/** "Ask the factory": every ask that is open on this order; `waits`: one that was asked before. */
function askWindow(over: Partial<AskChangeWindowModel> = {}, waits = false): AskChangeWindowModel {
  const rules = askRules()
  const asked: ChangeRules = waits ? { ...rules, asks: (rules.asks ?? []).map((ask) => (ask.kind === 'HOLD' ? { ...ask, waitingRequestId: 'waits-1', verdict: { ...ask.verdict, possible: false, code: 'WAITING' as const, day: dayAt(-1) } } : ask)) } : rules
  return {
    open: true,
    subtitle: own(RECORD),
    linesHref: recordHref(PREFIX, RECORD.order.id, 'lines'),
    state: 'ready',
    doors: askDoorsOf({ choices: askChoicesOf(asked, []), whole: { day: true, address: true }, mayAsk: true, mayReport: true, mayChat: true }),
    takingBack: null,
    ...over,
  }
}
// ---- end F-PR-13

const REVISED = orderRecord({ reconfirmNeeded: true })
const reconfirm = (over: Partial<Extract<OrderDialog, { kind: 'reconfirm' }>['model']> = {}): OrderDialog => ({
  kind: 'reconfirm',
  model: { state: 'ready', page: approvalPage(), number: own(REVISED), decision: null, comment: '', held: null, problem: null, busy: false, done: null, ...over },
})

const MTM = mtmRecord()
const pay = (locale: Locale, over: Partial<Extract<OrderDialog, { kind: 'pay' }>['model']> = {}): OrderDialog => ({
  kind: 'pay',
  model: { amount: orderWords(locale).money(MTM.deposits[0]!.amount, 'EUR'), number: own(MTM), methods: ['CARD', 'SEPA_DEBIT'], method: 'CARD', state: 'idle', fake: true, held: null, failure: null, problem: null, ...over },
})
const NO_REQUESTS = { state: 'ready', items: [] } as const

// ---- F-CP-148 (Owner O4): Brand Alpha's own price check of this order (made up): line 1 equal (its own price), line 2 lower, from its PO.
const priceRow = (n: number, over: Partial<NonNullable<PortalPriceCheck['lines'][number]['row']>> = {}): NonNullable<PortalPriceCheck['lines'][number]['row']> => ({ id: `0190f0e2-9393-7000-8000-00000000000${n}`, unitPrice: '185.00', netAmount: null, currency: 'EUR', source: 'PORTAL', note: null, enteredAt: at(-30), version: 1, ...over })
export const ORDER_PRICE_CHECK: PortalPriceCheck = {
  orderId: RECORD.order.id,
  currency: 'EUR',
  lines: [
    { lineId: RECORD.lines[0]!.id, seq: 1, label: 'City jacket · Black', pieces: 30, ourUnitPrice: '185.00', ourAmount: 555_000, brandAmount: 555_000, priceMatch: 'EQUAL', priceDiff: 0, row: priceRow(1) },
    { lineId: RECORD.lines[1]!.id, seq: 2, label: 'Trousers · Sand', pieces: 16, ourUnitPrice: '123.13', ourAmount: 197_000, brandAmount: 192_000, priceMatch: 'NOT_EQUAL', priceDiff: 5_000, row: priceRow(2, { unitPrice: '120.00', source: 'CUSTOMER_PO', version: 2 }) },
  ],
  total: { ourPrice: 752_000, brandPrice: 747_000, priceMatch: 'NOT_EQUAL', priceDiff: 5_000, priceNotEqualLines: 1, priceMissingLines: 0, priceOtherCurrency: 0, row: null },
  mayWrite: { allowed: true, why: null },
}
// ---- F-CP-158 (follow-up 12): the card's other checks, its window, the designer's made-up name ----
const agreeing = (): PortalPriceCheck => ({ ...ORDER_PRICE_CHECK, lines: ORDER_PRICE_CHECK.lines.map((line) => ({ ...line, brandAmount: line.ourAmount, priceMatch: 'EQUAL' as const, priceDiff: 0, row: line.row ? { ...line.row, unitPrice: line.ourUnitPrice } : null })), total: { ...ORDER_PRICE_CHECK.total, brandPrice: ORDER_PRICE_CHECK.total.ourPrice, priceMatch: 'EQUAL', priceDiff: 0, priceNotEqualLines: 0 } })
const notGiven = (): PortalPriceCheck => ({ ...ORDER_PRICE_CHECK, lines: ORDER_PRICE_CHECK.lines.map((line) => ({ ...line, brandAmount: null, priceMatch: 'NO_BRAND_PRICE' as const, priceDiff: null, row: null })), total: { ...ORDER_PRICE_CHECK.total, brandPrice: null, priceMatch: 'NO_BRAND_PRICE', priceDiff: null, priceNotEqualLines: 0, priceMissingLines: ORDER_PRICE_CHECK.lines.length } })
function priceDialogOf(locale: Locale): NonNullable<PriceCheckModel['dialog']> {
  const draft = priceDraftOf(ORDER_PRICE_CHECK, locale)
  return { draft, problems: priceDraftProblems(draft), showProblems: false, busy: false, failed: null, stale: false }
}
const DESIGNER_NAME = 'Giulia Esempio'
// ---- end F-CP-158
/** The Lines tab's price check card as the page holds it (the Buyer and the Admin write; Finance reads). */
export const priceCheckOf = (over: Partial<PriceCheckModel> = {}): PriceCheckModel => ({ state: 'ready', check: ORDER_PRICE_CHECK, access: 'write', held: null, dialog: null, notice: null, ...over })
// ---- owr-s2-7: the brand's own book on an order (made-up customers of the brand; never read in the office's preview)
const S27_BOOK_LINKED: OrderBookModel = { state: 'ready', customer: { id: '00000000-0000-4000-8000-0000000000c1', name: 'Marco Milano' }, deliver: { name: 'Marco Milano', line: 'Via Esempio 12, 20100 Milano, Italy' }, manage: true, choices: null, busy: false, said: null }
const S27_BOOK_PICK: OrderBookModel = { state: 'ready', customer: null, deliver: null, manage: true, choices: [{ id: '00000000-0000-4000-8000-0000000000c1', name: 'Marco Milano' }, { id: '00000000-0000-4000-8000-0000000000c2', name: 'Team Alfa Racing' }], busy: false, said: null }
// ---- end F-CP-148
const PAY_OPEN = { [MTM.deposits[0]!.id]: { held: null } }

// ---- pp-w2 (w2.4; the picture's 8 order cases × the roles; 10-design § 5.6): made up, Brand Alpha's own order ----
const PRODUCTION = (over: Parameters<typeof productionReadOf>[0] = {}) => ({ state: 'ready' as const, read: productionReadOf(over) })
const NO_PRODUCTION = { state: 'hidden' as const, read: null }
const say2 = (en: string, it: string) => ({ en, it })
const LINE_DONE = (n: number) => progressRead().lines.map((line) => ({ ...line, cut: line.ordered, sewn: line.ordered, inspected: line.ordered, packed: n === 2 ? line.ordered : 0, sizes: line.sizes.map((size) => ({ ...size, cut: size.ordered, sewn: size.ordered, inspected: size.ordered, packed: n === 2 ? size.ordered : 0 })) }))
const PIECES_DONE = (n: number) => ({ ...productionReadOf().progress!, lines: LINE_DONE(n) })
const IN_PRODUCTION = orderRecord({ status: 'IN_PRODUCTION', words: say2('In production', 'In produzione') })
const OVERVIEW_CASES = [
  { id: 'ov-prod', label: 'Overview · in production with progress (Buyer)', model: recordCase({ record: IN_PRODUCTION, model: (locale) => ({ production: PRODUCTION(), problem: { chip: problemChipOf(productionReadOf().problem, words(locale, 'portal-production'), orderWords(locale).day), report: { held: null } } }) }), note: 'The band: Late, Urgent, “Made from your request #7 ›”. Strips: we wait for you, a problem you reported. Progress by line, Next dates with the plan, gates and approvals.' },
  { id: 'ov-prod-viewer', label: 'Overview · in production (Viewer: production, no prices)', model: recordCase({ record: withoutPrices(IN_PRODUCTION), model: (locale) => ({ production: PRODUCTION(), withdrawHeld: words(locale)('held.mayAsk') }), facts: (locale) => ({ ask: { held: words(locale)('held.mayAsk') } }) }), note: 'Production as today; no What you pay; Withdraw and Ask held with the words.' },
  { id: 'ov-prod-finance', label: 'Overview · in production (Finance: prices, no production)', model: recordCase({ record: IN_PRODUCTION, model: () => ({ production: NO_PRODUCTION, progress: { state: 'ready', read: progressRead() } }) }), note: 'L7: no stage, strips, gates or Quality; Progress by line from its old progress read, the same grid; What you pay.' },
  { id: 'ov-prod-designer', label: 'Overview · in production (Designer: no prices, no production)', model: recordCase({ record: withoutPrices(IN_PRODUCTION), model: () => ({ production: NO_PRODUCTION, progress: { state: 'ready', read: progressRead() } }) }), note: 'L7: as Finance without What you pay.' },
  { id: 'ov-reconfirm', label: 'Overview · waiting for you to re-confirm (Buyer)', model: recordCase({ record: orderRecord({ status: 'IN_PRODUCTION', words: say2('In production', 'In produzione'), reconfirmNeeded: true }), model: () => ({ production: PRODUCTION({ waiting: { code: 'YOU', words: say2('Waiting on you', 'Tocca a voi'), since: dayAt(-1) } }), revision: { state: 'ready', page: approvalPage() } }) }), note: 'One strip says it (never a second “we wait for you”); Accept the new order (owr-s2-6 G2).' },
  { id: 'ov-hold', label: 'Overview · on hold (Buyer)', model: recordCase({ record: IN_PRODUCTION, model: () => ({ production: PRODUCTION({ waiting: { code: 'US', words: say2('Waiting on us', 'Tocca a noi'), since: null }, problem: null, holds: [{ kind: 'PRODUCTION', since: dayAt(-4), words: say2('Material on its way', 'Materiale in arrivo') }, { kind: 'BRAND', since: dayAt(-1), words: say2('Paused at your request', 'In pausa su vostra richiesta') }] }) }) }), note: 'The hold strip in our curated words, the rest counted, Ask a question.' },
  { id: 'ov-shipped', label: 'Overview · shipped in part (Buyer)', model: recordCase({ record: orderRecord({ status: 'PARTLY_SHIPPED', words: say2('Partly shipped', 'Spedito in parte') }), model: () => ({ production: PRODUCTION({ waiting: { code: 'US', words: say2('Waiting on us', 'Tocca a noi'), since: null }, problem: null, progress: PIECES_DONE(1) }) }) }) },
  { id: 'ov-delivered', label: 'Overview · delivered (Buyer)', model: recordCase({ record: orderRecord({ status: 'DELIVERED', words: say2('Delivered', 'Consegnato') }), model: () => ({ production: PRODUCTION({ inProduction: false, waiting: { code: 'US', words: say2('Waiting on us', 'Tocca a noi'), since: null }, problem: null, progress: PIECES_DONE(2), gates: null }) }) }), note: 'No Ask; all steps done; no strips.' },
  { id: 'ov-cancelled', label: 'Overview · cancelled (Buyer)', model: recordCase({ record: orderRecord({ status: 'CANCELLED', words: say2('Cancelled', 'Annullato'), cancelledOn: dayAt(-3), promiseMoved: false }, { promiseHistory: [] }), model: () => ({ production: NO_PRODUCTION, requests: { state: 'ready', items: [] } }) }), note: 'Headline “Cancelled on …”; no Next dates, no Progress; What you pay: the deposit state and still to pay 0.' },
  { id: 'ov-noprice', label: 'Overview · no price right (a Viewer)', model: recordCase({ record: withoutPrices(IN_PRODUCTION), model: () => ({ production: PRODUCTION() }) }) },
  { id: 'ov-early', label: 'Overview · early: not in production yet (Buyer)', model: recordCase({ record: orderRecord({ status: 'CONFIRMED', words: say2('Confirmed', 'Confermato'), promiseMoved: false }, { promiseHistory: [] }), model: () => ({ production: NO_PRODUCTION, progress: { state: 'hidden', read: null }, notice: { tone: 'success', key: 'notice.asked' } }) }), note: '“Your order is confirmed.”; the notice in the shared notice slot.' },
  { id: 'ov-fee-line', label: 'Lines · an order with a charge line (FEE): it loads, the charge is not a line of Lines', model: recordCase({ record: { ...RECORD, lines: [...RECORD.lines, { ...RECORD.lines[0]!, id: '0190f0e2-1910-7000-8000-000000000299', seq: 3, kind: 'FEE', style: null, colourway: null, description: 'Sample making charge', measurement: null, baseSize: null, quantity: 1, sizes: [], pieces: { ordered: 1, shipped: 0, open: 1 } }] }, tab: 'lines' }) },
]
// ---- end pp-w2

// ── owb-po-lm4: Shipments' and Files' made-up data (Brand Alpha's own order; example names only) ──
const CONFIRMED = orderRecord(
  { status: 'CONFIRMED', words: CUSTOMER_STATUS_WORDS.CONFIRMED, promiseMoved: false },
  {
    promiseHistory: [],
    pieces: { ordered: 46, shipped: 0, open: 46, closedShort: 0 },
    lines: RECORD.lines.map((line) => ({ ...line, pieces: { ordered: line.pieces.ordered, shipped: 0, open: line.pieces.ordered } })),
    milestones: RECORD.milestones.map((milestone) => (milestone.key === 'REQUESTED' || milestone.key === 'CONFIRMED' ? milestone : { ...milestone, state: 'TODO' as const, date: null, current: false })),
  },
)
const REPORT = { claimDoor: true } // owr-s2-6 (P7): the door opens the order's window
const DELIVERED = orderRecord({ status: 'DELIVERED', words: CUSTOMER_STATUS_WORDS.DELIVERED })
const CLAIMS = [
  { id: '0190f0e2-1910-7000-8000-000000000961', kind: 'COMPLAINT' as const, words: 'La manica sinistra della giacca 2 è corta', at: at(-20), by: 'YOU' as const, state: 'OPEN' as const },
  { id: '0190f0e2-1910-7000-8000-000000000962', kind: 'RETURN' as const, words: 'Un pantalone taglia 50 torna in fabbrica', at: at(-26), by: 'YOU' as const, state: 'SOLVED' as const },
]
const portalFile = (n: number, group: string, name: string, contentType: string, from: { type: string; label: string | null }, over: { documentWords?: { it: string; en: string }; line?: { id: string; seq: number } } = {}) => ({
  id: `0190f0e2-1910-7000-8000-00000000097${n}`,
  name,
  kind: 'DOCUMENT',
  category: null,
  documentKind: over.documentWords ? 'DDT' : null,
  documentWords: over.documentWords ?? null,
  contentType,
  sizeBytes: 120_000 + n * 1000,
  versionNo: 1,
  at: at(-n * 24),
  from: { type: from.type, id: `${group}-${n}`, label: from.label },
  line: over.line ?? null,
  group,
})
/** The order's files as the page holds them (the portal read through the ONE body's adapter) and the customer's side beside it. */
function FILES(over: { groups?: Parameters<typeof portalFilesRead>[0]['groups']; total?: number; asks?: readonly PortalFileAsk[] } = {}) {
  const files = [
    portalFile(1, 'ORDER', 'Taglie-ordine-11.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', { type: 'SalesOrder', label: 'Your order 11' }),
    portalFile(2, 'LINES', 'Giacca-city-mockup.pdf', 'application/pdf', { type: 'SalesOrderLine', label: 'Line 1' }, { line: { id: RECORD.lines[0]!.id, seq: 1 } }),
    portalFile(3, 'SHIPMENTS', 'DDT-2026-0144.pdf', 'application/pdf', { type: 'Shipment', label: null }, { documentWords: { it: 'Documento di trasporto', en: 'Delivery note' } }),
  ]
  const groups = over.groups ?? [
    { key: 'ORDER', words: { it: 'Ordine e conversazione', en: 'Order & thread' }, files: files.filter((file) => file.group === 'ORDER') },
    { key: 'LINES', words: { it: 'Righe e grafiche', en: 'Lines & artwork' }, files: files.filter((file) => file.group === 'LINES') },
    { key: 'SHIPMENTS', words: { it: 'Spedizioni e fatture', en: 'Shipments & invoices' }, files: files.filter((file) => file.group === 'SHIPMENTS') },
  ]
  const asks: readonly PortalFileAsk[] = over.asks ?? [
    { id: 'ask-1', from: 'FACTORY', words: { it: 'Caricate un documento per il vostro ordine 11: taglie della riga 2', en: 'Upload a document for your order 11: sizes of line 2' }, dueOn: dayAt(-2), lateDays: 2, state: 'OPEN' },
    { id: 'ask-2', from: 'FACTORY', words: { it: 'Caricate un documento per il vostro ordine 11', en: 'Upload a document for your order 11' }, dueOn: dayAt(5), lateDays: 0, state: 'OPEN' },
  ]
  const read = portalFilesRead({ order: { id: RECORD.order.id }, groups, total: over.total ?? files.length }, 'Your order 11')
  return { read, problem: null, selected: [], canShare: false, face: 'customer' as const, notFound: false, portal: { asks, may: { add: true, ask: false, zip: true } } }
}
const FILES_ACTS = (over: Partial<FilesActsModel> = {}): FilesActsModel => ({ window: null, zipping: false, said: null, held: null, may: { add: true, zip: true }, ...over })
/** The doors the page wires (a design case draws a door only when its action is there). */
const FILES_DOORS = { onOpenPicture: () => undefined, onAddFile: () => undefined, onDownloadAll: () => undefined, onAttachMockup: () => undefined }
const PHOTO = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 60"><rect width="60" height="60" fill="#eef0f2"/><path d="M20 14 L30 11 L40 14 L50 22 L46 34 L42 31 L42 50 L18 50 L18 31 L14 34 L10 22 Z" fill="#334155"/></svg>')}`
/** The order whose products have photos and whose lines have no design yet: a design can still go on each of them. */
const PHOTOS_ONLY = orderRecord({ status: 'CONFIRMED', words: CUSTOMER_STATUS_WORDS.CONFIRMED } as Partial<OrderRecord['order']>, { lines: RECORD.lines.map((line) => ({ ...line, mockup: null, pictures: null, picture: { small: { url: PHOTO, expiresAt: dayAt(1) } } })) } as Partial<OrderRecord>)
const DESIGN_WINDOW = { fileName: null, name: '', group: 'LINES' as const, lineId: null, busy: false, problem: null, failed: false, mockup: true }

export const designScreen = defineDesignScreen<CustomerCaseBuilder>({
  screen: 'SCR-184-record',
  title: 'Customer order record (portal.customer.orders rec Order)',
  view: CustomerCase,
  cases: [
    // ── Overview (pp-w2) ──
    { id: 'overview', label: 'Overview', model: recordCase(), note: 'pp-w2: Where your order is (the six steps, the promise once with “Date moved 2 times”), Progress by line (the shared grid), Next dates | Requests & changes, What you pay (a price holder), Order facts — on the shared overview kit.' },
    { id: 'overview-reconfirm', label: 'Overview: a revised version waits (“Accept the new order” on the notice line)', model: recordCase({ record: REVISED, model: () => ({ revision: { state: 'ready', page: approvalPage() } }) }), note: 'The strip names the version and the day; What changed, line by line; the Overview tab says “to confirm”; the band’s ⋯ opens it too.' },
    { id: 'overview-reconfirm-no-access', label: 'Overview: re-confirm, a colleague who cannot read approvals', model: recordCase({ record: REVISED, model: () => ({ revision: { state: 'noAccess', page: null } }) }) },
    { id: 'overview-deposit', label: 'Overview: a made-to-measure order waiting for its deposit (the ONE Pay door)', model: recordCase({ record: MTM, model: () => ({ progress: { state: 'hidden', read: null }, requests: { state: 'ready', items: [] }, pay: PAY_OPEN }) }), note: '“Deposit to pay by …” with Pay the deposit; What you pay says the facts only. No right of withdrawal (made to measure).' },
    { id: 'overview-no-prices', label: 'Overview: a colleague without prices', model: recordCase({ record: withoutPrices(RECORD), model: () => ({ requests: { state: 'noAccess', items: [] } }) }), note: 'No What you pay, no amounts.' },
    { id: 'overview-cancelled-early', label: 'Overview: a cancelled order (no production)', model: recordCase({ record: orderRecord({ status: 'CANCELLED', words: { it: 'Annullato', en: 'Cancelled' }, cancelledOn: dayAt(-3), promiseMoved: false }, { promiseHistory: [], productionLevel: 'STATUS' }), model: () => ({ progress: { state: 'hidden', read: null }, requests: { state: 'ready', items: [] } }) }) },
    { id: 'overview-sent', label: 'Overview: a change request just sent (the notice)', model: recordCase({ model: () => ({ notice: { tone: 'success', key: 'notice.asked' } }) }) },
    { id: 'overview-parts-loading', label: 'Overview: parts still loading', model: recordCase({ record: REVISED, model: () => ({ revision: { state: 'loading', page: null }, progress: { state: 'loading', read: null }, requests: { state: 'loading', items: [] } }) }) },
    { id: 'overview-parts-error', label: 'Overview: parts that could not be read', model: recordCase({ record: REVISED, model: () => ({ revision: { state: 'error', page: null }, progress: { state: 'error', read: null }, requests: { state: 'error', items: [] } }) }), note: 'Each says so with Try again; never drawn as empty.' },
    // ---- pp-w2 (w2.4): the picture's eight order cases, each as its readers see it (Buyer · Viewer · Finance · Designer) ----
    ...OVERVIEW_CASES,
    // ── Lines ──
    { id: 'lines', label: 'Lines', model: recordCase({ tab: 'lines' }), note: 'Each line with pieces ordered / shipped / open, unit price and line amount, the line’s own date; the size run of each line below; the totals with the deposit paid and what is left to pay on the invoice.' },
    { id: 'lines-sizes', label: 'A line’s sizes open', model: recordCase({ tab: 'lines', model: () => ({ openLine: RECORD.lines[0]!.id }) }) },
    { id: 'lines-mtm', label: 'A made-to-measure line', model: recordCase({ record: MTM, tab: 'lines', model: () => ({ requests: NO_REQUESTS }) }), note: 'The rider and the measurement version (“Marco B. · rev. 3”).' },
    { id: 'lines-no-prices', label: 'Lines without prices (a reader)', model: recordCase({ record: withoutPrices(RECORD), tab: 'lines', model: () => ({ lines: createElement(PortalLines, linesHostOf(withoutPrices(RECORD), { may: { ask: false, own: false } })) }) }) },
    // ---- F-CP-148 (the money wall, Owner O4): the Lines tab seen as each of Brand Alpha's people — its Buyer (and Admin) gives its own
    // price and reads the check; its Finance reads them; its Designer, Production and Viewer read no price at all (lines-no-prices).
    { id: 'cp-148-lines-buyer', label: 'F-CP-148 · Seen as Brand Alpha Buyer · Lines: Your price · Your amount · Check · Difference beside ours; Price check "differ on 1 line"; Your prices…', model: recordCase({ tab: 'lines', model: () => ({ priceCheck: priceCheckOf() }) }), note: 'Never cost or margin; a factory row reads "From your PO, typed by the factory" — never the office note or a name.' },
    { id: 'cp-148-lines-finance', label: 'F-CP-148 · Seen as Brand Alpha Finance · reads its prices and the check; Your prices… held in words (a colleague who orders gives them)', model: recordCase({ tab: 'lines', model: (locale) => ({ priceCheck: priceCheckOf({ access: 'read', held: words(locale)('priceCheck.readsOnly'), check: { ...ORDER_PRICE_CHECK, mayWrite: { allowed: false, why: null } } }) }) }) },
    { id: 'cp-148-lines-designer', label: 'F-CP-148 · Seen as Brand Alpha Designer / Production / Viewer · no price, no check, no amount: "Prices are not part of your access."', model: recordCase({ record: withoutPrices(RECORD), tab: 'lines', model: () => ({ priceCheck: null }) }) },
    // ---- end F-CP-148
    // ---- F-CP-158 (follow-up 12; customer page plan C3, D2; review B2, C3): the Price check card's states and "Your prices…" ----
    { id: 'cp158-price-agree', label: 'F-CP-158 · Price check: "Our prices agree" — every line and the total', model: recordCase({ tab: 'lines', model: () => ({ priceCheck: priceCheckOf({ check: agreeing() }) }) }) },
    { id: 'cp158-price-none', label: 'F-CP-158 · Price check: "You have not given your price yet" — never Equal', model: recordCase({ tab: 'lines', model: () => ({ priceCheck: priceCheckOf({ check: notGiven() }) }) }) },
    { id: 'cp158-price-window', label: 'F-CP-158 · Your prices…: ours beside yours per line, one note, one Save at the versions read', model: recordCase({ tab: 'lines', model: (locale) => ({ priceCheck: priceCheckOf({ dialog: priceDialogOf(locale) }) }) }), note: 'Typing over a factory price replaces it; emptying one of yours takes it away; a factory row is never only removed.' },
    { id: 'cp158-price-window-stale', label: 'F-CP-158 · Your prices…: changed meanwhile (409) — the prices as they are now', model: recordCase({ tab: 'lines', model: (locale) => ({ priceCheck: priceCheckOf({ dialog: { ...priceDialogOf(locale), stale: true } }) }) }) },
    { id: 'cp158-price-saved', label: 'F-CP-158 · Saved: one quiet line, the card read again', model: recordCase({ tab: 'lines', model: () => ({ priceCheck: priceCheckOf({ notice: 'priceCheck.saved' }) }) }) },
    { id: 'cp158-price-closed', label: 'F-CP-158 · A closed order keeps its prices: Your prices… held in words', model: recordCase({ tab: 'lines', model: (locale) => ({ priceCheck: priceCheckOf({ held: words(locale)('priceCheck.closed'), check: { ...ORDER_PRICE_CHECK, mayWrite: { allowed: false, why: null } } }) }) }) },
    { id: 'cp158-price-loading', label: 'F-CP-158 · Price check reading', model: recordCase({ tab: 'lines', model: () => ({ priceCheck: priceCheckOf({ state: 'loading', check: null }) }) }) },
    { id: 'cp158-price-error', label: 'F-CP-158 · Price check could not be read (Try again; the lines stay)', model: recordCase({ tab: 'lines', model: () => ({ priceCheck: priceCheckOf({ state: 'error', check: null }) }) }) },
    // The thread's "Ask <name>, factory designer" (F-CP-156): the one name the customer may ask, never who read it.
    { id: 'cp158-ask-designer', label: 'F-CP-158 · The conversation: "Ask Giulia Esempio, factory designer" under the box (not ticked)', model: recordCase({ thread: () => ({ designer: { name: DESIGNER_NAME, ask: false, chip: false, held: null } }) }) },
    { id: 'cp158-ask-designer-chip', label: 'F-CP-158 · An "@" typed: ONE chip "Giulia Esempio · factory designer" puts the name in and ticks the box', model: recordCase({ thread: (locale) => ({ composer: { ...threadOf(locale).composer!, value: locale === 'it' ? 'Può controllare il logo @' : 'Could you check the logo @' }, designer: { name: DESIGNER_NAME, ask: false, chip: true, held: null } }) }) },
    { id: 'cp158-ask-designer-ticked', label: 'F-CP-158 · The box ticked: the message goes to the factory designer at once, the team reads it as always', model: recordCase({ thread: (locale) => ({ composer: { ...threadOf(locale).composer!, value: locale === 'it' ? '@Giulia Esempio può controllare il giallo del logo?' : '@Giulia Esempio could you check the yellow of the logo?' }, designer: { name: DESIGNER_NAME, ask: true, chip: false, held: null } }) }) },
    // F-CP-156 (cp-fx14, walk L3): held, not disabled — the box stays focusable with its label readable and the held words beside it.
    { id: 'cp158-ask-designer-held', label: 'F-CP-158 · The designer cannot be asked here: the box held (focusable, never greyed), the portal’s words beside it, the text kept', model: recordCase({ thread: (locale) => ({ designer: { name: DESIGNER_NAME, ask: false, chip: false, held: words(locale, 'portal')('thread.designer.notHere') } }) }), note: 'Tab reaches the box after Send: the design system’s conversation keeps its composer whole (no place before Send without a packages/ui change). A tick on the held box changes nothing; a screen reader hears the words.' },
    // ---- end F-CP-158
    // ── Shipments (owb-po-lm4: the design's look — answer line, Where every garment is, Shipments, Complaints & returns, the link to Money) ──
    { id: 'shipments', label: 'Shipments: partly shipped (one shipment on its way, the rest in production)', model: recordCase({ tab: 'shipments', model: () => REPORT }), note: 'Answer “Partly shipped. 18 of 46 pieces left the factory (18 shipped: the carrier has them).”; the bar and its parts as filters; a row per line and place with the line’s picture; the shipment row with its parcels (Copy, Track ›) and Copy tracking link; Complaints & returns with “Report a complaint or a return…”; “Invoices and payments are on Money”.' },
    { id: 'shipments-copied', label: 'A tracking number copied', model: recordCase({ tab: 'shipments', model: () => ({ copied: 'DEMO00012345' }) }) },
    // B-W2b-170: Copy tracking link (the branded tracking page, to pass on), copied.
    { id: 'shipments-link-copied', label: 'The shipment\'s tracking link copied (B-W2b-170)', model: recordCase({ tab: 'shipments', model: () => ({ copied: `link:${shipmentsRead().shipments[0]!.id}` }) }) },
    { id: 'shipments-none', label: 'Shipments: nothing shipped yet (a confirmed order)', model: recordCase({ record: CONFIRMED, tab: 'shipments', model: () => ({ ...REPORT, shipments: { state: 'ready', read: shipmentsRead({ shipments: [], firstExpected: dayAt(9), stillToShip: [] }) } }) }), note: '“Not shipped yet. Promised: …”; every piece “The factory prepares it”; Shipments “Nothing shipped yet. We tell you here when a parcel leaves.”; Complaints & returns “Nothing reported for this order.” (no report door: nothing left yet).' },
    { id: 'lm4-shipments-claims', label: 'Shipments: delivered, a complaint open and a return solved', model: recordCase({ record: DELIVERED, tab: 'shipments', model: () => ({ ...REPORT, shipments: { state: 'ready', read: shipmentsRead({ shipments: shipmentsRead().shipments.map((shipment) => ({ ...shipment, status: 'DELIVERED' as const, deliveredAt: at(-30), lines: [...shipment.lines, { lineSeq: 1, style: shipment.lines[0]!.style, colourway: shipment.lines[0]!.colourway, size: '54', quantity: 12 }, { lineSeq: 2, style: null, colourway: null, size: '50', quantity: 16 }] })), claims: CLAIMS }) } }) }) },
    { id: 'lm4-shipments-phone', label: 'Shipments: phone width (the table stacks, the filters grow to 44 px)', model: recordCase({ tab: 'shipments', model: () => ({ frame: { mode: 'stacked' } }) }) },
    { id: 'shipments-error', label: 'Shipments could not be read', model: recordCase({ tab: 'shipments', model: () => ({ shipments: { state: 'error', read: null } }) }) },
    // ── Files (owb-po-lm4: answer line, Waiting for files, Files with its doors; the ONE files body in its customer face) ──
    { id: 'files', label: 'Files: 3 files, 2 asks (one late), the doors', model: recordCase({ tab: 'files', model: () => ({ files: FILES(), filesActs: FILES_ACTS() }), actions: FILES_DOORS }), note: '“1 late · 3 files. 2 files still wait.”; Waiting for files (the factory’s asks; “Ask the factory…” waits for the read’s may.ask: owr12-files-ask); Files with “The picture of the order…”, “Download all”, “Add a file…”; groups Your order · Lines & mockups · Shipments.' },
    { id: 'files-empty', label: 'Files: no files yet, nothing asked', model: recordCase({ tab: 'files', model: () => ({ files: FILES({ groups: [], total: 0, asks: [] }), filesActs: FILES_ACTS() }), actions: FILES_DOORS }), note: '“No files yet, and nothing is asked.”; Waiting “Nothing is asked.”; Files “No files yet: ask someone for one, or add it.” (no Download all).' },
    // owr-s2-12 P10: your own ask to the factory (Cancel this ask) and "Ask the factory for a file…" (the read's may.ask).
    {
      id: 'owr12-files-ask',
      label: 'Files: you asked the factory for a file (P10)',
      model: recordCase({
        tab: 'files',
        model: () => ({
          files: FILES({ asks: [{ id: 'ask-you', from: 'YOU', words: { en: 'Photos of the finished suit', it: 'Foto della tuta finita' }, dueOn: '2026-12-10', lateDays: 0, state: 'OPEN', version: 1, askedBy: { who: 'YOU', name: null }, file: null, mayWithdraw: true }] }),
          filesActs: FILES_ACTS({ may: { add: true, zip: true, ask: true } }),
        }),
        actions: { ...FILES_DOORS, onAskFile: () => undefined, onWithdrawAsk: () => undefined },
      }),
      note: 'Waiting for files: “+ Ask the factory for a file…”; the row “Uploads it: the factory · due … · asked by you”, Not here yet, Cancel this ask.',
    },
    { id: 'lm4-files-add', label: 'Files: Add a file (the window)', model: recordCase({ tab: 'files', model: () => ({ files: FILES(), filesActs: FILES_ACTS({ window: { fileName: null, name: '', group: 'ORDER', lineId: null, busy: false, problem: null, failed: false } }) }), actions: FILES_DOORS }) },
    { id: 'lm4-files-add-line', label: 'Files: Add a file on a line (the window: Lines & mockups, no line chosen yet)', model: recordCase({ tab: 'files', model: () => ({ files: FILES(), filesActs: FILES_ACTS({ window: { fileName: 'Giacca-city-retro.pdf', name: 'Giacca-city-retro.pdf', group: 'LINES', lineId: null, busy: false, problem: 'needLine', failed: false } }) }), actions: FILES_DOORS }) },
    { id: 'files-design-line', label: 'Files: a design for one product, also when it has a photo (the window)', model: recordCase({ record: PHOTOS_ONLY, tab: 'files', model: () => ({ files: FILES(), filesActs: FILES_ACTS({ window: DESIGN_WINDOW }) }), actions: FILES_DOORS }) },
    { id: 'files-design-type', label: 'Files: a design for one product · this file is no design', model: recordCase({ record: PHOTOS_ONLY, tab: 'files', model: () => ({ files: FILES(), filesActs: FILES_ACTS({ window: { ...DESIGN_WINDOW, fileName: 'Notes.docx', name: 'Notes.docx', lineId: PHOTOS_ONLY.lines[0]!.id, problem: 'type' } }) }), actions: FILES_DOORS }) },
    { id: 'files-design-refused', label: 'Files: a design for one product · the server says no in words', model: recordCase({ record: PHOTOS_ONLY, tab: 'files', model: (locale) => ({ files: FILES(), filesActs: FILES_ACTS({ window: { ...DESIGN_WINDOW, fileName: 'Race-suit-front.pdf', name: 'Race-suit-front.pdf', lineId: PHOTOS_ONLY.lines[0]!.id, refused: locale === 'it' ? 'Questo ordine è chiuso: non si aggiungono file.' : 'This order is closed: no file can be added.' } }) }), actions: FILES_DOORS }) },
    { id: 'files-photos-only', label: 'Files: the button “A design for one product…” (products with photos, nothing waits)', model: recordCase({ record: PHOTOS_ONLY, tab: 'files', model: () => ({ files: FILES({ asks: [] }), filesActs: FILES_ACTS() }), actions: FILES_DOORS }) },
    { id: 'lines-photos-only', label: 'Lines: “Put a design on this product…” in the row’s menu (products with photos)', model: recordCase({ record: PHOTOS_ONLY, tab: 'lines' }) },
    {
      id: 'ov-design-reading',
      label: 'Overview: “Look at the design” is pressed and its question is still read (“Reading…”)',
      model: recordCase({
        record: orderRecord({ status: 'CONFIRMED', words: CUSTOMER_STATUS_WORDS.CONFIRMED, design: 'WAITING_YOU', designApproval: { requestId: '0190f0e2-1910-7000-8000-000000000911' } } as Partial<OrderRecord['order']>),
        actions: { onDesign: () => undefined },
        reading: { id: '0190f0e2-1910-7000-8000-000000000911', what: 'design' },
      }),
    },
    { id: 'lm4-files-no-prices', label: 'Files: a colleague without prices (no door they may not use; the prices line once)', model: recordCase({ record: withoutPrices(RECORD), tab: 'files', model: () => ({ files: FILES(), filesActs: FILES_ACTS({ may: { add: false, zip: true } }) }), actions: { onDownloadAll: () => undefined } }) },
    { id: 'files-not-found', label: 'Files: another customer’s order (the neutral “not found”)', model: recordCase({ tab: 'files', model: () => ({ files: { ...FILES(), read: null, notFound: true } }) }) },
    { id: 'files-error', label: 'Files: the files could not be read (Try again)', model: recordCase({ tab: 'files', model: () => ({ files: { ...FILES(), read: null, problem: 'read' } }) }) },
    { id: 'preview', label: 'A document’s preview opening', model: recordCase({ tab: 'files', model: () => ({ dialog: { kind: 'preview', model: { title: 'DDT-2026-0144', state: 'loading', bytes: null } } }) }) },
    { id: 'preview-error', label: 'A document that could not be opened', model: recordCase({ tab: 'files', model: () => ({ dialog: { kind: 'preview', model: { title: 'DDT-2026-0144', state: 'error', bytes: null } } }) }) },
    // ── B-TH-275: the state line (owb-f1d: the dock's narrow cases live on the return page, SCR-187-record) ──
    {
      id: 'th-275-confirmed',
      label: 'A confirmed order: “Confirmed. The factory prepares the work.”',
      model: recordCase({
        record: orderRecord({ status: 'CONFIRMED', words: CUSTOMER_STATUS_WORDS.CONFIRMED, promiseMoved: false }, { promiseHistory: [] }),
      }),
      note: 'owb-po-lm3: the five steps with Confirmed now; NEXT STEP “The factory prints the pages and starts the work.”; no “Made from” (the design draws none).',
    },
    {
      id: 'th-275-waits',
      label: 'An order waiting for our approval',
      model: recordCase({ record: orderRecord({ status: 'REQUESTED', words: CUSTOMER_STATUS_WORDS.REQUESTED, promiseMoved: false, promiseDate: null, originalPromiseDate: null }, { promiseHistory: [] }) }),
      note: '“We received your order: it waits for our approval” — never “confirmed” before our yes.',
    },
    // ── "Ask the factory": every ask in one window ──
    { id: 'ask', label: 'Ask the factory: every ask that is open now', model: recordCase({ model: (locale) => ({ askChange: askWindow({ subtitle: orderTitleOf(RECORD.order, locale, orderWords(locale).t) }) }) }), note: '“Change a line” is a link to the lines of this order; a closed ask is not there.' },
    { id: 'ask-waits', label: 'Ask the factory: one ask waits', model: recordCase({ model: () => ({ askChange: askWindow({}, true) }) }), note: 'Its day and “Take it back” on its own card.' },
    { id: 'ask-loading', label: 'Ask the factory: reading', model: recordCase({ model: () => ({ askChange: askWindow({ state: 'loading', doors: [] }) }) }) },
    // ── pop:cancel-request ──
    { id: 'cancel', label: 'pop:cancel-request — Ask to cancel', model: recordCase({ model: () => ({ dialog: cancelDialog({ scope: 'LINES' }) }) }), note: 'Per line what the cut-off rules say now (held / Free · fee); the fee words; reason and note.' },
    { id: 'cancel-chosen', label: 'Ask to cancel: a line chosen, the fee', model: recordCase({ model: () => ({ dialog: cancelDialog({ scope: 'LINES', lineIds: [rulesOf().lines[1]!.lineId], reasonCode: 'NOT_NEEDED' }) }) }) },
    { id: 'cancel-tried', label: 'Ask to cancel: Send with nothing chosen', model: recordCase({ model: () => ({ dialog: cancelDialog({ scope: 'LINES', tried: true }) }) }), note: 'Held with its reason, under the field.' },
    { id: 'cancel-mtm', label: 'Ask to cancel: made to measure for a consumer', model: recordCase({ record: MTM, model: () => ({ requests: NO_REQUESTS, dialog: cancelDialog({}, rulesOf({ cancel: { possible: true, code: 'FREE', day: null, words: { it: 'Libero', en: 'Free' } }, noWithdrawal: NO_WITHDRAWAL_WORDS, cancelFee: { pct: null, words: { it: 'Nessuna penale', en: 'No fee' }, currency: 'EUR', wholeOrderFee: 0 } }), own(MTM)) }) }), note: '“No right of withdrawal applies (Codice del Consumo art. 59)”.' },
    // ── pop:reconfirm ──
    // ---- F-PR-13: the Ask dialog — what, the details of a production ask, what it means before Send
    { id: 'ask-rush', label: 'I need it sooner: the day', model: recordCase({ model: () => ({ dialog: askDialog({ kind: 'RUSH', draft: { requestedDate: dayAt(9) } }) }) }) },
    { id: 'ask-split', label: 'Ship what is ready: the first part', model: recordCase({ model: () => ({ dialog: askDialog({ kind: 'SPLIT_SHIPMENT', draft: { cells: { [rulesOf().lines[1]!.lineId]: { '50': 4 } } } }) }) }) },
    { id: 'ask-sample', label: 'Another sample first', model: recordCase({ model: () => ({ dialog: askDialog({ kind: 'SAMPLE_ROUND', draft: { lineId: rulesOf().lines[0]!.lineId } }) }) }), note: 'A pre-production sample is held after the leather was cut; the top of production stays open.' },
    { id: 'ask-impact', label: 'An ask with a later day or a cost: said under the form', model: recordCase({ model: () => ({ dialog: askDialog({ kind: 'RUSH', draft: { requestedDate: dayAt(9) }, impact: RUSH_IMPACT }) }) }), note: 'Nothing frozen, no price, the earliest date (an estimate, a date only).' },
    { id: 'cancel-review', label: 'Ask to cancel: what it means, under the form', model: recordCase({ model: () => ({ dialog: (() => { const dialog = cancelDialog({ scope: 'LINES', lineIds: [rulesOf().lines[1]!.lineId], reasonCode: 'NOT_NEEDED' }); return dialog.kind === 'cancel' ? { ...dialog, model: { ...dialog.model, impact: { state: 'ready' as const, view: impactViewOf('CANCEL', { kind: 'CANCEL', frozen: [], blocked: false, priced: true, earliest: null, notes: [] }, { seesPrices: true, fee: 29550, money: (minor) => `€ ${(minor / 100).toFixed(2)}`, sizesAsked: false }) } } } : dialog })() }) }) },
    // ---- end F-PR-13
    { id: 'reconfirm', label: 'pop:reconfirm — Re-confirm order version 2', model: recordCase({ record: REVISED, model: () => ({ revision: { state: 'ready', page: approvalPage() }, dialog: reconfirm() }) }), note: 'Our message; why it changed; line by line old → new and the totals; Confirm or Decline; the typed name signs.' },
    { id: 'reconfirm-decline', label: 'Re-confirm: decline without a reason', model: recordCase({ record: REVISED, model: () => ({ revision: { state: 'ready', page: approvalPage() }, dialog: reconfirm({ decision: 'REFUSED', problem: 'reconfirm.problem.why' }) }) }) },
    { id: 'reconfirm-done', label: 'Re-confirm: signed', model: recordCase({ record: REVISED, model: () => ({ revision: { state: 'ready', page: approvalPage() }, dialog: reconfirm({ done: { decision: 'APPROVED', name: 'Anna Esempio', at: at(0) } }) }) }) },
    { id: 'reconfirm-held', label: 'Re-confirm: a colleague who may not approve', model: recordCase({ record: REVISED, model: (locale) => ({ revision: { state: 'ready', page: approvalPage() }, reconfirmHeld: words(locale)('held.mayApprove'), dialog: reconfirm({ held: 'held.mayApprove' }) }) }) },
    // ── pop:pay-deposit ──
    { id: 'pay', label: 'pop:pay-deposit — Pay the deposit', model: recordCase({ record: MTM, model: (locale) => ({ pay: PAY_OPEN, requests: NO_REQUESTS, progress: { state: 'hidden', read: null }, dialog: pay(locale) }) }), note: 'Card or SEPA; the FAKE provider only (nothing reaches a real provider).' },
    { id: 'pay-fields', label: 'Pay the deposit: the provider’s fields', model: recordCase({ record: MTM, model: (locale) => ({ pay: PAY_OPEN, requests: NO_REQUESTS, progress: { state: 'hidden', read: null }, dialog: pay(locale, { state: 'ready' }) }) }), note: 'The FAKE provider’s fields are what a bank would do.' },
    { id: 'pay-waiting', label: 'Pay the deposit: waiting for the bank (SEPA)', model: recordCase({ record: MTM, model: (locale) => ({ pay: PAY_OPEN, requests: NO_REQUESTS, progress: { state: 'hidden', read: null }, dialog: pay(locale, { method: 'SEPA_DEBIT', state: 'waiting' }) }) }) },
    { id: 'pay-failed', label: 'Pay the deposit: declined', model: recordCase({ record: MTM, model: (locale) => ({ pay: PAY_OPEN, requests: NO_REQUESTS, progress: { state: 'hidden', read: null }, dialog: pay(locale, { state: 'failed', failure: failureWords('card_declined', locale) }) }) }) },
    { id: 'pay-paid', label: 'Pay the deposit: paid', model: recordCase({ record: MTM, model: (locale) => ({ pay: PAY_OPEN, requests: NO_REQUESTS, progress: { state: 'hidden', read: null }, dialog: pay(locale, { state: 'succeeded' }) }) }) },
    // ── the record's own states ──
    {
      id: 'office-preview',
      label: 'An office preview',
      model: recordCase({ preview: true, model: (locale) => ({ withdrawHeld: words(locale)('held.preview'), fileHeld: words(locale)('held.previewFiles') }), facts: (locale) => ({ ask: { held: words(locale)('held.preview') } }) }),
      note: 'Every sending verb is held with the reason.',
    },
    { id: 'offline', label: 'No connection', model: recordCase({ model: () => ({ offlineSince: at(-1) }) }) },
    { id: 'loading', label: 'Loading', model: recordCase({ model: () => ({ state: 'loading', record: null }) }) },
    { id: 'error', label: 'The order could not be read', model: recordCase({ model: () => ({ state: 'error', record: null }) }) },
    { id: 'missing', label: 'Not one of their orders', model: recordCase({ model: () => ({ state: 'missing', record: null }) }), note: 'Another customer’s order answers like one that does not exist.' },
    // ---- owb-po6 (order page, part 2)
    {
      id: 'po6-lines-asked',
      label: 'Lines on the grid: a change typed after Confirm — the bar (Undo · Discard · Review and ask…)',
      model: recordCase({ tab: 'lines', model: () => ({ lines: createElement(PortalLines, linesHostOf(RECORD, { typed: typedPieces(RECORD) })) }) }),
      note: 'Nothing changes before the factory answers.',
    },
    { id: 'po6-money', label: 'owb-po6 · Money: totals, the plan with "I paid it: tell the factory" on the due step, invoices', model: recordCase({ tab: 'money', model: () => ({ money: { state: 'ready', read: PO6_MONEY } }) }) },
    { id: 'po6-money-told', label: 'owb-po6 · Money: the deposit says "You told the factory on …" (a notice waits; nothing owed changed)', model: recordCase({ tab: 'money', model: () => ({ money: { state: 'ready', read: { ...PO6_MONEY, plan: PO6_MONEY.plan.map((step) => (step.id === 'deposit' ? { ...step, noticeOpen: true } : step)), notices: [{ id: 'n1', stepId: 'deposit', amount: 32400, paidOn: dayAt(-1), state: 'OPEN' }] } } }) }) },
    { id: 'lm4-money-settled', label: 'owb-po-lm4 · Money: settled — the deposit and the rest paid, the invoice paid', model: recordCase({ tab: 'money', model: () => ({ money: { state: 'ready', read: SETTLED_MONEY } }) }) },
    { id: 'lm4-money-empty', label: 'owb-po-lm4 · Money: no price yet (no plan, no invoice)', model: recordCase({ tab: 'money', model: () => ({ money: { state: 'ready', read: { ...PO6_MONEY, totals: { order: 0, invoiced: 0, paid: 0, stillToPay: 0 }, addsUp: [], plan: [] } } }) }) },
    // owr-s2-7 step 2 (prototype rec.js:681): the price holder's Price check has "Open Prices" (Orders › Prices, built by S4).
    { id: 'lm4-money-check', label: 'owb-po-lm4 · Money: with the customer’s own price check beside the invoices (two-up) and "Open Prices"', model: recordCase({ tab: 'money', model: () => ({ money: { state: 'ready', read: PO6_MONEY }, priceCheck: priceCheckOf(), pricesHref: '/p/DEMO/prices' }) }) },
    { id: 's27-money-check-no-door', label: 'owr-s2-7 · Money: the price check with no Prices door (pricesHref absent: no door, no dead button)', model: recordCase({ tab: 'money', model: () => ({ money: { state: 'ready', read: PO6_MONEY }, priceCheck: priceCheckOf() }) }) },
    // owr-s2-7 steps 1 + 2 (prototype crm.js orderCustFact, rec.js:110-115): the brand's own book on its order (made-up customers).
    { id: 's27-book-linked', label: 'owr-s2-7 · Overview: For your customer (linked, the factory delivers directly); Linked records For your customer · Deliver directly to · Agreed prices; "Not equal to your price"', model: recordCase({ model: () => ({ book: S27_BOOK_LINKED, agreedHref: '/p/DEMO/agreed-prices', pricesHref: '/p/DEMO/prices', priceCheck: priceCheckOf() }) }) },
    { id: 's27-book-pick', label: 'owr-s2-7 · Overview: not linked yet — the select "Not linked yet…" with the book’s customers (who keeps the book)', model: recordCase({ model: () => ({ book: S27_BOOK_PICK }), actions: { onBookPick: () => undefined } }) },
    { id: 's27-book-read', label: 'owr-s2-7 · Overview: not linked, a person who may not keep the book — the words alone', model: recordCase({ model: () => ({ book: { ...S27_BOOK_PICK, manage: false, choices: null } }) }) },
    { id: 's27-book-shut', label: 'owr-s2-7 · Overview: a shut book (the agreement not accepted, the office’s preview, no right) — no fact, no link row, no price door', model: recordCase({ model: () => ({ book: { ...BOOK_OFF, state: 'closed' } }) }) },
    { id: 's27-equal', label: 'owr-s2-7 · Overview: "✓ Equal to your price"', model: recordCase({ model: () => ({ priceCheck: priceCheckOf({ check: { ...ORDER_PRICE_CHECK, total: { ...ORDER_PRICE_CHECK.total, priceMatch: 'EQUAL', priceDiff: 0, priceNotEqualLines: 0 } } }) }) }) },
    { id: 'lm4-money-loading', label: 'owb-po-lm4 · Money: reading', model: recordCase({ tab: 'money', model: () => ({ money: { state: 'loading', read: null } }) }) },
    { id: 'lm4-money-error', label: 'owb-po-lm4 · Money: could not be read (Try again)', model: recordCase({ tab: 'money', model: () => ({ money: { state: 'error', read: null } }) }) },
    // ---- owb-po-lm3 (LOOK MATCH): the reads asked of the S1 lead, as the page draws them the day they come (made-up data).
    {
      id: 'lm3-asked-reads',
      label: 'owb-po-lm3 · The design waits for your approval; the lines’ pictures and mockups; Remake of; the delivery way',
      model: recordCase({
        record: orderRecord(
          { status: 'CONFIRMED', words: CUSTOMER_STATUS_WORDS.CONFIRMED, design: 'WAITING_YOU', remakeOf: { id: '0190f0e2-1910-7000-8000-000000000909', yourNumber: { seq: 9, words: { en: 'Your order 9', it: 'Il vostro ordine 9' } } }, delivery: 'ALONE' } as Partial<OrderRecord['order']>,
          { lines: RECORD.lines.map((line, index) => ({ ...line, picture: { small: { url: `https://files.example.com/line-${index + 1}.png`, expiresAt: dayAt(1) } }, mockup: { name: `Race-suits-mockup-${index + 1}.pdf`, pages: 1 } })) },
        ),
      }),
      note: 'A pink dot after Overview; ONE notice “The factory waits for your approval of the design.”; Linked records “Remake of Your order 9”; Delivery “Alone, in its own box”.',
    },
    {
      id: 'po6-warehouse',
      label: 'owb-po6 · Shipments: "At the factory’s warehouse" with Send the shipping label; the customer’s own shipment count (never SH-)',
      model: recordCase({ tab: 'shipments', model: () => ({ shipments: { state: 'ready', read: shipmentsRead({ shipments: shipmentsRead().shipments.map((shipment, index) => (index === 0 ? { ...shipment, atWarehouse: { place: 'Magazzino Esempio', city: 'Prato', since: dayAt(-2), sentOn: false, labelSent: false } } : shipment)) }) } }) }),
    },
    {
      id: 'boxes',
      label: 'Shipments: each box with what is in it, one received; "Mark the other 2 received"',
      model: recordCase({ tab: 'shipments', model: () => ({ shipments: { state: 'ready', read: shipmentsRead({ shipments: shipmentsRead().shipments.map((shipment, index) => (index === 0 ? { ...shipment, boxes: { ...sampleBoxes(), shipmentId: shipment.id } } : shipment)) }) } }) }),
    },
  ],
})

/** owb-po6: a made-up money read (minor units): a deposit due, the rest later, no invoice yet. */
const PO6_MONEY = {
  currency: 'EUR',
  transport: null,
  totals: { order: 108000, invoiced: 0, paid: 0, stillToPay: 108000 },
  addsUp: [
    { key: 'LINES' as const, amount: 88525 },
    { key: 'VAT' as const, amount: 19475 },
  ],
  plan: [
    { id: 'deposit', kind: 'DEPOSIT' as const, percent: 30, amount: 32400, due: dayAt(0), state: 'DUE' as const, paid: 0, noticeOpen: false },
    { id: 'REST', kind: 'REST' as const, percent: 70, amount: 75600, due: null, state: 'LATER' as const, paid: 0, noticeOpen: false },
  ],
  invoices: [],
  notices: [],
  may: { notify: true },
}

/** owb-po-lm4: a settled order's money (made up): the deposit and the rest paid, one invoice paid, two payments recorded. */
const SETTLED_MONEY = {
  ...PO6_MONEY,
  totals: { order: 108000, invoiced: 75600, paid: 108000, stillToPay: 0, payments: 2 },
  addsUp: [...PO6_MONEY.addsUp, { key: 'PAID' as const, amount: -108000 }],
  plan: PO6_MONEY.plan.map((step) => ({ ...step, state: 'PAID' as const, paid: step.amount })),
  invoices: [{ id: '0190f0e2-1910-7000-8000-000000000951', kind: 'INVOICE' as const, number: 'FT-2026-00412', date: dayAt(-6), amount: 75600, open: 0, documentId: null }],
  notices: [{ id: 'n2', stepId: 'deposit', amount: 32400, paidOn: dayAt(-20), state: 'RECORDED' as const }],
  may: { notify: false },
}
