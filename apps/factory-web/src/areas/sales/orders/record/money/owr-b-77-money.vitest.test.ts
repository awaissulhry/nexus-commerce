import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CATALOGUE, createTranslator, catalogueFor } from '../../../../../lib/i18n/messages'
import { render, textOf } from '../../../../../lib/record-thread/parts/testing'
import { canOf, deposit, forRole, order, PAID, SCHEDULE, SCHEDULE_NONE, SCHEDULE_OPEN, TODAY } from '../../_demo/fixtures'
import type { DepositRequest, Milestone, Order, PlanRequest, Schedule, Settlement } from '../../api'
import { ORDER_FLOW_NS } from '../flow-words'
import { designScreen } from '../fixtures'
import type { OrderRecordModel } from '../record-model'
import { stepTermsOf, wordsRowsOf, type WordsRow } from './pay-rows'
import { planOf, type PlanRow } from './plan'
import { wordsTotalsOf } from './totals'
import { PaymentsSection } from './view/PaymentsSection'
import { dueWordsOf } from './view/PlanRow'
import { TotalsSection, WordsKv } from './view/TotalsSection'

/**
 * owr-b-77 (F17 · W14; P rec.js:618-672) — the office order's Money tab for a reader WITHOUT the price grain, as the prototype:
 *  - Totals: P's four rows in words (Price · Invoice · Paid · Still to pay), each from what that reader is sent; a row it cannot know is left
 *    out; no "What is left", no Deposit / Payment terms facts. The price reader's face is unchanged.
 *  - Payments: the rest step's name ("Rest on the invoice", "Rest before shipping"), each row's due line in P's words (dueWord), and the
 *    head counts the steps (P `n:P.steps.length`).
 * Every name and number is made up.
 */

const SALES = canOf('sales')
const sales = <T,>(value: T): T => forRole(value, 'sales')
const rowsOf = (value: Order, schedule: Schedule, settlement: Settlement | null = null): PlanRow[] => [...planOf({ order: value, schedule, settlement, can: SALES, stepCan: null, today: TODAY, stillToPay: null }).rows]
const totalsFor = (value: Order, schedule: Schedule | null, settlement: Settlement | null = null) => wordsTotalsOf({ order: sales(value), settlement, rows: schedule ? rowsOf(sales(value), sales(schedule), settlement) : null })
const step = (over: Partial<Milestone>): Milestone => ({ ...SCHEDULE.steps[1]!, ...over })
const withChain = (value: Order, chain: Partial<Order['chain']>): Order => ({ ...value, chain: { ...value.chain, ...chain } })
const planRequest = (request: DepositRequest, over: Partial<PlanRequest> = {}): PlanRequest => ({ id: request.id, milestoneId: SCHEDULE.steps[0]!.id, kind: request.kind, stepKind: request.stepKind, status: request.status, dueDate: request.dueDate, paidAt: request.paidAt, fiscalDocument: request.fiscalDocument, ...over })
const GOODS = { id: 'goods-1', number: 'FT-2026-00005', docType: 'TD24', status: 'ISSUED', issueDate: '2026-11-14', depositRequestId: null }
const goodsSettlement = (paymentState: Settlement['invoices'][number]['paymentState']): Settlement => ({ settled: false, gaps: ['BALANCE_DUE'], invoices: [{ id: GOODS.id, docType: GOODS.docType, number: GOODS.number, status: GOODS.status, ...(paymentState ? { paymentState } : {}) }] })
/** A plan with no deposit: the whole order on the invoice (P's 0111 without its deposit). */
const ON_INVOICE_ONLY: Schedule = { ...SCHEDULE_NONE, steps: [step({ id: 'inv-1', seq: 1, kind: 'ON_INVOICE', sharePct: '100', dueDate: null, status: 'OPEN' })] }
/** A deposit and the rest on the invoice (P's 0104 / 0107 / 0111). */
const DEP_INVOICE: Schedule = { ...SCHEDULE_OPEN, steps: [SCHEDULE_OPEN.steps[0]!, step({ id: 'inv-2', kind: 'ON_INVOICE', sharePct: '70', dueDate: null })] }
const TERMS = '30 % with the order, 70 % 30 days after the invoice'

describe('owr-b-77 Totals in words (P rec.js:661): Invoice · Paid · Still to pay per state, for a reader without the price grain', () => {
  it('P 0103 / 0104: nothing invoiced, the deposit open — Not yet · Nothing yet · All of it', () => {
    expect(totalsFor(order('CONFIRMED'), SCHEDULE_OPEN)).toEqual({ invoice: 'notYet', paid: 'nothing', still: 'all' })
    // The deposit waived, the rest open (0104 as the app holds it): still nothing paid, all of it still to pay.
    const waived = withChain(order('CONFIRMED'), { depositRequests: [deposit({ status: 'WAIVED' })] })
    expect(totalsFor(waived, { ...SCHEDULE_OPEN, steps: SCHEDULE_OPEN.steps.map((entry) => (entry.kind === 'DEPOSIT' ? { ...entry, status: 'WAIVED' as const } : entry)) })).toEqual({ invoice: 'notYet', paid: 'nothing', still: 'all' })
  })

  it('the deposit paid, the rest open: A part · A part — a deposit invoice (TD02) is not the order\'s invoice', () => {
    expect(totalsFor(order('IN_PRODUCTION'), SCHEDULE)).toEqual({ invoice: 'notYet', paid: 'part', still: 'part' })
  })

  it('every step paid: All · Nothing', () => {
    expect(totalsFor(order('IN_PRODUCTION'), { ...SCHEDULE, steps: SCHEDULE.steps.map((entry) => ({ ...entry, status: 'PAID' as const })) })).toEqual({ invoice: 'notYet', paid: 'all', still: 'nothing' })
  })

  it('the deposit part paid: the plan read\'s `short` comes without its amount — A part · A part, never an amount', () => {
    const value = sales(order('CONFIRMED'))
    const schedule: Schedule = { ...sales(SCHEDULE_OPEN), requests: [planRequest(deposit(), { short: { withinTolerance: false } })] }
    const rows = rowsOf(value, schedule)
    expect(wordsTotalsOf({ order: value, settlement: null, rows })).toEqual({ invoice: 'notYet', paid: 'part', still: 'part' })
    expect(JSON.stringify(rows.map((row) => [row.amount, row.left]))).toBe('[[null,null],[null,null]]')
  })

  it('P 0111: the goods invoice issued — Issued; its payment by the settlement\'s word-code (invoices.view); unseen: Paid and Still to pay left out', () => {
    const shipped = withChain(order('SHIPPED', { depositRequired: false }), { depositRequests: [], invoices: [GOODS] })
    expect(totalsFor(shipped, ON_INVOICE_ONLY, goodsSettlement('OPEN'))).toEqual({ invoice: 'issued', paid: 'nothing', still: 'all' })
    expect(totalsFor(shipped, ON_INVOICE_ONLY, goodsSettlement('PART_PAID'))).toEqual({ invoice: 'issued', paid: 'part', still: 'part' })
    // Without invoices.view (or an older answer with no word-code): whether money is on the invoice is not known — not said.
    expect(totalsFor(shipped, ON_INVOICE_ONLY, null)).toEqual({ invoice: 'issued', paid: null, still: null })
    expect(totalsFor(shipped, ON_INVOICE_ONLY, goodsSettlement(undefined))).toEqual({ invoice: 'issued', paid: null, still: null })
    // A step settled by the invoices says so for every reader: All · Nothing.
    expect(totalsFor(shipped, { ...ON_INVOICE_ONLY, steps: [{ ...ON_INVOICE_ONLY.steps[0]!, settledBy: 'INVOICES' }] }, null)).toEqual({ invoice: 'issued', paid: 'all', still: 'nothing' })
  })

  it('Invoice: a draft, a credit note or one SDI refused is no issued invoice', () => {
    for (const docType of ['TD01', 'TD04']) for (const status of ['DRAFT', 'REJECTED', 'DELIVERED']) {
      const issued = docType === 'TD01' && status === 'DELIVERED'
      expect(totalsFor(withChain(order('SHIPPED'), { invoices: [{ ...GOODS, docType, status }] }), null).invoice, `${docType} ${status}`).toBe(issued ? 'issued' : 'notYet')
    }
  })

  it('a cancelled order: nothing more is owed; the plan read not here yet: Paid and Still to pay left out', () => {
    // owr-gh-s2-walk2-deposit (E36): the deposit asked and never paid (its request OPEN) — the cancel's open steps are not owed.
    expect(totalsFor(withChain(order('CANCELLED'), { depositRequests: [deposit()] }), SCHEDULE_OPEN)).toEqual({ invoice: 'notYet', paid: 'nothing', still: 'nothing' })
    // Its deposit PAID (the step not moved yet: the worker's follow) — paid it was, and nothing more is owed.
    expect(totalsFor(order('CANCELLED'), SCHEDULE_OPEN)).toEqual({ invoice: 'notYet', paid: 'all', still: 'nothing' })
    expect(totalsFor(order('CONFIRMED'), null)).toEqual({ invoice: 'notYet', paid: null, still: null })
  })

  it('a plan with no step: open while the order read\'s gaps say goods are not shipped, invoiced or paid', () => {
    expect(totalsFor(order('CONFIRMED', { chain: { ...order('CONFIRMED').chain, depositRequests: [] } }), SCHEDULE_NONE)).toEqual({ invoice: 'notYet', paid: 'nothing', still: 'all' })
    expect(totalsFor(order('CLOSED', { settled: true, chain: { ...order('CLOSED').chain, depositRequests: [], invoices: [] } }), SCHEDULE_NONE)).toEqual({ invoice: 'notYet', paid: 'nothing', still: 'nothing' })
  })

  it('the four rows in en and it; a row not known is not drawn', () => {
    const all = textOf(render(createElement(WordsKv, { words: { invoice: 'notYet', paid: 'nothing', still: 'all' } })))
    expect(all).toBe('Price Set Invoice Not yet Paid Nothing yet Still to pay All of it')
    expect(textOf(render(createElement(WordsKv, { words: { price: 'missing', invoice: 'notYet', paid: 'nothing', still: 'all' } })))).toMatch(/^Price Not set yet Invoice/)
    expect(textOf(render(createElement(WordsKv, { words: { invoice: 'issued', paid: 'part', still: 'part' } })))).toBe('Price Set Invoice Issued Paid A part Still to pay A part')
    expect(textOf(render(createElement(WordsKv, { words: { invoice: 'issued', paid: 'all', still: 'nothing' } })))).toBe('Price Set Invoice Issued Paid All Still to pay Nothing')
    expect(textOf(render(createElement(WordsKv, { words: { invoice: 'issued', paid: null, still: null } })))).toBe('Price Set Invoice Issued')
    expect(textOf(render(createElement(WordsKv, { words: { invoice: 'notYet', paid: 'nothing', still: 'all' } }), 'it'))).toBe('Prezzo Fissato Fattura Non ancora Pagato Ancora niente Ancora da pagare Tutto')
    expect(render(createElement(WordsKv, { words: { invoice: 'notYet', paid: null, still: null } }))).toContain('<dl class="fw-flow-kv">')
  })
})

describe('owr-b-77 Payments in words (P rec.js:622 labels, rec.js:664 dueWord)', () => {
  const words = (value: Order, schedule: Schedule, settlement: Settlement | null = null): WordsRow[] => {
    const rows = rowsOf(sales(value), sales(schedule), settlement)
    const map = wordsRowsOf(rows, { order: sales(value), schedule: sales(schedule) })
    return rows.map((row) => map.get(row.anchor)!)
  }

  it('P 0104 / 0107: the deposit "Due with the order: now"; the rest "Rest on the invoice", "Due 30 days after the invoice"', () => {
    const value = order('CONFIRMED', { paymentTerms: TERMS })
    expect(words(value, DEP_INVOICE)).toEqual([
      { rest: null, due: { key: 'depositNow' } },
      { rest: 'ON_INVOICE', due: { key: 'terms', terms: '30 days after the invoice' } },
    ])
    // P 0111: once its goods invoice is issued, "Due now: 30 days after the invoice".
    expect(words(withChain(value, { invoices: [GOODS] }), DEP_INVOICE)[1]).toEqual({ rest: 'ON_INVOICE', due: { key: 'termsNow', terms: '30 days after the invoice' } })
  })

  it('no deposit: the plan\'s own "On the invoice" (P\'s word already); the whole terms are its own', () => {
    const value = withChain(order('CONFIRMED', { depositRequired: false, paymentTerms: '30 days after the invoice' }), { depositRequests: [] })
    expect(words(value, ON_INVOICE_ONLY)).toEqual([{ rest: null, due: { key: 'terms', terms: '30 days after the invoice' } }])
  })

  it('P 0103 / 0106: "Rest before shipping" — "Due before it ships · about {its day}"; opened for payment: "Due now, before it ships"', () => {
    expect(words(order('CONFIRMED'), SCHEDULE_OPEN)).toEqual([
      { rest: null, due: { key: 'depositNow' } },
      { rest: 'BEFORE_SHIPPING', due: { key: 'beforeShipAbout', day: '2026-12-10' } },
    ])
    const balance = deposit({ id: 'bal-1', stepKind: 'BEFORE_SHIPPING', depositPct: '70' })
    const opened: Schedule = { ...SCHEDULE_OPEN, steps: [SCHEDULE_OPEN.steps[0]!, { ...SCHEDULE_OPEN.steps[1]!, depositRequestId: 'bal-1' }] }
    expect(words(withChain(order('READY'), { depositRequests: [deposit(), balance] }), opened)[1]).toEqual({ rest: 'BEFORE_SHIPPING', due: { key: 'beforeShipNow' } })
  })

  it('a paid step: "Received in full" — not one accepted short (its missing part is still owed: the plan\'s words stay)', () => {
    expect(words(order('IN_PRODUCTION'), SCHEDULE)[0]).toEqual({ rest: null, due: { key: 'received' } })
    const accepted: Schedule = { ...SCHEDULE, requests: [planRequest(PAID, { acceptedShort: { by: 'Bea Esempio', at: '2026-10-29T10:05:00.000Z' } })] }
    expect(words(order('IN_PRODUCTION'), accepted)[0]).toEqual({ rest: null, due: null })
  })

  it('the deposit before the order\'s yes: "Asked when the order is confirmed"; waived: the plan\'s words', () => {
    const waiting = withChain(order('PENDING_APPROVAL'), { depositRequests: [] })
    expect(words(waiting, { ...SCHEDULE_OPEN, steps: [{ ...SCHEDULE_OPEN.steps[0]!, depositRequestId: null }, SCHEDULE_OPEN.steps[1]!] })[0]).toEqual({ rest: null, due: { key: 'depositAsked' } })
    const waived = withChain(order('CONFIRMED'), { depositRequests: [deposit({ status: 'WAIVED' })] })
    expect(words(waived, { ...SCHEDULE_OPEN, steps: SCHEDULE_OPEN.steps.map((entry) => (entry.kind === 'DEPOSIT' ? { ...entry, status: 'WAIVED' as const } : entry)) })[0]).toEqual({ rest: null, due: null })
  })

  it('never a guess: terms that do not name the step\'s share, a step renamed by hand, two rest steps — the plan\'s words stay', () => {
    expect(words(order('CONFIRMED', { paymentTerms: 'Bonifico 30 gg d.f.' }), DEP_INVOICE)[1]).toEqual({ rest: 'ON_INVOICE', due: null })
    const renamed: Schedule = { ...DEP_INVOICE, steps: [DEP_INVOICE.steps[0]!, { ...DEP_INVOICE.steps[1]!, label: 'Saldo', byHand: { act: 'RENAME_STEP', at: '2026-10-29T09:30:00.000Z', by: 'Bea Esempio' } }] }
    expect(words(order('CONFIRMED', { paymentTerms: TERMS }), renamed)[1]!.rest).toBeNull()
    const two: Schedule = { ...DEP_INVOICE, steps: [...DEP_INVOICE.steps, step({ id: 'del-1', seq: 3, kind: 'ON_DELIVERY', sharePct: '20' })] }
    expect(words(order('CONFIRMED', { paymentTerms: TERMS }), two).map((entry) => entry.rest)).toEqual([null, null, null])
  })

  it('stepTermsOf: the step\'s own part by its share; a decimal comma is no part; terms with no share are the ONE step\'s', () => {
    expect(stepTermsOf(TERMS, '70', false)).toBe('30 days after the invoice')
    expect(stepTermsOf(TERMS, '70.0000', false)).toBe('30 days after the invoice')
    expect(stepTermsOf('30 % with the order, 70 % 30 days after the invoice, end of month', '70', false)).toBe('30 days after the invoice, end of month')
    expect(stepTermsOf('30,5 % all’ordine, 69,5 % a 30 giorni', '69.5', false)).toBe('a 30 giorni')
    expect(stepTermsOf('Bonifico 30 gg d.f.', '100', true)).toBe('bonifico 30 gg d.f.')
    expect(stepTermsOf('Bonifico 30 gg d.f.', '70', false)).toBeNull()
    expect(stepTermsOf(TERMS, '50', false)).toBeNull()
    expect(stepTermsOf(null, '70', true)).toBeNull()
  })

  it('dueWordsOf: P\'s words, en and it', () => {
    const en = createTranslator('en', catalogueFor('en', ORDER_FLOW_NS, 'office'))
    const it_ = createTranslator('it', catalogueFor('it', ORDER_FLOW_NS, 'office'))
    expect(dueWordsOf({ key: 'received' }, en, 'en')).toBe('Received in full')
    expect(dueWordsOf({ key: 'depositNow' }, en, 'en')).toBe('Due with the order: now')
    expect(dueWordsOf({ key: 'depositAsked' }, en, 'en')).toBe('Asked when the order is confirmed')
    expect(dueWordsOf({ key: 'terms', terms: '30 days after the invoice' }, en, 'en')).toBe('Due 30 days after the invoice')
    expect(dueWordsOf({ key: 'termsNow', terms: '30 days after the invoice' }, en, 'en')).toBe('Due now: 30 days after the invoice')
    expect(dueWordsOf({ key: 'beforeShipNow' }, en, 'en')).toBe('Due now, before it ships')
    expect(dueWordsOf({ key: 'beforeShipAbout', day: '2026-12-04' }, en, 'en')).toBe('Due before it ships · about 04/12/2026')
    expect(dueWordsOf({ key: 'received' }, it_, 'it')).toBe('Ricevuto per intero')
  })
})

describe('owr-b-77 the sections drawn: the reader without prices as P; the price reader unchanged', () => {
  const caseOf = (id: string) => (designScreen.cases.find((item) => item.id === id)!.model as { record: OrderRecordModel }).record
  /** The design face (`model.flow`): only its being there counts for these sections. */
  const onFlow = (id: string): { order: Order; model: OrderRecordModel } => {
    const record = caseOf(id)
    if (record.order.status !== 'ready') throw new Error(id)
    return { order: record.order.value, model: { ...record, flow: {} as never } }
  }

  it('Sales (no price): Totals is the four rows — no "What is left", no Deposit or Payment terms fact, no amount', () => {
    const html = render(createElement(TotalsSection, onFlow('om-role-sales')))
    const text = textOf(html)
    expect(html).toContain('<dl class="fw-flow-kv">')
    expect(text).toContain('Price Set Invoice Not yet Paid A part Still to pay A part')
    expect(text).not.toContain('What is left')
    expect(text).not.toContain('Payment terms')
    expect(html).not.toContain('fw-om-facts')
    expect(text).not.toMatch(/€|\d[.,]\d{2}\b/)
  })

  it('the Owner (price): Totals unchanged — the tiles and "How it adds up", no words kv', () => {
    const html = render(createElement(TotalsSection, onFlow('om-role-owner')))
    expect(html).not.toContain('fw-flow-kv')
    expect(textOf(html)).toContain('How it adds up')
    expect(textOf(html)).toMatch(/€/)
  })

  it('Sales: Payments counts its steps in the head, the rest "Rest before shipping · 70 %", the paid deposit "Received in full"', () => {
    const html = render(createElement(PaymentsSection, onFlow('om-role-sales')))
    const text = textOf(html)
    expect(html).toContain('<span class="fw-sec-n">3</span>') // the deposit, the extra deposit, the rest
    expect(text).toContain('Rest before shipping · 70 %') /* textOf folds the no-break space */
    expect(text).toContain('Received in full')
    expect(text).toContain('Due before it ships · about 10/12/2026')
  })

  it('the Owner: the plan\'s own names and due words; the head counts the steps too (P rec.js:672, every reader)', () => {
    const html = render(createElement(PaymentsSection, onFlow('om-role-owner')))
    const text = textOf(html)
    expect(html).toContain('<span class="fw-sec-n">3</span>')
    expect(text).toContain('Before shipping · 70 %') /* textOf folds the no-break space */
    expect(text).not.toContain('Rest before shipping')
    expect(text).not.toContain('Received in full')
    // Only the reader without the price grain is given P's words (rule b).
    expect(readFileSync(new URL('./view/PaymentsSection.tsx', import.meta.url), 'utf8')).toContain('const plain = design && !model.can.price ? wordsRowsOf(rows, { order, schedule: part.value }) : null')
  })
})

describe('owr-b-77 words in en AND it', () => {
  it('every new key', () => {
    const keys = ['kv.price', 'kv.invoice', 'kv.paid', 'kv.still', 'kv.set', 'kv.issued', 'kv.notYet', 'kv.paidIs.nothing', 'kv.paidIs.part', 'kv.paidIs.all', 'kv.stillIs.nothing', 'kv.stillIs.part', 'kv.stillIs.all', 'rest.ON_INVOICE', 'rest.BEFORE_SHIPPING', 'rest.ON_DELIVERY', 'due.received', 'due.depositNow', 'due.depositAsked', 'due.terms', 'due.termsNow', 'due.beforeShipNow', 'due.beforeShip', 'due.beforeShipAbout'].map((key) => `owr.money.${key}`)
    for (const locale of ['en', 'it'] as const) for (const key of keys) expect(typeof CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBe('string')
  })
})

// BASE (owr-b-77 review): the Payments head counts the steps for every reader on the design face (P rec.js:672), and a words-face
// Totals that is not settled with no step left says "Not settled yet." alone (it draws no "What is left" to count).
describe('W14 review: the count for every reader; no count of a hidden list', () => {
  it('pins', () => {
    const payments = readFileSync(new URL('./view/PaymentsSection.tsx', import.meta.url), 'utf8')
    expect(payments).toContain('count={model.flow ? rows.length : undefined')
    const totals = readFileSync(new URL('./view/TotalsSection.tsx', import.meta.url), 'utf8')
    expect(totals).toContain(") : words && totals.answer.key === 'moneyTab.totals.left' ? (")
  })
})
