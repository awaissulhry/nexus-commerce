import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { ORDER_FLOW_NS } from './flow-words'
import { basketsAnswerOf, flowWhyOf, nowSentenceOf } from './production/flow-now'
import { rushFlagsOf, type HealthWhy } from './production/now'
import { RushButton } from './view/production/FlowProduction'

/**
 * owr-a-f8a (F8 rows 27, 28 + F18 W6 part 1, W16 part 1; prototype rec.js productionTab) — the office order's Production tab: "Ask for an
 * update" in ONE press and its flag "Update asked · time"; Rush a toggle on the order's priority URGENT and the flags "Urgent (customer)" /
 * "Rush (factory)"; the now sentence on a confirmed order (the board read for CONFIRMED) and never "Print and start the work" on a ready one;
 * the health word alone with its quiet why; the Problems & holds count. Made-up data.
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const read = (path: string): string => readFileSync(join(SRC, path), 'utf8')
const word = (locale: 'en' | 'it', key: string): unknown => CATALOGUE[locale][ORDER_FLOW_NS]?.[key]

describe('W6: the now sentence and the Baskets answer of an order with no basket', () => {
  it('confirmed or in production: "No basket yet. Print and start the work…"; READY: every piece is ready; part shipped: no sentence', () => {
    expect(nowSentenceOf({ status: 'CONFIRMED', baskets: [], locale: 'en' })).toEqual({ kind: 'noBasket' })
    expect(nowSentenceOf({ status: 'IN_PRODUCTION', baskets: [], locale: 'en' })).toEqual({ kind: 'noBasket' })
    expect(nowSentenceOf({ status: 'READY', baskets: [], locale: 'en' })).toEqual({ kind: 'allReady' })
    expect(nowSentenceOf({ status: 'PARTLY_SHIPPED', baskets: [], locale: 'en' })).toEqual({ kind: 'none' })
    // not read (no right, or a failed read): still no sentence
    expect(nowSentenceOf({ status: 'CONFIRMED', baskets: null, locale: 'en' })).toEqual({ kind: 'none' })
  })
  it('the Baskets answer names the lines that wait only before the work is done', () => {
    expect(basketsAnswerOf({ status: 'CONFIRMED', baskets: [], lines: ['Race suit 1'] })).toEqual({ kind: 'none', lines: ['Race suit 1'] })
    expect(basketsAnswerOf({ status: 'READY', baskets: [], lines: ['Race suit 1'] })).toEqual({ kind: 'quiet' })
    expect(basketsAnswerOf({ status: 'PARTLY_SHIPPED', baskets: [], lines: ['Race suit 1'] })).toEqual({ kind: 'quiet' })
  })
  it('the board is read for a CONFIRMED order too (the lead\'s pick 5); the Overview draws its departments only in production', () => {
    expect(read('areas/sales/orders/record/band/use-order-flow.ts')).toContain("const FLOOR_STATUSES = new Set<string>(['CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED'])")
    // Overview's Where card: its tiles and its stage word stay an order-in-production thing (no strip on a confirmed order).
    expect(read('areas/sales/orders/record/view/overview/FlowParts.tsx')).toContain("{life === 'IN_PRODUCTION' && departments && departments.length > 0 ? <DeptStrip tiles={departments} kind=\"baskets\" /> : null}")
    // gh-s1-walk2-order (E19): a confirmed order printed already says "Confirmed · Printed" (confirmedPlaceKeysOf), else waits for the print.
    expect(read('areas/sales/orders/record/view/overview/WhereCard.tsx')).toContain("const place = life.life === 'CONFIRMED' ? confirmedPlaceKeysOf(printed).map((key) => cells.life(key)).join(' · ')")
    expect(read('areas/sales/orders/record/band/view/BandStateChip.tsx')).toContain("const lead = life.life === 'IN_PRODUCTION' ? leadOf(baskets) : null")
  })
})

describe('W6: the health word alone and its quiet why (P rec.js:410-414 healthOf)', () => {
  // owr-a-f8b (pin moved): + `problems` — the floor's open problems (P's "N problems on the floor.", owr-a-f8b's own case)
  const base = { promise: '2026-12-17', stops: 0, problems: 0, floorAsks: 0, today: '2026-12-05', status: 'IN_PRODUCTION' }
  const lineLate: HealthWhy = { kind: 'lineLate', line: 'RS-01 · Red', finish: '2026-12-20', days: 3, promise: '2026-12-17' }
  const plain: HealthWhy = { kind: 'fromDates', plan: null, promise: '2026-12-17' }
  it('Late: "It was promised for …" (the read\'s own sentence only when no promise is known)', () => {
    expect(flowWhyOf({ ...base, health: 'LATE', why: { kind: 'late', promise: '2026-12-17', open: 4 } })).toEqual({ kind: 'promised', promise: '2026-12-17' })
    expect(flowWhyOf({ ...base, promise: null, health: 'LATE', why: null })).toBeNull()
  })
  it('On track: Problems & holds\' own count — "Nothing stops this order." or how many things stop it', () => {
    expect(flowWhyOf({ ...base, health: 'ON_TRACK', why: null })).toEqual({ kind: 'stops', count: 0 })
    expect(flowWhyOf({ ...base, stops: 2, health: 'ON_TRACK', why: null })).toEqual({ kind: 'stops', count: 2 })
  })
  it('At risk: the read\'s own reason first; only where it names none, the floor\'s asks, then a promise in 3 days or less', () => {
    expect(flowWhyOf({ ...base, floorAsks: 2, health: 'AT_RISK', why: lineLate })).toEqual({ kind: 'read', why: lineLate })
    expect(flowWhyOf({ ...base, floorAsks: 2, health: 'AT_RISK', why: plain })).toEqual({ kind: 'floorAsks', count: 2 })
    expect(flowWhyOf({ ...base, promise: '2026-12-07', health: 'AT_RISK', why: plain })).toEqual({ kind: 'soon', days: 2 })
    expect(flowWhyOf({ ...base, promise: '2026-12-05', health: 'AT_RISK', why: plain })).toEqual({ kind: 'soon', days: 0 })
    // far promise, or an order already READY: the read's plain line
    expect(flowWhyOf({ ...base, health: 'AT_RISK', why: plain })).toEqual({ kind: 'read', why: plain })
    expect(flowWhyOf({ ...base, status: 'READY', promise: '2026-12-07', health: 'AT_RISK', why: plain })).toEqual({ kind: 'read', why: plain })
  })
  it('No date: the read\'s own sentence', () => {
    expect(flowWhyOf({ ...base, health: 'NO_DATE', why: { kind: 'noDate' } })).toEqual({ kind: 'read', why: { kind: 'noDate' } })
  })
  it('the view: the pill says the word only (no days, no popover), the why beside it in the quiet line; both faces share the why words', () => {
    const flow = read('areas/sales/orders/record/view/production/FlowNow.tsx')
    expect(flow).toContain('<HealthPill face="office" {...healthInputOf(order, headline, read?.dates ?? null)} daysLate={null} explain={false} />')
    expect(flow).toContain('{whyWords ? <span className="fw-pt-sub">{whyWords}</span> : null}')
    expect(flow).toContain("return why.count > 0 ? f('owr.holds.stops', { count: why.count }) : f('owr.holds.nothing')")
    expect(flow).toContain('stops: whereStripsOf(order, read, model.depth?.approval?.value ?? null, orderWaitingOf(order, model, locale)).strips.length + gatesOf(model.links).length')
    expect(read('areas/sales/orders/record/view/production/NowSection.tsx')).toContain('const whyWords = useHealthWhyWords()')
  })
})

describe('row 28: Rush a toggle on the order\'s priority URGENT; the flags under Production now (P rec.js:424, :445-446)', () => {
  it('the flags: the customer\'s urgency; our rush = the priority URGENT or a work order\'s rush', () => {
    expect(rushFlagsOf({ customer: true, rush: false, priority: null }, 'NORMAL')).toEqual({ customer: true, rush: false })
    expect(rushFlagsOf({ customer: false, rush: false, priority: null }, 'URGENT')).toEqual({ customer: false, rush: true })
    expect(rushFlagsOf({ customer: false, rush: true, priority: null }, 'HIGH')).toEqual({ customer: false, rush: true })
    expect(rushFlagsOf(null, undefined)).toEqual({ customer: false, rush: false })
  })
  it('the button: off "Rush…" (its reason window), on "Rush: on", aria-pressed, in English and Italian', () => {
    const html = (on: boolean, locale: 'en' | 'it') => render(createElement(RushButton, { on, onRush: () => undefined }), locale)
    expect(html(false, 'en')).toContain('aria-pressed="false"')
    expect(textOf(html(false, 'en'))).toBe('Rush…')
    expect(html(true, 'en')).toContain('aria-pressed="true"')
    expect(textOf(html(true, 'en'))).toBe('Rush: on')
    expect(textOf(html(false, 'it'))).toBe('Urgente…')
    expect(textOf(html(true, 'it'))).toBe('Urgente: attivo')
  })
  it('the wiring: on from the depth\'s read; off → the URGENT dialog, on → ONE press to Normal (the depth\'s own write, no reason)', () => {
    const now = read('areas/sales/orders/record/view/production/NowSection.tsx')
    expect(now).toContain("const rushOn = model.depth?.depth.value?.priority.level === 'URGENT'")
    expect(now).toContain("onRush={() => (rushOn ? actions?.depth?.onPriorityLevel?.('NORMAL') : actions?.depth?.onDialog?.({ kind: 'priority', level: 'URGENT', reason: '' }))}")
    const depth = read('areas/sales/orders/depth/use-order-depth.ts')
    expect(depth).toContain("await setPriority(api, order.id, { version: version(), ...priorityBody(level, '') }, key)")
    expect(depth).toContain("onPriorityLevel?: (level: Exclude<PriorityLevel, 'URGENT'>) => void")
    const flow = read('areas/sales/orders/record/view/production/FlowNow.tsx')
    expect(flow).toContain('const flags = rushFlagsOf(urgencyOf(headline, read?.work ?? null), model.depth?.depth.value?.priority.level ?? headline?.urgency.officePriority.level)')
    expect(flow).toContain("<Clock size={12} aria-hidden /> {t('productionTab.now.urgentCustomer')}")
    expect(flow).toContain("<Clock size={12} aria-hidden /> {t('productionTab.now.rush')}")
  })
})

describe('row 27: "Ask for an update" in ONE press; an open ask is the flag "Update asked · time" (P rec.js:419-423, :445)', () => {
  it('the view: the flag from the asks the page holds (asksOf … open), else the one-press door; no door while the asks are read', () => {
    const now = read('areas/sales/orders/record/view/production/NowSection.tsx')
    expect(now).toContain('const openAsk = asksRead?.value ? asksOf(asksRead.value.issues).open : null')
    expect(now).toContain("<Tag key=\"asked\" tone=\"info\" title={f('owr.now.askedHint')}>")
    expect(now).toContain("{f('owr.now.asked', { at: formatDayTime(openAsk.at, { locale }) })}")
    expect(now).toContain("onClick={() => actions?.people?.onAskNow?.(f('owr.now.askText'))}")
    // the note dialog stays: the older face's doors (and the band's ⋯, Overview's People card) still open it
    expect(now).toContain('onAsk={mayAsk ? ask : null}')
    expect(now).not.toMatch(/from '[^']*(use-order-asks|notes\/api)'/)
  })
  it('the container: the note dialog\'s own route, its supervisor asked, an answer needed; the asks read again inside the one write', () => {
    const band = read('areas/sales/orders/record/use-band-acts.ts')
    expect(band).toContain("await writeNotes(api, { records: [{ type: 'SalesOrder', id: value.id }], body, mentions: [], askSupervisor: true, needsAnswer: true, namesNoOtherCustomer: false }, newIdempotencyKey())")
    expect(band).toContain('await input.againAsks?.()')
    expect(read('areas/sales/orders/record/production/use-order-asks.ts')).toContain('readonly again: () => Promise<void>')
  })
  it('the browser stage presses it and waits for the flag (th9 step 12)', () => {
    const stage = readFileSync(join(SRC, '../tests/golden-flow/th9-order-page.ts'), 'utf8')
    expect(stage).toContain("const asked = await answerOf(sales.page, 'POST', /^\\/production\\/notes$/, () => press(ask))")
    expect(stage).toContain("await seen(now.getByText(new RegExp(escape(lead(FLOW('owr.now.asked'))))).first(), 60_000)")
  })
})

describe('W16: the Problems & holds count (P rec.js:459)', () => {
  it('what stops the order and the floor\'s asks that wait; none: no chip; the design face only', () => {
    expect(read('areas/sales/orders/record/view/production/ProblemsSection.tsx')).toContain('count={flow ? stops + floorCount || null : undefined}')
  })
})

describe('the new words, en AND it, never the ⋯ glyph', () => {
  it.each(['owr.now.asked', 'owr.now.askedHint', 'owr.now.askText', 'owr.now.rushOn', 'owr.now.why.late', 'owr.now.why.asks_one', 'owr.now.why.asks_other', 'owr.now.why.soon_one', 'owr.now.why.soon_other', 'production.rush', 'owr.holds.nothing', 'owr.holds.stops_one', 'owr.holds.stops_other'])('%s', (key) => {
    for (const locale of ['en', 'it'] as const) {
      expect(typeof word(locale, key), `${locale} ${key}`).toBe('string')
      expect(String(word(locale, key))).not.toContain('⋯')
    }
  })
})
