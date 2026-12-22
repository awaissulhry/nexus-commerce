import { customerNumberOf } from '@nexus/factory-domain/sales/customer-numbers'
import { defineDesignScreen } from '../../../lib/design/design-screen'
import { formatDate } from '../../../lib/i18n/format'
import type { Locale } from '../../../lib/i18n/locales'
import { CATALOGUE, createTranslator } from '../../../lib/i18n/messages'
import { BRAND_BETA } from '../../../lib/testing/two-brands'
import type { OrderAct } from '../orders/acts/model'
import type { ChangeRules, ImpactRead } from '../orders/api'
import { rulesOf } from '../orders/design-data'
import { NS as ORDERS_NS } from '../orders/model'
import { betaShellOf, PREFIX } from '../requests/design-data'
import type { ProductionBoard, ProductionList, ProductionRow, Urgency, UrgentUse } from './api'
import { askReviewOf, askSaveOf, askTitleOf, EMPTY_ASK_FORM, type AskRowFacts } from './bulk/ask-model'
import { doneLineOf, markReviewOf, outcomeOf, pickedRowsOf, reviewLeadOf, reviewSaveOf, reviewTitleOf, type BulkFacts } from './bulk/model'
import { NS, rowName } from './model'
import type { ReportProblemModel } from './problem/view/ReportProblemDialog'
import type { AskManyReviewModel } from './view/AskManyReview'
import type { BulkReviewModel } from './view/BulkReview'
import { ProductionCase, type ProductionCaseBuilder, type ProductionCaseModel } from './view/ProductionCase'

/**
 * Portal › Orders › "Where it is", read by Brand Beta (brand B, the reader of every wall scan), MADE-UP data only: the board of its orders
 * in work (the fixed departments, empty ones too; what is not started, what is ready to send), the same at Status only, and the windows of
 * the acts: the review before several orders are marked urgent and its result, the urgent orders in the customer's own order, "wait with
 * these orders" and "something is wrong". Every number is the customer's own (their PO, "Your order 4"), never the office's series; nothing
 * of another customer.
 */

const w = (en: string, it: string) => ({ en, it })
const tr = (locale: Locale, ns: string) => createTranslator(locale, CATALOGUE[locale][ns] ?? {})
const AS_OF = '2026-11-18T09:42:00.000Z'
const id = (n: number) => `b2b2b2b2-0000-4000-8000-${String(600 + n).padStart(12, '0')}`

function urgency(over: Partial<Urgency> = {}): Urgency {
  return { code: 'REGULAR', words: w('Regular', 'Normale'), urgentRank: null, asked: false, askedWords: null, byUs: false, byUsWords: null, locked: false, lockWords: null, ...over }
}
const URGENT = (rank: number) => urgency({ code: 'URGENT', words: w('Urgent', 'Urgente'), urgentRank: rank })
const STAGES = {
  PREPARING: w('Preparing', 'In preparazione'),
  CUTTING: w('Cutting', 'Taglio'),
  SEWING: w('Sewing', 'Cucitura'),
  QUALITY: w('Quality check', 'Controllo qualità'),
  READY: w('Ready to ship', 'Pronto per la spedizione'),
} as const
type Stage = keyof typeof STAGES
const NEXT: Record<Stage, Stage | null> = { PREPARING: 'CUTTING', CUTTING: 'SEWING', SEWING: 'QUALITY', QUALITY: 'READY', READY: null }
const stage = (code: Stage, since: string) => ({ code, words: STAGES[code], since, next: NEXT[code] ? { code: NEXT[code]!, words: STAGES[NEXT[code]!] } : null })
const US = { code: 'US' as const, words: w('Waiting on us', 'Tocca a noi'), since: '2026-11-12' }
const YOU = { code: 'YOU' as const, words: w('Waiting on you', 'Tocca a voi'), since: '2026-11-15' }
const NO_MARKS = { onHold: false, paused: false, partlyShipped: false, changePending: false, words: [] }

function row(n: number, over: Partial<ProductionRow> = {}): ProductionRow {
  return {
    id: id(n),
    customerRef: `${BRAND_BETA.customerRef}-${n}`,
    // The office's own number: never in the read (owr-s3-11, plan § 5 walls: the API sends null) and never drawn (B-TH-303).
    number: null,
    yourNumber: customerNumberOf('ORDER', n),
    orderedOn: `2026-10-${String(2 + n).padStart(2, '0')}`,
    styles: [{ code: BRAND_BETA.numbers.style, name: 'Rider jacket' }],
    pieces: 40 + n * 10,
    promiseDate: '2026-12-02',
    originalPromiseDate: null,
    promiseMoved: false,
    stage: stage('PREPARING', '2026-11-10'),
    health: null,
    waiting: US,
    marks: NO_MARKS,
    urgency: urgency(),
    next: { kind: 'STAGE', stage: 'CUTTING', gate: null, date: null, words: STAGES.CUTTING },
    count: null,
    problem: null,
    cutStarted: false, // F-MS-105: nothing cut yet (the floor's own facts, as the API answers)
    ...over,
  }
}

const ROWS: ProductionRow[] = [
  row(1, { urgency: URGENT(1), stage: stage('SEWING', '2026-11-14'), cutStarted: true, next: { kind: 'STAGE', stage: 'QUALITY', gate: null, date: '2026-11-24', words: STAGES.QUALITY } }),
  row(2, {
    urgency: URGENT(2),
    promiseDate: '2026-12-09',
    originalPromiseDate: '2026-12-02',
    promiseMoved: true,
    health: { code: 'AT_RISK', words: w('At risk', 'A rischio'), reason: { code: 'MATERIAL_LATE', words: w('Material late', 'Materiale in ritardo') } },
  }),
  row(3, { waiting: YOU, next: { kind: 'GATE', stage: null, gate: 'PP_SAMPLE', date: '2026-11-21', words: w('PP sample', 'Campione di pre-produzione') } }),
  row(4, { stage: stage('CUTTING', '2026-11-16'), cutStarted: true, next: { kind: 'STAGE', stage: 'SEWING', gate: null, date: null, words: STAGES.SEWING } }),
  row(5, { urgency: urgency({ locked: true, lockWords: w('Set to Regular by us: material not in', 'Riportato a normale da noi: materiale non arrivato') }) }),
  row(6, { urgency: urgency({ asked: true, askedWords: w('Urgent – asked', 'Urgente – richiesto') }), stage: stage('CUTTING', '2026-11-17'), cutStarted: true }),
  row(7, { marks: { ...NO_MARKS, onHold: true, words: [w('On hold: waiting for your artwork', 'In attesa: aspettiamo la vostra grafica')] }, waiting: YOU }),
]

const USE: UrgentUse = { used: 2, max: 3, agreed: 0, left: 1, over: false, words: w('2 of 3 urgent used', '2 urgenti su 3') }

function read(over: Partial<ProductionList> = {}): ProductionList {
  const items = over.items ?? ROWS
  return {
    asOf: AS_OF,
    level: 'STATUS',
    levelWords: w('Status only', 'Solo lo stato'),
    urgencyOn: true,
    urgentUse: USE,
    chip: 'ALL',
    chips: [
      { chip: 'ALL', count: items.length, words: w('All in production', 'Tutti') },
      { chip: 'URGENT', count: items.filter((item) => item.urgency?.code === 'URGENT').length, words: w('Urgent', 'Urgenti') },
      { chip: 'WAITING_ON_YOU', count: items.filter((item) => item.waiting.code === 'YOU').length, words: w('Waiting on you', 'Tocca a voi') },
      { chip: 'ON_HOLD', count: items.filter((item) => item.marks.onHold).length, words: w('On hold', 'In attesa') },
    ],
    count: items.length,
    items,
    live: { events: ['brand_production.urgency_changed'] },
    ...over,
  }
}

// ---- N20: the same orders as a board — order 1 in two departments at once; three orders not started; the five plain stages at Status
const dept = (en: string, it: string, tone: string, icon: string) => ({ name: w(en, it), shortName: w(en, it), tone, icon })
const at = (n: number, pieces: number | null) => ({ orderId: id(n), pieces })
const BOARD: ProductionBoard = {
  ...read({ level: 'PROGRESS', levelWords: w('+ Progress', '+ Avanzamento'), items: [...ROWS, row(8, { stage: stage('READY', '2026-11-17'), cutStarted: true, next: null, health: { code: 'ON_TRACK', words: w('On track', 'In linea'), reason: null } })] }),
  lanes: [
    { key: 'd1', stage: null, department: dept('Pattern', 'Modello', 'blue', 'ruler'), cards: [] },
    { key: 'd2', stage: null, department: dept('Cutting', 'Taglio', 'orange', 'scissors'), cards: [at(4, 80), at(6, 60)] },
    { key: 'd3', stage: null, department: dept('Patchwork & printing', 'Patchwork e stampa', 'pink', 'layers'), cards: [at(1, 5)] },
    { key: 'd4', stage: null, department: dept('Stitching', 'Cucitura', 'cyan', 'shirt'), cards: [at(1, 25), at(6, 40)] },
    { key: 'd5', stage: null, department: dept('Quality check', 'Controllo qualità', 'purple', 'shield-check'), cards: [at(1, 20), at(7, 110)] },
    { key: 'd6', stage: null, department: dept('Packing', 'Imballo', 'amber', 'package'), cards: [] },
    { key: 'READY', stage: { code: 'READY', words: STAGES.READY }, department: null, cards: [at(8, 120)] },
  ],
  unplaced: [id(2), id(3), id(5)],
  more: false,
}
const STATUS_BOARD: ProductionBoard = {
  ...read(),
  lanes: (Object.keys(STAGES) as Stage[]).map((code) => ({ key: code, stage: { code, words: STAGES[code] }, department: null, cards: ROWS.filter((item) => item.stage?.code === code).map((item) => ({ orderId: item.id, pieces: null })) })),
  unplaced: [],
  more: false,
}
// ---- end N20

const FACTS: BulkFacts = { urgencyOn: true, mayMark: true, mayAsk: true, mayReport: true, mayFiles: true, preview: false, offline: false, busy: false, mayApprove: true, mayAnswer: true, askKinds: ['HOLD', 'CANCEL'] }

// ── what the acts open (the same pure parts the live page's hooks use) ──
const pick = (...ns: number[]) => pickedRowsOf(ROWS, ns.map(id))

function reviewOf(locale: Locale, done: boolean): BulkReviewModel {
  const t = tr(locale, NS)
  const review = markReviewOf(pick(2, 3, 4, 5, 6), 'URGENT', USE, FACTS, locale, t)
  const results = [
    { orderId: id(3), number: null, customerRef: null, outcome: 'DONE' as const, done: true, words: null, ask: null, urgency: 'URGENT' as const, urgentRank: 3, asked: null },
    { orderId: id(4), number: null, customerRef: null, outcome: 'DONE' as const, done: false, words: null, ask: null, urgency: 'REGULAR' as const, urgentRank: null, asked: { requestId: 'r-1', words: w('Asked of us: we answer you.', 'Chiesto a noi: vi rispondiamo.') } },
  ]
  const outcome = outcomeOf(review, { batchId: 'batch-1', results, notFound: 0, use: USE, replayed: false, askBatchId: 'asks-1' }, locale, t)
  return {
    title: reviewTitleOf(review, t),
    lead: reviewLeadOf(review, USE, t),
    rows: review.rows,
    needBy: { value: '', min: '2026-11-18' },
    phase: done ? 'done' : 'ready',
    results: done ? outcome.results : null,
    doneLine: done ? doneLineOf(outcome, t) : null,
    save: reviewSaveOf(review, t),
    held: null,
    problem: null,
    undo: done ? { busy: false } : null,
  }
}

const BETA_RULES = (): ChangeRules =>
  rulesOf({
    order: { ...rulesOf().order, customerRef: BRAND_BETA.customerRef },
    addresses: [],
    openRequestId: null,
    cancel: { possible: true, code: 'FREE', day: null, words: w('Free', 'Gratis') },
    asks: [
      { kind: 'HOLD', words: w('Pause', 'Pausa'), open: true, verdict: { possible: true, code: 'FREE', day: null, words: w('Free', 'Gratis') }, waitingRequestId: null },
      { kind: 'RESUME', words: w('Resume', 'Riprendi'), open: true, verdict: { possible: false, code: 'NOT_PAUSED', day: null, words: w('The order is not paused.', 'L’ordine non è in pausa.') }, waitingRequestId: null },
    ],
  })
const IMPACT: ImpactRead = { asOf: AS_OF, impact: { kind: 'HOLD', frozen: [], blocked: false, priced: false, earliest: null, notes: [] } }

function askOf(locale: Locale): AskManyReviewModel {
  const t = tr(locale, NS)
  const words = { locale, t, tOrders: tr(locale, ORDERS_NS), day: (iso: string) => formatDate(iso, { locale }), money: (minor: number, currency: string) => `${(minor / 100).toFixed(2)} ${currency}` }
  const facts = (n: number, over: Partial<AskRowFacts> = {}): AskRowFacts => {
    const item = ROWS.find((entry) => entry.id === id(n))!
    return { id: item.id, name: rowName(item, locale, t), now: item.stage?.words[locale] ?? '', rules: { state: 'ready', rules: BETA_RULES() }, impact: { state: 'ready', read: IMPACT }, ...over }
  }
  const review = askReviewOf('HOLD', [facts(3), facts(4), facts(7, { rules: { state: 'ready', rules: { ...BETA_RULES(), asks: [] } }, impact: null })], words)
  return {
    kind: 'HOLD',
    title: askTitleOf(review, t),
    lead: t('bulk.ask.lead.HOLD'),
    rows: review.rows,
    form: EMPTY_ASK_FORM,
    reasons: [],
    formProblem: null,
    phase: 'ready',
    results: null,
    doneLine: null,
    save: askSaveOf(review, t),
    held: null,
    reading: false,
    problem: null,
    undo: null,
  }
}

function problemOf(locale: Locale): ReportProblemModel {
  const t = tr(locale, NS)
  return {
    orders: pick(2, 7).map((item) => ({ id: item.id, name: rowName(item, locale, t) })),
    over: 0,
    text: '',
    pointer: null,
    pointerAsked: true,
    phase: 'edit',
    failure: null,
    held: t('problem.held.empty'),
    outcome: null,
  }
}

const ACTS: readonly OrderAct[] = [
  { id: 'SOONER', words: 'acts.SOONER', why: null },
  { id: 'WAIT', words: 'acts.WAIT', why: null },
  { id: 'WRONG', words: 'acts.WRONG', why: null },
  { id: 'CHANGE', words: 'acts.CHANGE', why: { key: 'why.askedSooner' } },
  { id: 'CHAT', words: 'acts.CHAT', why: null },
  { id: 'AGAIN', words: 'acts.AGAIN', why: null },
]

function productionCase(over: Partial<Pick<ProductionCaseModel, 'board' | 'open' | 'packagesHref'>> = {}): ProductionCaseBuilder {
  return (locale): ProductionCaseModel => ({
    shell: betaShellOf(locale, { title: tr(locale, ORDERS_NS)('list.bandTitle') }, '/orders'),
    board: BOARD,
    acts: ACTS,
    packagesHref: `${PREFIX}/packages`,
    prefix: PREFIX,
    open: null,
    windows: { review: reviewOf(locale, false), done: reviewOf(locale, true), ask: askOf(locale), problem: problemOf(locale), dialog: { items: [id(1), id(2)], held: tr(locale, NS)('dialog.unmoved'), busy: false, problem: null } },
    ...over,
  })
}

export const designScreen = defineDesignScreen<ProductionCaseBuilder>({
  screen: 'SCR-184-production',
  title: 'Where it is (portal › Orders, Brand Beta)',
  view: ProductionCase,
  cases: [
    { id: 'board', label: 'A lane for what is not started, one for each fixed department, then what is ready to send; one order may be in two lanes', model: productionCase(), note: 'Never a basket code, a worker, a team or another customer’s count. On a phone: one row of lane buttons, then the picked lane’s cards.' },
    { id: 'board-status', label: 'At Status only: the five plain stages, each order in its stage with all its pieces', model: productionCase({ board: STATUS_BOARD }) },
    { id: 'board-reading', label: 'The board is being read', model: productionCase({ board: null }) },
    { id: 'bulk-review', label: 'Several orders sooner: each order, what will happen and why, and the day', model: productionCase({ open: 'review' }) },
    { id: 'bulk-done', label: 'After the press: one result for each order, Undo', model: productionCase({ open: 'done' }) },
    { id: 'urgent-order', label: 'The urgent orders in the customer’s own order, moved by drag, keys or buttons', model: productionCase({ open: 'dialog' }) },
    { id: 'ask', label: '"Wait with these orders": one ask for each, with what it means; one that cannot, with why', model: productionCase({ open: 'ask' }) },
    { id: 'report', label: '"Something is wrong" on two orders', model: productionCase({ open: 'problem' }) },
  ],
})
