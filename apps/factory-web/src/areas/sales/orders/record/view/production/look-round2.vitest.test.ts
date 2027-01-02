import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../../../../lib/i18n/messages'
import { ORDER_FLOW_NS } from '../../flow-words'
import { nowSentenceOf, passedOf } from '../../production/flow-now'

/**
 * owr-s2-16 step 5 — look round 2 (LF2/look/S2.md Batch C, S2-14, M-46) on the office order's Production tab, as the design (prototype
 * rec.js productionTab): Production now's sentence for an order with no basket, the route's departments as tiles and "Passed:" per
 * department only with baskets, no "Counts as of"; Problems & holds in sentences with Put on hold… and Restrict in the head; Dates & plan
 * as Wanted for · Promised · Plan says ready · Customer sees + the steps to shipping. Written; run by the lead rule (heavy.sh).
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const word = (locale: 'en' | 'it', key: string): unknown => CATALOGUE[locale][ORDER_FLOW_NS]?.[key]
const dept = (no: number, shortName: string) => ({ no, tone: 'blue' as const, icon: 'scissors', name: shortName, shortName, id: `d${no}` })
const pattern = dept(1, 'Pattern')
const cutting = dept(2, 'Cutting')
const stitching = dept(4, 'Stitching')
const basket = (id: string, at: typeof pattern | null) => ({ card: { bundleId: id, code: id, progress: { done: 1, total: 6 } }, dept: at })

describe('Production now (prototype rec.js:440-443)', () => {
  it('an order in production with no basket says "No basket yet. Print and start the work…"', () => {
    expect(nowSentenceOf({ status: 'IN_PRODUCTION', baskets: [], locale: 'en' })).toEqual({ kind: 'noBasket' })
    // owr-a-f8a (pin moved; W6): a READY order with no basket is never told to print and start — every piece is ready.
    expect(nowSentenceOf({ status: 'READY', baskets: [], locale: 'en' })).toEqual({ kind: 'allReady' })
  })
  it('Passed: per department of the route — a basket in a later column, or ready, passed it; none without baskets', () => {
    const tiles = [pattern, cutting, stitching].map((one) => ({ dept: one }))
    expect(passedOf(tiles, [basket('B-1', cutting), basket('B-2', null), basket('B-3', pattern)])?.map((entry) => [entry.dept.shortName, entry.count])).toEqual([
      ['Pattern', 2],
      ['Cutting', 1],
      ['Stitching', 1],
    ])
    expect(passedOf(tiles, [])).toBeNull()
    expect(passedOf(null, [basket('B-1', cutting)])).toBeNull()
  })
  it('the tiles and Passed only once the order has baskets; every route department a tile (an empty one too); no "Counts as of"', () => {
    const now = read('./FlowNow.tsx')
    expect(now).toContain('{hasBaskets && model.flow.departments && model.flow.departments.length > 0 ? <DeptStrip')
    expect(now).toContain('const passed = passedOf(model.flow.departments, baskets)')
    expect(now).not.toContain('productionTab.now.step.')
    // owr-s2-tiles (pin moved; P core.js:50 orderStages): only the order's routes' departments — the board beside the line routes
    expect(read('../../band/use-order-flow.ts')).toContain('setDepartments(routeTilesOf(board, routes ? new Set(routes.lines.flatMap((line) => line.steps.map((step) => step.departmentId))) : null, locale))')
    expect(read('./NowSection.tsx')).toContain('asOf={model.flow ? null')
    expect(read('./WorkOrdersSection.tsx')).toContain('asOf={work && !flowBaskets && !comes ? read!.asOf : null')
    // owr-a-f8a (pin moved; row 28, prototype rec.js:445): Rush is a toggle — "Rush…" (its reason window) / "Rush: on".
    expect(read('./FlowProduction.tsx')).toContain("<Clock size={14} aria-hidden /> {on ? f('owr.now.rushOn') : f('production.rush')}")
  })
})

describe('Problems & holds (prototype rec.js:459-462)', () => {
  const section = read('./ProblemsSection.tsx')
  it('the answer in sentences: Nothing stops this order. · No question waits for an answer. · the final check', () => {
    expect(section).toContain("<b>{stops > 0 ? f('owr.holds.stops', { count: stops }) : f('owr.holds.nothing')}</b>")
    expect(section).toContain("f('owr.holds.noQuestion')")
    expect(section).toContain('answer={flow ? flowAnswer : answer}')
  })
  it('the head: Put on hold… (the ONE Hold dialog on the domain\'s plan; hidden for who may not hold) then Restrict', () => {
    // owr-s2-27 (look round 3 M-46): the pin moved — the head door goes through holdHeadOf (who holds work; never a pale door).
    expect(section).toContain('const holdMove = flow ? holdHeadOf(holdOrderMoveOf(order, read ? (read.work ?? null) : undefined, model.workOrderActs?.can ?? null), model.can.holdWork) : null')
    expect(section).toContain('actions?.workOrderActs?.onHoldOrder?.({ number: order.number, plan: holdMove.hold.plan, units: holdMove.hold.units })')
    expect(section).toContain("<Pause size={14} aria-hidden /> {f('owr.holds.put')}")
    expect(section).not.toContain('<FloorFact ')
  })
  it('rows only: no empty sub-part, no foot row; a restricted order says so as a row', () => {
    expect(section).toContain("{!flow || stops > 0 ? <h3 className=\"fw-pt-h3\">{t('productionTab.problems.stopsTitle')}</h3> : null}")
    expect(section).toContain("{!flow && answers && answers.length === 0 && floorCount === 0 ? <Quiet>")
    expect(section).toContain("{flow && model.flow?.restrict.now ? (")
  })
})

describe('Dates & plan (prototype rec.js:452-454)', () => {
  const section = read('./DatesSection.tsx')
  it('Wanted for · Promised · Plan says ready · Customer sees, then the steps to shipping; the tiles only without the flow', () => {
    const face = section.slice(section.indexOf('{flow ? ('))
    const parts = ['<dl className="fw-flow-kv">', "f('lm.draft.wanted')", "f('lm.facts.promised')", "t('dates.planSays')", "t('productionTab.dates.sees')", '<ShipSteps '].map((part) => face.indexOf(part))
    expect(parts.every((index) => index > -1)).toBe(true)
    expect([...parts].sort((a, b) => a - b)).toEqual(parts)
    expect(section).toContain('{!flow ? <div className="fw-pt-tiles">')
  })
  it('under them only what has data: the gates, the lines\' own dates (more lines), the promise\'s moves', () => {
    expect(section).toContain('{!flow || gatesHere ? <StepsBlock')
    expect(section).toContain('{!flow || manyLines ? <ByLine')
    expect(section).toContain('{!flow || moved ? <PromiseHistory')
  })
})

describe('the words, en AND it, never the ⋯ glyph', () => {
  // owr-a-f8b (pin moved; W16 part 2, P rec.js:460): the final check's verdict left the answer ("Quality check: 2 of 3 passed." of the
  // baskets now) — owr.holds.final.* are gone, owr.holds.quality said instead; the final checks stay in the Quality sub-part.
  it.each(['owr.holds.nothing', 'owr.holds.stops_one', 'owr.holds.stops_other', 'owr.holds.noQuestion', 'owr.holds.questions_one', 'owr.holds.questions_other', 'owr.holds.quality', 'owr.holds.put', 'owr.holds.restricted', 'owr.dates.promised', 'owr.dates.moved_one', 'owr.dates.moved_other', 'owr.dates.never', 'owr.dates.none', 'owr.now.readyWord', 'owr.now.of'])('%s', (key) => {
    for (const locale of ['en', 'it'] as const) {
      expect(typeof word(locale, key), `${locale} ${key}`).toBe('string')
      expect(String(word(locale, key))).not.toContain('⋯')
    }
  })
})
