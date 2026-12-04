import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { customerNumberOf } from '@nexus/factory-domain/sales/customer-numbers'
import { CATALOGUE } from '../../../lib/i18n/messages'
import type { Locale } from '../../../lib/i18n/locales'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { scanText } from '../../../lib/testing/brand-scan'
import { BRAND_ALPHA, BRAND_BETA } from '../../../lib/testing/two-brands'
import { PORTAL_AREAS } from '../../shell/nav/portal-nav'
import { productionOrderSchema, type ProductionGates, type ProductionOrder } from '../production/api'
import { holdsOf, stageNoteOf, waitingHrefOf } from '../production/model'
import { gatesEmpty, gatesWaitOnYou, piecesOf, productionOwnsProgress } from '../production/model' // F-PR-12b
import type { ChangeRequest, OrderRecord } from './api'
import { at, dayAt, ORDER_ID, orderRecord, progressRead, requestsOf, shipmentsRead, withMockups } from './design-data'
import type { OrderRecordActions, OrderRecordViewModel } from './view/OrderRecordView'
import { OverviewTab } from './view/OverviewTab' // pp-w2 (t.1): moved from status-production onto the Overview
import { bandChipsOf, bandProductionOf } from './band'

/**
 * F-PR-12a — the portal order › Overview (pp-w2; was Status & progress), part 1 (production plan §4, §5; 06-tree B.2; wall PW-P02): while the order is
 * in production and the person sees production, "We are waiting for you on this order" (to Waiting for you, until it exists Home),
 * the hold banner in our curated words at every level (the most serious, the rest counted; "Ask a question"), where it is — the
 * plain stage as the note of the "In production" step with the count from + Progress, the health chip with its reason code and who
 * acts next (You / Us) — and its requests in their true states. Not in production, not its order, or not part of its access: no
 * production section is drawn. Brand Beta's tab holds nothing of Brand Alpha and never the office's SO- series. Made-up data.
 */

const PREFIX = `/p/${BRAND_BETA.code}`
const w = (en: string, it = en) => ({ it, en })

function production(over: Partial<ProductionOrder> = {}): ProductionOrder {
  return {
    asOf: at(0),
    level: 'PROGRESS',
    levelWords: w('+ Progress', '+ Avanzamento'),
    urgencyOn: true,
    urgentUse: null,
    order: { id: ORDER_ID, customerRef: BRAND_BETA.customerRef, number: BRAND_BETA.numbers.order, yourNumber: customerNumberOf('ORDER', 4), orderedOn: dayAt(-20), promiseDate: dayAt(10), originalPromiseDate: dayAt(8), promiseMoved: true },
    inProduction: true,
    stage: { code: 'SEWING', words: w('Sewing', 'Confezione'), since: dayAt(-3), next: { code: 'QUALITY', words: w('Quality check', 'Controllo qualità') }, ahead: 1, aheadWords: w('1 line ahead', '1 riga avanti'), sewingNotCounted: false, sewingNotCountedWords: null },
    health: { code: 'AT_RISK', words: w('At risk', 'A rischio'), reason: { code: 'MATERIAL_LATE', words: w('Material delivery late', 'Consegna dei materiali in ritardo') } },
    waiting: { code: 'YOU', words: w('Waiting on you', 'Tocca a voi'), since: dayAt(-2) },
    marks: { onHold: true, paused: true, partlyShipped: false, changePending: false, words: [] },
    holds: [
      { kind: 'BRAND', since: dayAt(-1), words: w('Paused at your request', 'In pausa su vostra richiesta') },
      { kind: 'PRODUCTION', since: dayAt(-4), words: w('Material on its way', 'Materiale in arrivo') },
    ],
    urgency: null,
    promiseHistory: [],
    progress: { asOf: at(0), refreshSeconds: 60, lines: [], whole: { ordered: 40, cut: 40, sewn: 32, inspected: 0, packed: 0 }, percent: 80 },
    live: { events: ['brand_production.stage_changed'] },
    ...over,
  }
}

function betaRecord(over: Partial<OrderRecord['order']> = {}): OrderRecord {
  return orderRecord({ yourNumber: customerNumberOf('ORDER', 4), customerRef: BRAND_BETA.customerRef, status: 'IN_PRODUCTION', shipTo: { name: `${BRAND_BETA.legalName} — Lager`, line1: BRAND_BETA.address.line1, postalCode: BRAND_BETA.address.postalCode, city: BRAND_BETA.address.city, country: BRAND_BETA.address.country }, ...over })
}

function model(record: OrderRecord, over: Partial<OrderRecordViewModel> = {}): OrderRecordViewModel {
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
    requests: { state: 'ready', items: requestsOf().map((item) => ({ ...item, orderNumber: BRAND_BETA.numbers.order, customerRef: BRAND_BETA.customerRef })) },
    withdrawHeld: null,
    changeHeld: null,
    pay: {},
    shipments: { state: 'ready', read: shipmentsRead() },
    fileHeld: null,
    openLine: null,
    copied: null,
    dialog: null,
    production: { state: 'ready', read: production() },
    waitingHref: waitingHrefOf(PREFIX),
    ...over,
  }
}

const ACTIONS: OrderRecordActions = { onAsk: () => undefined, onRetryProduction: () => undefined }
const draw = (over: Partial<OrderRecordViewModel> = {}, locale: Locale = 'en', record = withMockups(betaRecord()) /* owr-s1-p3: about the production rows */) => render(createElement(OverviewTab, { model: model(record, over), record, actions: ACTIONS }), locale)

describe('the order’s production on the Overview, part 1 (every level): the lead card’s strips and steps', () => {
  // owr-s2-31 (look round 5 M-40, moved on purpose; P/rec.js waitingOf: a row always names its thing): no generic "We are waiting for you on
  // this order" row — the frame's open tasks of this order are rows, each its own words, verb and link.
  it('waiting for you: one row per open task of the order (its words, its verb, its link), never a generic row', () => {
    const text = textOf(draw())
    expect(text).not.toContain('We are waiting for you on this order')
    expect(text).not.toContain('See what waits for you')
    const href = `${PREFIX}/open/ApprovalRequest/0190f0e2-1830-7000-8000-000000000777#task:t7`
    const html = draw({ waitingTasks: [{ id: 't7', kind: 'APPROVE', approval: 'REPROMISE', text: 'Approve · New date', verb: 'Approve', href }] })
    expect(textOf(html)).toContain('Approve · New date')
    expect(html).toContain(`href="${href}"`)
    // Our turn: no banner of the customer's turn.
    expect(textOf(draw({ production: { state: 'ready', read: production({ waiting: { code: 'US', words: w('Waiting on us'), since: null } }) } }))).not.toContain('We are waiting for you on this order')
  })

  it('a revised order to re-confirm says it already: no second banner of the customer’s turn', () => {
    const record = betaRecord({ reconfirmNeeded: true })
    expect(textOf(draw({ revision: { state: 'ready', page: null } }, 'en', record))).not.toContain('We are waiting for you on this order')
  })

  it('the hold banner: the most serious in our curated words, the rest counted, "Ask a question"; no hold, no banner', () => {
    const text = textOf(draw())
    expect(text).toContain('On hold since')
    expect(text).toContain(': Material on its way')
    expect(text).toContain('We tell you when it continues.')
    expect(text).toContain('1 more hold')
    expect(text).toContain('Ask a question')
    expect(textOf(draw({ production: { state: 'ready', read: production({ holds: [] }) } }))).not.toContain('On hold since')
    // Only its own pause: "Paused at your request since …".
    expect(textOf(draw({ production: { state: 'ready', read: production({ holds: [{ kind: 'BRAND', since: dayAt(-1), words: w('Paused at your request') }] }) } }))).toContain('Paused at your request since')
  })

  it('where it is: the stage is the note of "In production" with the count from + Progress; health with its reason; who acts next', () => {
    const text = textOf(draw())
    expect(text).toContain('Sewing · 32 of 40 sewn · 1 line ahead')
    // pp-w2 (L6, lead 11-25): the health chip is the band's only; who waits is the lead card's strip.
    expect(text).not.toContain('At risk')
    // owb-po-lm3 (LOOK MATCH, design `orderBand('portal')`, on purpose): the band's ONE extra chip is Late — At risk draws none.
    expect(bandChipsOf({ production: bandProductionOf(production(), true) })).toBeNull()
    expect(text).not.toContain('We are waiting for you on this order') // owr-s2-31: no generic row (moved on purpose)
    // owb-po-lm3 (LOOK MATCH, design `placeWords()`): in production the answer is "In production · <stage>" (a partly shipped order reads
    // its chip's "Shipped · n of m" since owb-po-lm6: order-page-lm6).
    expect(text).toContain('In production · Sewing')
    // In Italian, the same facts in Italian words.
    const it = textOf(draw({}, 'it'))
    expect(it).toContain('Confezione · 32 di 40 cuciti · 1 riga avanti')
    expect(it).not.toContain('Su questo ordine aspettiamo una vostra risposta') // owr-s2-31: no generic row (moved on purpose)
  })

  it('a section not shared is not drawn: no production section when hidden (not in production, not its order, no access)', () => {
    const text = textOf(draw({ production: { state: 'hidden', read: null } }))
    for (const words of ['We are waiting for you on this order', 'On hold since', 'Sewing ·', 'Waiting on you', 'Could not load the production']) expect(text).not.toContain(words)
    // Absent (an older caller): the same.
    expect(textOf(draw({ production: undefined }))).not.toContain('On hold since')
  })

  it('a failed read says so with Try again, only in its own place; the rest of the tab works', () => {
    const text = textOf(draw({ production: { state: 'error', read: null } }))
    expect(text).toContain('Could not load the production of this order')
    // The rest of the tab works: where it is (the order's steps) is still drawn.
    expect(text).toContain(CATALOGUE.en['portal-orders']!['tracker.title']!)
  })

  it('PW-P02 (screen): Brand Beta’s tab holds nothing of Brand Alpha, never the office’s SO- series, never a supplier or a workshop', () => {
    for (const locale of ['it', 'en'] as const) {
      const html = draw({}, locale)
      expect(scanText(html, BRAND_ALPHA), locale).toEqual([])
      expect(html.match(/\bSO-\d{4}-\d+/)?.[0] ?? null, locale).toBeNull()
      // The office's waiting words (a supplier, a workshop) never reach a customer: only You / Us.
      expect(textOf(html), locale).not.toMatch(/Waiting on (supplier|workshop|customer)|Tocca al (fornitore|terzista|cliente)/i)
    }
  })
})

describe('the rules behind it (production/model, F-PR-12a block)', () => {
  it('the stage note: the count only from + Progress, "sewing not counted" said, never 0 for an uncounted step', () => {
    expect(stageNoteOf(production(), 'en')).toBe('Sewing · 32 of 40 sewn · 1 line ahead')
    expect(stageNoteOf(production({ progress: null }), 'en')).toBe('Sewing · 1 line ahead')
    const cutting = production({ stage: { ...production().stage!, code: 'CUTTING', words: w('Cutting'), ahead: 0, aheadWords: null, sewingNotCounted: true, sewingNotCountedWords: w('Sewing not counted here') } })
    expect(stageNoteOf(cutting, 'en')).toBe('Cutting · 40 of 40 cut · Sewing not counted here')
    expect(stageNoteOf(production({ stage: null }), 'en')).toBeNull()
  })

  // ---- F-MS-105 (R13): a stage whose own count is 0 reads "Count to follow" (the domain's COUNT_TO_FOLLOW_WORDS, the list's rule),
  // never "0 of 40 sewn"; honest for a stage the floor only started, and it says nothing of who moved the stage.
  it('F-MS-105: a count of 0 reads "count to follow", never "0 of 40"; "sewing not counted" and the other counts as before', () => {
    const counts = (whole: Partial<NonNullable<ProductionOrder['progress']>['whole']>) => ({ progress: { ...production().progress!, whole: { ...production().progress!.whole, ...whole } } })
    expect(stageNoteOf(production(counts({ sewn: 0 })), 'en')).toBe('Sewing · Count to follow · 1 line ahead')
    expect(stageNoteOf(production(counts({ sewn: 0 })), 'it')).toBe('Confezione · Conteggio in arrivo · 1 riga avanti')
    const cutting = production({ ...counts({ cut: 0 }), stage: { ...production().stage!, code: 'CUTTING', words: { it: 'Taglio', en: 'Cutting' }, ahead: 0, aheadWords: null } })
    expect(stageNoteOf(cutting, 'en')).toBe('Cutting · Count to follow')
    expect(stageNoteOf(cutting, 'it')).toBe('Taglio · Conteggio in arrivo')
    for (const locale of ['en', 'it'] as const) expect(stageNoteOf(production(counts({ sewn: 0 })), locale)).not.toMatch(/\b0 (of|di) /)
    // Sewing not scanned there: still no count at all (never 0), as before.
    const notCounted = production({ ...counts({ sewn: 0 }), stage: { ...production().stage!, sewingNotCounted: true, sewingNotCountedWords: { it: 'Confezione non contata qui', en: 'Sewing not counted here' } } })
    expect(stageNoteOf(notCounted, 'en')).toBe('Sewing · Sewing not counted here · 1 line ahead')
    expect(stageNoteOf(production(counts({ sewn: 1 })), 'en')).toBe('Sewing · 1 of 40 sewn · 1 line ahead')
  })
  // ---- end F-MS-105

  it('holds keep only our curated words; Waiting for you once built (F-PR-14: built), else Home', () => {
    expect(holdsOf(production().holds, 'it').map((hold) => [hold.kind, hold.customerWords])).toEqual([
      ['BRAND', 'In pausa su vostra richiesta'],
      ['PRODUCTION', 'Materiale in arrivo'],
    ])
    expect(waitingHrefOf(PREFIX)).toBe(`${PREFIX}/waiting`)
    const unbuilt = PORTAL_AREAS.map((area) => (area.id === 'home' ? { ...area, pages: area.pages!.map((page) => ({ ...page, built: page.id !== 'home.waiting' })) } : area))
    expect(waitingHrefOf(PREFIX, unbuilt)).toBe(`${PREFIX}/`)
  })

  it('the API’s answer parses (a field the API adds never breaks the tab)', () => {
    const read = production()
    // fix-pr-2: `problem` is read since F-PR-24 (#1628); the field the API adds here is one the web does not know.
    const parsed = productionOrderSchema.parse({ ...read, gates: null, laterField: null, progress: { ...read.progress!, stages: [] } })
    expect(parsed.stage?.code).toBe('SEWING')
    // F-PR-12b reads the gates: a level that does not share them answers null.
    expect(parsed.gates).toBeNull()
    expect('laterField' in parsed).toBe(false)
  })

  it('the words exist in both languages', () => {
    for (const locale of ['it', 'en'] as const) {
      const words = CATALOGUE[locale]['portal-orders']!
      for (const key of ['production.waitingTitle', 'production.waitingSince', 'production.waitingLink', 'production.ask', 'production.failed', 'overview.strips', 'strip.deposit']) expect(words[key], `${locale} ${key}`).toBeTruthy()
    }
  })
})

// ---- F-PR-12b ------------------------------------------------------------------------------------------------------------------
/**
 * F-PR-12b — part 2 (06-tree B.2 P-ORD-gates, P-ORD-progress; walls PW-P02, PW-P03): + Progress draws the pieces of its own cells
 * per line and size from the order's production read (Cut and bundled · Sewn · Checked · Packed; "—" where a stage is not counted,
 * never 0), read again every `refreshSeconds` and said so; + Gates & dates draws its real gates, its swatch answers as approvals and
 * its own work's days from our published plan. A level that does not share a section draws none of it, and today's progress card is
 * never drawn beside the production read's. Italian portal words speak to the customer as "voi". Made-up data.
 */
/** Today's progress fixture as the production read writes it (no `stages`: the web draws the lib's stage words). */
function piecesRead(): NonNullable<ProductionOrder['progress']> {
  const read = progressRead()
  return { asOf: read.asOf, refreshSeconds: read.refreshSeconds, lines: read.lines, whole: read.whole, percent: read.percent }
}
const pieces = piecesRead()

function withPieces(): NonNullable<ProductionOrder['progress']> {
  const [first, second] = pieces.lines
  // Line 2's site does not scan sewing: its Sewn is not counted ("—"), never 0.
  const notCounted = { ...second!, sewn: null, sizes: second!.sizes.map((size) => ({ ...size, sewn: null })) }
  return { ...pieces, lines: [first!, notCounted] }
}

function gatesOf(over: Partial<ProductionGates> = {}): ProductionGates {
  return {
    gates: [
      { kind: 'PP_SAMPLE', words: w('PP sample', 'Campione di pre-produzione'), state: 'WAITING_YOU', targetDate: dayAt(3), doneOn: null },
      { kind: 'SIZE_SET', words: w('Size set', 'Set taglie'), state: 'PASSED', targetDate: dayAt(-6), doneOn: dayAt(-5) },
      { kind: 'TRIMS_IN', words: w('Trims in', 'Accessori arrivati'), state: 'WAITING_US', targetDate: null, doneOn: null },
      { kind: 'LEATHER_APPROVED', words: w('Leather approved', 'Pelle approvata'), state: 'STARTED_BEFORE', targetDate: dayAt(-2), doneOn: dayAt(-1) },
    ],
    approvals: [
      { kind: 'COLOUR', words: w('Colour', 'Colore'), state: 'APPROVED', sentOn: dayAt(-12), answeredOn: dayAt(-10) },
      { kind: 'FABRIC', words: w('Fabric', 'Tessuto'), state: 'WAITING_YOU', sentOn: dayAt(-1), answeredOn: null },
    ],
    planned: { cutStart: dayAt(4), sewStart: dayAt(6), finish: dayAt(9) },
    ...over,
  }
}

const atGates = (over: Partial<ProductionOrder> = {}) => production({ level: 'GATES', levelWords: w('+ Gates & dates', '+ Tappe e date'), progress: withPieces(), gates: gatesOf(), ...over })
const ready = (read: ProductionOrder): Partial<OrderRecordViewModel> => ({ production: { state: 'ready', read } })
const TU_FORM = /\b(tu|tuo|tua|tuoi|tue|te|ti)\b/i

describe('the order’s production on the Overview, part 2 (by level): Progress by line, Next dates', () => {
  it('+ Progress: per line and size of its own cells — Cut and bundled, "—" where sewing is not counted, never 0; updated on a timer', () => {
    const html = draw(ready(production({ progress: withPieces() })))
    const text = textOf(html)
    expect(text).toContain('Progress by line')
    expect(text).toContain('Line 1 · JKT-DEMO-01 Nero')
    expect(text).toContain('Line 2 · PNT-DEMO-02 Sabbia')
    expect(text).toContain('Cut and bundled')
    expect(text).toContain('Checked')
    // Line 1: 44 of the line's ordered cut and bundled, per size under the bars.
    expect(text).toContain(`${pieces.lines[0]!.cut} of ${pieces.lines[0]!.ordered}`)
    // Line 2's sewing is not counted here: said under its bar (and "—" in its size grid, the lib's pieceCell), never "0 of".
    expect(text).toContain('Not counted here')
    // Read again on a timer, said as such (not "Live": no scan is pushed).
    expect(text).toContain('refreshes every minute')
    expect(text).not.toContain('Live ·')
    // Offline: the time of the last good read.
    expect(textOf(draw({ ...ready(production({ progress: withPieces() })), offlineSince: at(0) }))).toContain('Offline · as of')
  })

  // pp-w2 (w2.1, L7): ONE progress card — the production read's pieces; without that read (no right: Designer and Finance; not in
  // production; its read failed) the old progress read draws the SAME grid (no second card, no old bars).
  it('the pieces are drawn once: the production read’s; without it, the old progress read in the same grid; being read, its place', () => {
    const one = textOf(draw(ready(production({ progress: withPieces() }))))
    expect(one.split('Progress by line').length - 1).toBe(1)
    expect(one).not.toContain('Counted from the floor scans')
    expect(textOf(draw({ production: { state: 'loading', read: null } }))).toContain('Loading Progress by line')
    for (const state of ['hidden', 'error'] as const) {
      const text = textOf(draw({ production: { state, read: null } }))
      expect(text.split('Progress by line').length - 1, state).toBe(1)
      expect(text, state).toContain('Line 1 · JKT-DEMO-01 Nero')
      expect(text, state).toContain('Cut and bundled')
      expect(text, state).not.toContain('Counted from the floor scans')
    }
  })

  it('a level without + Progress draws no pieces; one without + Gates & dates draws no gates (a section not shared is not drawn)', () => {
    const status = textOf(draw(ready(production({ level: 'STATUS', levelWords: w('Status only'), progress: null, gates: null }))))
    for (const words of ['Cut and bundled', 'PP sample', 'Cutting starts', 'Sewing']) expect(status).not.toContain(words)
    // owr-s2-28 (pin moved, look M-47; P/rec.js:104 `!tiles && lvl >= 1`): at the level Status the design draws no PROGRESS BY LINE at all
    // (was: the lines, each "In production"); the order's own step still says it.
    expect(status).not.toContain('Progress by line')
    expect(status).toContain('In production')
    const progress = textOf(draw(ready(production({ progress: withPieces(), gates: null }))))
    expect(progress).toContain('Cut and bundled')
    expect(progress).not.toContain('PP sample')
  })

  it('+ Gates & dates: its real gates with our state words and their days, its swatch answers as approvals, our published days', () => {
    const html = draw(ready(atGates()))
    const text = textOf(html)
    expect(text).toContain('Next dates')
    for (const words of ['PP sample', 'Size set', 'Trims in', 'Leather approved']) expect(text).toContain(words)
    for (const words of ['Waiting on you', 'Waiting on us', 'Passed', 'Started before approval']) expect(text).toContain(words)
    // Swatch answers are approvals, not gates: their own rows (sent / answered, never planned / done).
    expect(text).toContain('Sent ')
    expect(text).toContain('Colour')
    expect(text).toContain('Fabric')
    expect(text).toContain('Approved')
    // The published plan's days, said as such.
    for (const words of ['Cutting starts', 'Sewing starts', 'Production ends', 'From our published production plan']) expect(text).toContain(words)
    // Something waits on the customer: the way to what waits.
    expect(text).toContain('See what waits for you')
    expect(html).toContain(`href="${PREFIX}/waiting"`) // F-PR-14
  })

  it('nothing waits on the customer: no way to what waits; nothing planned: said in one line; no days in the plan: said', () => {
    const ours = gatesOf({ gates: gatesOf().gates.map((gate) => ({ ...gate, state: 'PASSED' as const })), approvals: [] })
    // owr-s2-31 (look round 5 M-40, moved on purpose): no generic "We are waiting for you" row any more — so no door to what waits at all
    expect(textOf(draw(ready(atGates({ gates: ours })))).match(/See what waits for you/g)?.length ?? 0).toBe(0)
    expect(textOf(draw(ready(atGates({ gates: ours, waiting: { code: 'US', words: w('Waiting on us'), since: null } }))))).not.toContain('See what waits for you')
    const none = gatesOf({ gates: [], approvals: [], planned: { cutStart: null, sewStart: null, finish: null } })
    expect(textOf(draw(ready(atGates({ gates: none }))))).toContain('No gates or dates planned for this order yet.')
    const noDays = gatesOf({ planned: { cutStart: null, sewStart: null, finish: null } })
    const text = textOf(draw(ready(atGates({ gates: noDays }))))
    expect(text).toContain('No production days in our plan yet.')
    expect(text).not.toContain('Cutting starts')
  })

  it('Italian: the same sections in Italian words, and the customer is "voi" (never "tu")', () => {
    const html = draw(ready(atGates()), 'it')
    const text = textOf(html)
    for (const words of ['Prossime date', 'Tocca a voi', 'Tocca a noi', 'Superata', 'Inizio del taglio', 'Tagliati e in fasci', 'Vedete cosa vi aspetta']) expect(text).toContain(words)
    expect(html).toContain('Avanzamento per riga')
    const words = CATALOGUE.it['portal-orders']!
    // pp-w2 dropped six dead words of these groups (26 → 20): the Overview's own words (overview.*, strip.*) join the "voi" check.
    const mine = Object.entries(words).filter(([key]) => /^(production\.(gates|approvals|planned|pieces)|overview|strip)\./.test(key))
    expect(mine.length).toBeGreaterThan(30)
    for (const [key, value] of mine) expect(value, key).not.toMatch(TU_FORM)
  })

  it('PW-P02 / PW-P03 (screen): Brand Beta’s pieces and gates hold nothing of Brand Alpha, no line, lane, load or capacity, no SO- series', () => {
    for (const locale of ['it', 'en'] as const) {
      const html = draw(ready(atGates()), locale)
      expect(scanText(html, BRAND_ALPHA), locale).toEqual([])
      expect(html.match(/\bSO-\d{4}-\d+/)?.[0] ?? null, locale).toBeNull()
      // No line load, lane, workshop or production line (a curated promise reason may say "capacity": the customer's own words).
      expect(textOf(html), locale).not.toMatch(/\b(line load|carico di linea|lane|corsia|workshop|terzista|production line|linea di produzione)\b/i)
    }
  })

  it('PW-P03 (web): a key the API never sends — a line, a lane, a load, a working-plan day — is never kept by the web', () => {
    const read = atGates()
    const answer = {
      ...read,
      gates: { ...read.gates!, gates: read.gates!.gates.map((gate) => ({ ...gate, stateWords: w('x'), productionLineId: 'line-1', overrideReason: 'office words' })), planned: { ...read.gates!.planned, lane: 'L2', load: 0.8, workingFinish: dayAt(2) } },
      progress: { ...read.progress!, lines: read.progress!.lines.map((line) => ({ ...line, lotSize: 400, workOrderId: 'wo-1' })) },
    }
    const parsed = productionOrderSchema.parse(answer)
    const keys = JSON.stringify(parsed)
    for (const key of ['productionLineId', 'overrideReason', 'stateWords', '"lane"', '"load"', 'workingFinish', 'lotSize', 'workOrderId']) expect(keys, key).not.toContain(key)
    expect(parsed.gates?.planned).toEqual(read.gates!.planned)
  })
})

describe('the rules behind it (production/model, F-PR-12b block)', () => {
  const t = (key: string, params?: Readonly<Record<string, string | number>>) => {
    const text = CATALOGUE.en['portal-orders']![key] ?? key
    return Object.entries(params ?? {}).reduce((out, [name, value]) => out.replace(`{${name}}`, String(value)), text)
  }

  it('piecesOf: one block per line, its sizes in order, a size-less piece under its own word, null kept null', () => {
    const blocks = piecesOf(withPieces(), t)
    expect(blocks.map((block) => block.label)).toEqual(['Line 1 · JKT-DEMO-01 Nero', 'Line 2 · PNT-DEMO-02 Sabbia'])
    expect(blocks[0]!.sizes.map((size) => size.size)).toEqual(pieces.lines[0]!.sizes.map((size) => size.size))
    expect(blocks[1]!.sizes.every((size) => size.sewn === null)).toBe(true)
    const mtm = piecesOf({ ...pieces, lines: [{ ...pieces.lines[0]!, style: null, colourway: null, sizes: [{ size: null, ordered: 1, cut: 1, sewn: null, inspected: 0, packed: 0 }] }] }, t)
    expect(mtm[0]!.label).toBe('Line 1 · —')
    expect(mtm[0]!.sizes[0]!.size).toBe('Made to measure')
  })

  it('gatesEmpty, gatesWaitOnYou, productionOwnsProgress', () => {
    expect(gatesEmpty(gatesOf())).toBe(false)
    expect(gatesEmpty(gatesOf({ gates: [], approvals: [], planned: { cutStart: null, sewStart: null, finish: null } }))).toBe(true)
    expect(gatesEmpty(gatesOf({ gates: [], approvals: [], planned: { cutStart: null, sewStart: null, finish: dayAt(9) } }))).toBe(false)
    expect(gatesWaitOnYou(gatesOf())).toBe(true)
    expect(gatesWaitOnYou(gatesOf({ gates: [], approvals: [{ kind: 'TRIM', words: w('Trims'), state: 'WAITING_YOU', sentOn: null, answeredOn: null }] }))).toBe(true)
    expect(gatesWaitOnYou(gatesOf({ gates: [], approvals: [] }))).toBe(false)
    expect(productionOwnsProgress({ state: 'ready' })).toBe(true)
    expect(productionOwnsProgress({ state: 'loading' })).toBe(true)
    for (const state of ['hidden', 'error'] as const) expect(productionOwnsProgress({ state })).toBe(false)
    expect(productionOwnsProgress(undefined)).toBe(false)
  })

  it('the F-PR-12b words exist in both languages, with the same keys', () => {
    const keys = (locale: 'it' | 'en') => Object.keys(CATALOGUE[locale]['portal-orders']!).filter((key) => /^production\.(gates|approvals|planned|pieces)\./.test(key)).sort()
    expect(keys('it')).toEqual(keys('en'))
    for (const key of ['production.gates.none', 'production.gates.states.WAITING_YOU', 'production.approvals.states.REFUSED', 'production.planned.hint', 'production.pieces.oneSize']) expect(keys('en')).toContain(key)
  })
})

// ---- B-SA-046b / B-SA-046c (14-change-flow §2.0 S6, S8; §2.4): a request's row says which pieces a design change is for, and whether
// an accepted request is still being carried out — a code from the API, never a step, a work order or a name ----
describe('B-SA-046b, B-SA-046c: the rows of Requests & changes on the Overview', () => {
  const base = () => requestsOf()[0]!
  const withRows = (...rows: ChangeRequest[]): Partial<OrderRecordViewModel> => ({ requests: { state: 'ready', items: rows.map((row) => ({ ...row, orderNumber: BRAND_BETA.numbers.order, customerRef: BRAND_BETA.customerRef })) } })
  const accepted = (followUp: ChangeRequest['followUp']): ChangeRequest => ({ ...base(), status: 'ACCEPTED', words: w('Accepted', 'Accettata'), answeredAt: at(-1), followUp })

  it('an accepted request reads "we are carrying it out", then "done"; an older answer keeps the API\'s words', () => {
    for (const locale of ['en', 'it'] as const) {
      expect(textOf(draw(withRows(accepted('CARRYING_OUT')), locale)), locale).toContain(locale === 'en' ? 'Accepted · we are carrying it out' : 'Accettata · la stiamo eseguendo')
      expect(textOf(draw(withRows(accepted('DONE')), locale)), locale).toContain(locale === 'en' ? 'Accepted · done' : 'Accettata · eseguita')
    }
    const older = textOf(draw(withRows(accepted(undefined))))
    expect(older).toContain('Accepted')
    expect(older).not.toMatch(/carrying it out|Accepted · done/)
    // Waiting for our answer keeps its own words, whatever a stray code says.
    expect(textOf(draw(withRows({ ...base(), followUp: 'DONE' })))).not.toContain('Accepted · done')
  })

  it('a design change says which pieces it is for; one asked before the choice says nothing about it', () => {
    const design: ChangeRequest = { ...base(), kind: 'DESIGN', kindWords: w('Design change request', 'Richiesta di modifica del design'), cells: [{ ...base().cells[0]!, size: null, before: 6, asked: 6 }], requestedDate: null, impact: { appliesTo: 'ALSO_MADE' } }
    for (const locale of ['en', 'it'] as const) expect(textOf(draw(withRows(design), locale)), locale).toContain(locale === 'en' ? 'Also pieces already made (rework may cost)' : 'Anche ai pezzi già fatti (la rilavorazione può costare)')
    expect(textOf(draw(withRows({ ...design, impact: null })))).not.toMatch(/pieces already made|not started yet/)
  })

  it("names nothing of the office or of another customer: Brand Beta's rows hold nothing of Brand Alpha", () => {
    for (const locale of ['en', 'it'] as const) expect(scanText(draw(withRows(accepted('CARRYING_OUT'), accepted('DONE')), locale), BRAND_ALPHA), locale).toEqual([])
  })
})
// ---- end B-SA-046b / B-SA-046c
