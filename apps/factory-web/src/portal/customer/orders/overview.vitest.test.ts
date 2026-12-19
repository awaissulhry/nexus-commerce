import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { HIDDEN_ADDRESS } from '@nexus/factory-domain/brand-privacy/rules' // N22 (session 6)
import { customerNumberOf } from '@nexus/factory-domain/sales/customer-numbers'
import { MONEY_NAME } from '@nexus/factory-domain/money/marked'
import { forbiddenKeysIn } from '@nexus/factory-domain/production-brand/portal-read'
import { CATALOGUE } from '../../../lib/i18n/messages'
import type { Locale } from '../../../lib/i18n/locales'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { scanText } from '../../../lib/testing/brand-scan'
import { BRAND_ALPHA, BRAND_BETA } from '../../../lib/testing/two-brands'
import type { ChangeRequest, OrderRecord } from './api'
import { approvalPage, at, dayAt, orderRecord, orderWords, PREFIX, productionReadOf, progressRead, requestsOf, shipmentsRead, withoutPrices } from './design-data'
import { datesOf, factsOf, overviewOf, payOf, piecesOfOrder, progressOf, requestsOf as requestsModelOf, whereOf, type OverviewInput } from './overview/model'
import { designScreen } from './record/fixtures'
import type { CustomerCaseModel } from './view/CustomerCase'
import type { OrderRecordViewModel } from './view/OrderRecordView'
import { OverviewTab, paySentenceOf } from './view/OverviewTab'
import { LinesTab } from './view/LinesTab'
import { cancelledNetOf } from './model'
import { cancelledOfOrder } from './overview/model'

/**
 * pp-w2 (w2.1–w2.4; lane pp-, the customer's order page on shared parts, round 1; 10-design § 5) — the Overview's rules and wall
 * PW-O01. The cards come in the office's reading order on the SHARED kit (lib/record-overview); each fact once (L6: the promise and
 * its moves only in Where, the requested date only in Next dates, one Pay door); a card without its right or level is left out;
 * Designer and Finance read no production (L7) and keep "Progress by line" from their old read in the same grid; ONE Withdraw for
 * every kind (O1-B6); a part payment shows (O1-B5); the delivery address only as its lines (O3-W4). PW-O01: every Overview view model
 * of every design case, in both languages, holds no office-only key (`forbiddenKeysIn`), no key of money without the price grain, no
 * office series in its markup, and Brand Beta's holds nothing of Brand Alpha. Made-up data only.
 */

const NOW = Date.parse(at(0))
const PREFIX_BETA = `/p/${BRAND_BETA.code}`

function modelOf(record: OrderRecord, over: Partial<OrderRecordViewModel> = {}): OrderRecordViewModel {
  return {
    state: 'ready',
    record,
    tab: 'overview',
    prefix: PREFIX,
    offlineSince: null,
    notice: null,
    revision: { state: 'ready', page: null },
    reconfirmHeld: null,
    progress: { state: 'ready', read: progressRead() },
    requests: { state: 'ready', items: requestsOf() },
    withdrawHeld: null,
    changeHeld: null,
    pay: {},
    shipments: { state: 'ready', read: shipmentsRead() },
    fileHeld: null,
    openLine: null,
    copied: null,
    dialog: null,
    production: { state: 'ready', read: productionReadOf() },
    waitingHref: `${PREFIX}/waiting`,
    ...over,
  }
}
const inputOf = (record: OrderRecord, over: Partial<OrderRecordViewModel> = {}, locale: Locale = 'en'): OverviewInput => ({ ...modelOf(record, over), record, words: orderWords(locale) })
const IN_PRODUCTION = () => orderRecord({ status: 'IN_PRODUCTION', words: { en: 'In production', it: 'In produzione' } })
const draw = (record: OrderRecord, over: Partial<OrderRecordViewModel> = {}, locale: Locale = 'en') => render(createElement(OverviewTab, { model: modelOf(record, over), record, actions: {} }), locale)

describe('w2.1 Where your order is: the headline, the strips (ONE door each, most blocking first), the steps, the promise once', () => {
  it('the headline says the status and the stage in production; cancelled says when; waiting for our yes says so', () => {
    expect(whereOf(inputOf(IN_PRODUCTION())).headline).toBe('In production · Sewing')
    expect(whereOf(inputOf(IN_PRODUCTION(), { production: { state: 'hidden', read: null } })).headline).toBe('In production')
    const cancelled = whereOf(inputOf(orderRecord({ status: 'CANCELLED', words: { en: 'Cancelled', it: 'Annullato' }, cancelledOn: dayAt(-3) })))
    expect(cancelled.headline).toContain('Cancelled on ')
    expect(cancelled.promise).toBeNull()
    expect(cancelled.moves).toBeNull()
    expect(whereOf(inputOf(orderRecord({ status: 'REQUESTED' }), { production: { state: 'hidden', read: null } })).quiet).toBe('We received your order: it waits for our approval.')
    expect(whereOf(inputOf(orderRecord({ status: 'CONFIRMED' }), { production: { state: 'hidden', read: null } })).quiet).toBe('Your order is confirmed.')
  })

  it('the strips: re-confirm (it says the turn, never a second "we wait for you"), waiting, deposit, hold, problem — each ONE door', () => {
    const problem = { chip: { tone: 'warning' as const, text: 'Problem reported · Waiting on us since 24/11/2026' }, report: null }
    const strips = whereOf(inputOf(IN_PRODUCTION(), { problem, production: { state: 'ready', read: productionReadOf({ holds: [{ kind: 'PRODUCTION', since: dayAt(-2), words: { en: 'Material on its way', it: 'Materiale in arrivo' } }] }) } })).strips
    expect(strips.map((strip) => strip.id)).toEqual(['waiting', 'hold', 'problem'])
    expect(strips.map((strip) => strip.door?.kind ?? null)).toEqual(['waiting', 'ask', null])
    const revised = whereOf(inputOf(orderRecord({ status: 'IN_PRODUCTION', reconfirmNeeded: true }), { problem, revision: { state: 'ready', page: approvalPage() } })).strips
    expect(revised.map((strip) => strip.id)).toEqual(['reconfirm', 'problem'])
    expect(revised[0]!.door).toEqual({ kind: 'reconfirm', held: null })
    // End check (walk T5/T17): a person who may not approve (no portal.approve) reads the revision as information: the no-access words,
    // no door — so no "Accept the new order" and no "your turn" row.
    const reader = whereOf(inputOf(orderRecord({ status: 'IN_PRODUCTION', reconfirmNeeded: true }), { problem, revision: { state: 'ready', page: approvalPage() }, mayApprove: false })).strips
    expect(reader.map((strip) => [strip.id, strip.door])).toEqual([['reconfirm', null], ['problem', null]])
    const { t } = orderWords('en')
    expect([reader[0]!.title, ...reader[0]!.lines]).toEqual([t('reconfirm.bannerNoAccess'), t('reconfirm.askColleague')])
    // A deposit to pay: the page's ONE Pay door (a price holder's), held with its words.
    const mtm = orderRecord({ status: 'CONFIRMED', depositRequired: true }, { deposits: [{ id: 'd1', kind: 'ACCONTO', status: 'OPEN', amount: 50000, currency: 'EUR', dueDate: dayAt(5), paidAt: null, paidAmount: 0 }] })
    const deposit = whereOf(inputOf(mtm, { production: { state: 'hidden', read: null }, pay: { d1: { held: 'Paying is not part of your access.' } } })).strips
    expect(deposit.map((strip) => [strip.id, strip.door])).toEqual([['deposit', { kind: 'pay', depositId: 'd1', held: 'Paying is not part of your access.' }]])
    expect(deposit[0]!.title).toContain('Deposit to pay by ')
    expect(whereOf(inputOf(withoutPrices(mtm), { production: { state: 'hidden', read: null }, pay: { d1: { held: null } } })).strips).toEqual([])
  })

  it('L7: without the production read (Designer, Finance) no stage, no strips, no "Live"; its failure says so in its row', () => {
    const hidden = whereOf(inputOf(IN_PRODUCTION(), { production: { state: 'hidden', read: null } }))
    expect([hidden.strips, hidden.fresh, hidden.stageNote, hidden.failed]).toEqual([[], null, null, null])
    expect(whereOf(inputOf(IN_PRODUCTION(), { production: { state: 'error', read: null } })).failed).toBe('Could not load the production of this order')
    expect(whereOf(inputOf(IN_PRODUCTION(), { production: { state: 'loading', read: null } })).reading).toBe(true)
  })

  it('the promise once (L6): in Where with its first day and "Date moved"; never in Next dates or Order facts', () => {
    const input = inputOf(IN_PRODUCTION())
    const where = whereOf(input)
    expect(where.promise?.date).toBe(orderWords('en').day(input.record.order.promiseDate!))
    const day = where.promise!.date
    expect(JSON.stringify(datesOf(input))).not.toContain(day)
    expect(JSON.stringify(factsOf(input))).not.toContain(day)
    expect(JSON.stringify(datesOf(input))).toContain('Requested date')
    expect(JSON.stringify(factsOf(input))).not.toContain('Requested date')
  })
})

describe('w2.1 the other cards: progress (L7), dates, requests (ONE Withdraw), what you pay (O1-B5), facts (O3-W4)', () => {
  it('Progress by line: the production read’s; Finance / Designer: the old read in the same grid; below + Progress or cancelled: left out', () => {
    expect(progressOf(inputOf(IN_PRODUCTION()))).toMatchObject({ from: 'production', state: 'ready' })
    const finance = progressOf(inputOf(IN_PRODUCTION(), { production: { state: 'hidden', read: null } }))
    expect(finance).toMatchObject({ from: 'progress', state: 'ready' })
    expect(finance!.colourways.map((line) => line.label)).toEqual(progressOf(inputOf(IN_PRODUCTION()))!.colourways.map((line) => line.label))
    expect(progressOf(inputOf(orderRecord({ status: 'IN_PRODUCTION' }, { productionLevel: 'STATUS' }), { production: { state: 'hidden', read: null } }))).toBeNull()
    expect(progressOf(inputOf(orderRecord({ status: 'CANCELLED' })))).toBeNull()
  })

  it('Next dates: the requested date, our published plan, gates and approvals with ONE door on what waits for you; cancelled: left out', () => {
    const dates = datesOf(inputOf(IN_PRODUCTION()))!
    expect(dates.rows.map((row) => row.id)).toEqual(['requested', 'planned', 'gate-PP_SAMPLE-0', 'gate-SIZE_SET-1', 'approval-LEATHER-0'])
    expect(dates.rows.filter((row) => row.door).map((row) => row.id)).toEqual(['gate-PP_SAMPLE-0', 'approval-LEATHER-0'])
    expect(datesOf(inputOf(IN_PRODUCTION(), { production: { state: 'hidden', read: null } }))!.rows.map((row) => row.id)).toEqual(['requested'])
    expect(datesOf(inputOf(orderRecord({ status: 'CANCELLED' })))).toBeNull()
  })

  it('Requests & changes: by who waits; ONE Withdraw for EVERY kind while it waits on us (O1-B6), held with the words', () => {
    const rush: ChangeRequest = { ...requestsOf()[0]!, id: 'r-rush', kind: 'RUSH', status: 'OPEN' }
    const hold: ChangeRequest = { ...requestsOf()[0]!, id: 'r-hold', kind: 'HOLD', status: 'OPEN' }
    const countered: ChangeRequest = { ...requestsOf()[0]!, id: 'r-counter', status: 'COUNTERED' }
    const model = requestsModelOf(inputOf(IN_PRODUCTION(), { requests: { state: 'ready', items: [rush, hold, countered, requestsOf()[1]!] }, withdrawHeld: 'Asking is not part of your access.' }), NOW)!
    expect(model.groups.map((group) => [group.id, group.rows.length])).toEqual([['you', 1], ['us', 2], ['answered', 1]])
    expect(model.groups[1]!.rows.every((row) => row.withdraw?.held === 'Asking is not part of your access.')).toBe(true)
    expect(model.groups[0]!.rows[0]!.door?.href).toBe(`${PREFIX}/waiting`)
    expect(model.groups[2]!.rows[0]!.withdraw).toBeNull()
    expect(requestsModelOf(inputOf(IN_PRODUCTION(), { requests: { state: 'ready', items: [] } }), NOW)!.groups).toEqual([])
    expect(requestsModelOf(inputOf(IN_PRODUCTION(), { requests: { state: 'noAccess', items: [] } }), NOW)).toBeNull()
    expect(textOf(draw(IN_PRODUCTION(), { requests: { state: 'ready', items: [rush] } }))).toContain('Withdraw')
  })

  it('What you pay: price holders only; the order total, a deposit’s part payment (O1-B5), paid, still to pay; cancelled: still to pay 0', () => {
    const record = orderRecord({ status: 'IN_PRODUCTION', grossAmount: 184464, stillToPay: 104464 }, { deposits: [{ id: 'd1', kind: 'ACCONTO', status: 'OPEN', amount: 184464, currency: 'EUR', dueDate: dayAt(5), paidAt: null, paidAmount: 80000 }] })
    const pay = payOf(inputOf(record))!
    expect(pay.rows.map((row) => row.id)).toEqual(['total', 'deposit-d1', 'paid', 'still'])
    expect(pay.rows[1]!.hint).toBe(`${orderWords('en').money(80000, 'EUR')} of ${orderWords('en').money(184464, 'EUR')} paid`)
    expect(pay.rows[3]!.value).toBe(orderWords('en').money(104464, 'EUR'))
    expect(payOf(inputOf(withoutPrices(record)))).toBeNull()
    const cancelled = payOf(inputOf({ ...record, order: { ...record.order, status: 'CANCELLED' } }))!
    expect(cancelled.rows.map((row) => row.id)).toEqual(['deposit-d1', 'still'])
    expect(cancelled.rows.at(-1)!.value).toBe(orderWords('en').money(0, 'EUR'))
    // ONE Pay door: the card says the facts only.
    expect(JSON.stringify(pay)).not.toContain('door')
  })

  // pp-fx4 (walk W-10): "Your order 7" (shipped) said €488 total and €288 still to pay with no Paid row: €200 unexplained.
  // Next round 2026-12-18 (A4): Paid is the read's own `paid` (the Money tab's figure), never the total less still to pay.
  it('W-10: Paid is what the read says was paid, with or without deposits; a missing figure is said', () => {
    const words = orderWords('en')
    const shipped = payOf(inputOf(orderRecord({ status: 'SHIPPED', grossAmount: 48800, stillToPay: 28800, paid: 20000 }, { deposits: [] })))!
    expect(shipped.rows.map((row) => row.id)).toEqual(['total', 'paid', 'still'])
    expect(shipped.rows.map((row) => row.value)).toEqual([words.money(48800, 'EUR'), words.money(20000, 'EUR'), words.money(28800, 'EUR')])
    const unread = payOf(inputOf(orderRecord({ status: 'IN_PRODUCTION', grossAmount: 48800, stillToPay: null }, { deposits: [] })))!
    expect(unread.rows.map((row) => [row.id, row.value, row.hint ?? null])).toEqual([
      ['total', words.money(48800, 'EUR'), null],
      ['paid', '—', 'Not known yet'],
      ['still', '—', 'Not known yet'],
    ])
  })

  // Next round 2026-12-18 (A4, walk T13): 4 of 17 pieces cancelled (closed short), a credit note, a write-off, a cancelled order: "paid" said
  // their value as paid (total − still to pay). It is what the read says was paid — the card and the sentence alike.
  it('A4: paid is the read’s paid — never cancelled pieces, credit notes, write-offs, nor a cancelled order’s total', () => {
    const words = orderWords('en')
    const money = (minor: number) => words.money(minor, 'EUR')
    const shown = (minor: number) => money(minor).replace(/\s+/g, ' ') // as textOf folds the spaces
    // 17 pieces of € 100 + VAT; 4 cancelled (never billed € 488), € 500 paid: still to pay = 2074 − 488 − 500 = 1086.
    const closed = orderRecord({ status: 'IN_PRODUCTION', grossAmount: 207400, stillToPay: 108600, paid: 50000 }, { deposits: [] })
    expect(payOf(inputOf(closed))!.rows.find((row) => row.id === 'paid')!.value).toBe(money(50000))
    expect(textOf(draw(closed))).toContain(`paid ${shown(50000)}`)
    expect(textOf(draw(closed))).not.toContain(`paid ${shown(98800)}`) // total − still to pay
    // A cancelled order with nothing paid: paid € 0 (it said the whole total).
    const cancelled = orderRecord({ status: 'CANCELLED', words: { en: 'Cancelled', it: 'Annullato' }, cancelledOn: dayAt(-3), grossAmount: 207400, stillToPay: 0, paid: 0 }, { deposits: [] })
    expect(textOf(draw(cancelled))).toContain(`paid ${shown(0)}`)
    // Without the price grain: no amount at all.
    expect(payOf(inputOf(withoutPrices(closed)))).toBeNull()
  })

  // Next round 2026-12-18 (B11, walk T13): after 4 of 17 pieces are cancelled (closed short), PIECES says 13 — the office's rule.
  it('B11: PIECES is ordered less closed short (17 − 4 → 13), in NEXT STEP and in Order facts', () => {
    const record = orderRecord({ status: 'IN_PRODUCTION' }, { pieces: { ordered: 17, shipped: 0, open: 13, closedShort: 4 } })
    expect(piecesOfOrder(record)).toBe(13)
    const words = orderWords('en')
    const text = textOf(draw(record))
    expect(text).toContain(`${words.t('look.facts.pieces')} 13`)
    expect(text).not.toContain(`${words.t('look.facts.pieces')} 17`)
    expect(piecesOfOrder(orderRecord({}, { pieces: { ordered: 46, shipped: 18, open: 28, closedShort: 0 } }))).toBe(46)
  })

  it('an order made without tax details: the total says it is without VAT and that VAT is added later; invoiced, the plain total', () => {
    for (const [locale, label, hint] of [['en', 'Total without VAT', 'VAT is added later'], ['it', 'Totale senza IVA', 'L’IVA sarà aggiunta in seguito']] as const) {
      const total = (over: Parameters<typeof orderRecord>[0]) => payOf(inputOf(orderRecord({ status: 'IN_PRODUCTION', ...over }), {}, locale))!.rows.find((row) => row.id === 'total')!
      expect(total({ netAmount: 40000, vatAmount: 0, grossAmount: 40000, stillToPay: 40000, vatLater: true }), locale).toMatchObject({ label, hint })
      const invoiced = total({ netAmount: 40000, vatAmount: 8800, grossAmount: 48800, stillToPay: 48800, vatLater: false })
      expect([invoiced.label, invoiced.hint], locale).toEqual([CATALOGUE[locale]['portal-orders']!['totals.gross'], undefined])
    }
  })

  // pp-fx4 (walk W-16): one fact, one word — the Overview's total and what is left to pay are Lines › Totals' own words.
  it('W-16: What you pay says the total and what is left to pay with the words of Lines › Totals', () => {
    for (const locale of ['en', 'it'] as const) {
      const pay = payOf(inputOf(orderRecord({ status: 'IN_PRODUCTION', grossAmount: 48800, stillToPay: 28800 }), {}, locale))!
      const catalogue = CATALOGUE[locale]['portal-orders']!
      expect(pay.rows.find((row) => row.id === 'total')!.label, locale).toBe(catalogue['totals.gross'])
      expect(pay.rows.find((row) => row.id === 'still')!.label, locale).toBe(catalogue['totals.toPay'])
      expect(catalogue['overview.total'], locale).toBeUndefined()
      expect(catalogue['overview.still'], locale).toBeUndefined()
    }
  })

  // pp-fx4 (walk W-08): a card whose partner was left out took a whole row ("What you pay" ≈430 px of content in 749–1620 px), and Order
  // facts stood alone below it. The pairs are built from the cards that are present, in the picture's order.
  // owb-po-lm3 (LOOK MATCH, design `secFlow()`, on purpose): no pairs any more — the sections FLOW in two columns, each column from the
  // top (a short card is never stretched, no white hole: W-08's aim); Where and Progress by line span both. W-09's tracker went with
  // the six steps: the five steps of the design stand in a column of their own room and stack under 560 px.
  it('W-08 / W-09: the sections flow in two columns; the five steps stack on a phone', () => {
    const html = draw(IN_PRODUCTION(), { requests: { state: 'ready', items: [] } })
    expect(html).toContain('class="fw-pord-flow"')
    expect(html.indexOf('class="fw-pord-flow"')).toBeGreaterThan(html.indexOf('Where your order is'))
    // The section kit is web D's (po/view/sections.css, the same file for every tab): two columns from the top, a wide one spans both.
    const sections = readFileSync(new URL('./view/sections.css', import.meta.url), 'utf8')
    expect(sections).toContain('.fw-pord-flow { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--nds-space-14); align-items: start;')
    expect(sections).toContain('.fw-pord-flow > .fw-pord-sec.is-wide { grid-column: 1 / -1; }')
    const look = readFileSync(new URL('./view/overview/look.css', import.meta.url), 'utf8')
    expect(look).toMatch(/@media \(max-width: 559px\) \{\s*\.fw-plk-life \{\s*flex-direction: column;/)
  })

  // pp-fx4 (walk W-12): "Next dates" held only "Requested date —" (orders 5 and 7): a card that says nothing is left out.
  it('W-12: Next dates with nothing to say (no requested date, no plan, no gate, no line in words) is left out', () => {
    const bare = orderRecord({ status: 'CONFIRMED', requestedDate: null })
    expect(datesOf(inputOf(bare, { production: { state: 'hidden', read: null } }))).toBeNull()
    expect(overviewOf(inputOf(bare, { production: { state: 'hidden', read: null } })).dates).toBeNull()
    expect(datesOf(inputOf(orderRecord({ status: 'CONFIRMED' }), { production: { state: 'hidden', read: null } }))!.rows.map((row) => row.id)).toEqual(['requested'])
  })

  it('Order facts: PO, ordered on, the delivery address as its lines only (a stray key of the free ship-to never reaches it), terms, currency', () => {
    const record = orderRecord({ shipTo: { name: 'Bea Esempio', line1: 'Via Esempio 12', city: 'Seedville', country: 'IT', internalNote: 'office words only', priority: 'TOP' } })
    const facts = factsOf(inputOf(record))
    expect(facts.facts.map((fact) => fact.id)).toEqual(['po', 'ordered', 'shipTo', 'terms', 'currency'])
    expect(JSON.stringify(facts)).not.toMatch(/office words only|TOP|internalNote|priority/)
    expect(facts.facts.find((fact) => fact.id === 'shipTo')!.lines).toContain('Via Esempio 12')
  })

  it('N22 (session 6): a hidden delivery address reads "Hidden by your Admin" in Order facts and in the facts card, never a dash or "Not chosen yet"', () => {
    const hidden = { ...IN_PRODUCTION(), order: { ...IN_PRODUCTION().order, shipTo: { ...HIDDEN_ADDRESS }, delivery: null } }
    expect(factsOf(inputOf(hidden)).facts.find((fact) => fact.id === 'shipTo')).toMatchObject({ value: 'Hidden by your Admin', lines: [] })
    const text = textOf(draw(hidden))
    expect(text).toContain('Hidden by your Admin')
    expect(text).not.toContain('undefined')
  })

  it('the tab: the kit’s Overview with its cards in the office’s order; Quality only at its level for a reader who sees production', () => {
    const html = draw(IN_PRODUCTION())
    // owb-po-lm3 (LOOK MATCH, design `orderBody('portal')`, on purpose): Where · Progress by line · then the flow Asks & changes · Next
    // dates · What you pay · Order facts (po5.3: "Requests & changes" is "Asks & changes").
    expect(html).toContain('fw-plk-overview')
    const order = ['Where your order is', 'Progress by line', 'Asks &amp; changes', 'Next dates', 'What you pay', 'Order facts'].map((title) => html.indexOf(title))
    expect(order.every((index) => index >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(overviewOf(inputOf(IN_PRODUCTION(), { quality: { state: 'ready', read: null } })).quality).toBe(true)
    expect(overviewOf(inputOf(IN_PRODUCTION(), { production: { state: 'hidden', read: null }, quality: { state: 'ready', read: null } })).quality).toBe(false)
    // owb-po-lm3 (lead decision: the prototype decides): no "Made from" anywhere — the design draws none; Late is the band's chip.
    const text = textOf(html)
    expect(text).not.toContain('Made from your')
    expect(text).not.toContain('Linked records')
    expect(readFileSync(new URL('./view/OverviewTab.tsx', import.meta.url), 'utf8')).toContain("from './sections'")
  })

  it('the new words exist in both languages with the same placeholders; the Italian speaks "voi"', () => {
    const holes = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort()
    const keys = Object.keys(CATALOGUE.en['portal-orders']!).filter((key) => key.startsWith('overview.') || key.startsWith('strip.'))
    // pp-fx4 (W-16): overview.total and overview.still went (Lines › Totals' words say them), overview.notRead came (W-10): 15 → 14.
    expect(keys.length).toBeGreaterThanOrEqual(14)
    expect(keys).toContain('overview.notRead')
    for (const key of keys) {
      expect(CATALOGUE.it['portal-orders']![key], key).toBeTruthy()
      expect(holes(CATALOGUE.it['portal-orders']![key]!), key).toEqual(holes(CATALOGUE.en['portal-orders']![key]!))
      expect(CATALOGUE.it['portal-orders']![key], key).not.toMatch(/\b(tu|tuo|tua|tuoi|tue|ti|hai|puoi|vuoi)\b/i)
    }
  })
})

// ---- PW-O01 (plan § 5, O3-W3 / O3-W4): every Overview view model of every design case, EN + IT ---------------------------------
const OFFICE_SERIES = /\b[A-Z]+-\d{4}-\d+/

describe('PW-O01 — every Overview view model of every design case: no office key, no money without the price grain, no office series', () => {
  const cases = designScreen.cases.map((entry) => ({ id: entry.id, build: entry.model }))

  it('walks them all, in both languages', () => {
    let walked = 0
    for (const locale of ['en', 'it'] as const) {
      for (const entry of cases) {
        const built: CustomerCaseModel = entry.build(locale)
        if (built.body.kind !== 'record' || built.body.model.state !== 'ready' || !built.body.model.record) continue
        const model = built.body.model
        const record = model.record!
        const models = overviewOf({ ...model, record, words: orderWords(locale) }, NOW)
        expect(forbiddenKeysIn(models), `${entry.id} ${locale}`).toEqual([])
        if (!record.seesPrices) {
          const keys: string[] = []
          JSON.parse(JSON.stringify(models), (name, value) => (name ? keys.push(name) : undefined, value))
          expect(keys.filter((name) => MONEY_NAME.test(name)), `${entry.id} ${locale}`).toEqual([])
          expect(models.pay, `${entry.id} ${locale}`).toBeNull()
        }
        const html = render(createElement(OverviewTab, { model, record, actions: {} }), locale)
        expect(html.match(OFFICE_SERIES)?.[0] ?? null, `${entry.id} ${locale}`).toBeNull()
        walked += 1
      }
    }
    // The picture's eight cases and the roles are among them.
    expect(walked).toBeGreaterThan(40)
    for (const id of ['ov-prod', 'ov-prod-viewer', 'ov-prod-finance', 'ov-prod-designer', 'ov-reconfirm', 'ov-hold', 'ov-shipped', 'ov-delivered', 'ov-cancelled', 'ov-noprice', 'ov-early']) expect(cases.map((entry) => entry.id), id).toContain(id)
  })

  it('Brand Beta’s Overview holds nothing of Brand Alpha (its own order, its own production read), in both languages', () => {
    const beta = orderRecord({ yourNumber: customerNumberOf('ORDER', 4), customerRef: BRAND_BETA.customerRef, status: 'IN_PRODUCTION', shipTo: { name: `${BRAND_BETA.legalName} — Lager`, line1: BRAND_BETA.address.line1, postalCode: BRAND_BETA.address.postalCode, city: BRAND_BETA.address.city, country: BRAND_BETA.address.country } })
    const read = productionReadOf({ order: { ...productionReadOf().order, customerRef: BRAND_BETA.customerRef, number: BRAND_BETA.numbers.order, yourNumber: customerNumberOf('ORDER', 4) } })
    // pp-fx1: Brand Beta's page has Brand Beta's own address (the live page: waitingHrefOf(frame.prefix), OrderPage) — the case once
    // borrowed the Alpha design prefix and drew `/p/BRAND-ALPHA/waiting`: a fixture's leak, caught here.
    const own = { prefix: PREFIX_BETA, waitingHref: `${PREFIX_BETA}/waiting` }
    for (const locale of ['en', 'it'] as const) {
      const html = draw(beta, { ...own, production: { state: 'ready', read }, requests: { state: 'ready', items: requestsOf().map((item) => ({ ...item, customerRef: BRAND_BETA.customerRef })) } }, locale)
      expect(html, locale).toContain(`href="${PREFIX_BETA}/waiting"`)
      expect(scanText(html, BRAND_ALPHA), locale).toEqual([])
      expect(html).not.toContain(BRAND_BETA.numbers.order)
      expect(html.match(OFFICE_SERIES)?.[0] ?? null, locale).toBeNull()
      const models = overviewOf(inputOf(beta, { ...own, production: { state: 'ready', read } }, locale), NOW)
      expect(forbiddenKeysIn(models), locale).toEqual([])
      expect(scanText(JSON.stringify(models), BRAND_ALPHA), locale).toEqual([])
    }
  })
})

// Next round 2026-12-18 (Owner Q1 = A): the order's total stays the agreed total; the pieces cancelled of it are ONE line under it —
// Overview's What you pay (the read's own `neverBilled`, with VAT, the Money tab's "Cancelled pieces" row) and Lines › Totals (net, as that
// card). MONEY WALL: only a price holder; nothing cancelled: no line.
describe('next round Q1 = A: "Cancelled pieces − € X" under the agreed total', () => {
  const SHORT = { quantity: 6, on: dayAt(-1) }
  // Line 1: 30 jackets, net 555,000 (minor units); 6 closed short → 111,000 net; with its 22% VAT 135,420 (the server's neverBilled).
  const shortRecord = (over: Partial<OrderRecord['order']> = {}) => {
    const base = orderRecord({ status: 'IN_PRODUCTION', grossAmount: 917440, stillToPay: 507788, neverBilled: 135420, ...over })
    return { ...base, lines: base.lines.map((line, index) => (index === 0 ? { ...line, closedShort: SHORT } : line)) }
  }
  it('What you pay: the agreed total, then "cancelled pieces − € X", then paid and still to pay — in both languages', () => {
    for (const locale of ['en', 'it'] as const) {
      const words = orderWords(locale)
      const sentence = paySentenceOf(shortRecord(), words)!
      expect(sentence.total, locale).toBe(words.money(917440, 'EUR'))
      expect(sentence.cancelled, locale).toBe(words.money(135420, 'EUR'))
      // textOf folds the money's no-break space into a plain one: the words are folded the same way.
      const text = textOf(draw(shortRecord(), {}, locale))
      const said = textOf(CATALOGUE[locale]['portal-orders']!['look.pay.cancelled']!.replace('{amount}', words.money(135420, 'EUR')))
      expect(text, locale).toContain(said)
      expect(text.indexOf(textOf(words.money(917440, 'EUR'))), locale).toBeLessThan(text.indexOf(said))
    }
  })
  it('nothing cancelled, or an older read without the figure: no line; a reader without prices: no sentence at all (money wall)', () => {
    for (const neverBilled of [0, null, undefined]) {
      expect(cancelledOfOrder({ neverBilled } as OrderRecord['order'])).toBeNull()
      expect(paySentenceOf(orderRecord({ neverBilled }), orderWords('en'))!.cancelled).toBeNull()
    }
    expect(textOf(draw(orderRecord()))).not.toContain('cancelled pieces')
    const viewer = withoutPrices(shortRecord())
    expect(paySentenceOf(viewer, orderWords('en'))).toBeNull()
    expect(textOf(draw(viewer))).not.toContain('cancelled pieces')
  })
  it('Lines › Totals: the net share of the pieces closed short, one row under Total; a line taken out or a charge counts nowhere', () => {
    const lines = shortRecord().lines
    expect(cancelledNetOf(lines)).toBe(111000)
    expect(cancelledNetOf(lines.map((line) => ({ ...line, takenOut: true })))).toBe(0)
    expect(cancelledNetOf(orderRecord().lines)).toBe(0)
    for (const locale of ['en', 'it'] as const) {
      const words = orderWords(locale)
      const html = render(createElement(LinesTab, { model: modelOf(shortRecord()), record: shortRecord() }), locale)
      const label = CATALOGUE[locale]['portal-orders']!['look.totals.cancelled']!
      const text = textOf(html)
      expect(text, locale).toContain(textOf(`${label} − ${words.money(111000, 'EUR')}`))
      expect(text.indexOf(CATALOGUE[locale]['portal-orders']!['look.totals.total']!), locale).toBeLessThan(text.indexOf(label))
      expect(textOf(render(createElement(LinesTab, { model: modelOf(orderRecord()), record: orderRecord() }), locale)), locale).not.toContain(label)
      // MONEY WALL: a reader without prices has no money rows at all, so no cancelled line and no €.
      const viewer = withoutPrices(shortRecord())
      expect(textOf(render(createElement(LinesTab, { model: modelOf(viewer), record: viewer }), locale)), locale).not.toContain(label)
    }
  })
})
