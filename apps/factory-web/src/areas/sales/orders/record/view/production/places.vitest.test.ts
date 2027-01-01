import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import type { Department } from '../../../../../../lib/department/model'
import type { BasketCard } from '../../../../../../lib/production/baskets-board'
import { render, textOf } from '../../../../../../lib/record-thread/parts/testing'
import { order } from '../../../_demo/fixtures'
import { base } from '../../fixtures'
import { ready } from '../../overview/fixtures'
import { basketsLikely } from '../../production/flow-now'
import type { OrderRecordModel } from '../../record-model'
import { NowSection } from './NowSection'
import { ProblemsSection } from './ProblemsSection'
import { WorkOrdersSection } from './WorkOrdersSection'

/**
 * The top of an order's Production tab while it is read: the production read and the board of baskets come in any order. What came stands there, what did not
 * come yet has the place it will take, so the cards under it stay where they are.
 */
const STITCH = { no: 4, tone: 'cyan', icon: 'shirt', name: 'Stitching', shortName: 'Stitching', id: 'dept-4' } as unknown as Department
const PACK = { no: 6, tone: 'emerald', icon: 'package', name: 'Packing', shortName: 'Packing', id: 'dept-6' } as unknown as Department
const basket = (bundleId: string, dept: Department) => ({ card: { bundleId, code: `BN-NZ-${bundleId}`, label: 'Race suit', state: 'WORKING', progress: { done: 1, total: 6 }, flags: { problem: null } } as unknown as BasketCard, dept })
const BASKETS = [basket('0405', STITCH), basket('0406', STITCH), basket('0407', PACK)]
type Flow = NonNullable<OrderRecordModel['flow']>
const flow = (more: Partial<Flow>): Flow =>
  ({ legs: null, baskets: null, departments: null, basketsAsked: true, restrict: { may: false, now: null, busy: false, problem: null }, design: { state: null, may: false, held: null, busy: false, problem: null }, notices: { rows: null, busy: null, problem: null, may: false }, ...more }) as unknown as Flow
const THERE = { baskets: BASKETS, departments: [{ dept: STITCH, count: 2 }, { dept: PACK, count: 1 }] }
const LOADING = { status: 'loading' } as const
/** The place of the health word (lib/production HealthPill). */
const HEALTH_COMES = /role="status" aria-label="[^"]+"><span class="nds-skeleton"/
const draw = (section: typeof NowSection | typeof WorkOrdersSection | typeof ProblemsSection, status: Parameters<typeof order>[0], production: OrderRecordModel['production'], more: Partial<Flow>) => {
  const value = order(status)
  return render(createElement(section, { order: value, model: { ...base('owner', value, { tab: 'production', ...(production ? { production } : {}) }).record, production, flow: flow(more) } }))
}
const count = (html: string, part: string) => html.split(part).length - 1

describe('Production now', () => {
  it('nothing read yet: the sentence, the health word, four tiles and the line under them have their place', () => {
    const html = draw(NowSection, 'IN_PRODUCTION', LOADING, {})
    expect(html).toContain('<div class="fw-pt-flownow" aria-busy="true">')
    expect(count(html, 'class="fw-pt-tile-comes"')).toBe(4)
    expect(count(html, 'class="fw-pt-passed-comes"')).toBe(1)
    expect(html).toMatch(HEALTH_COMES)
  })

  it('the baskets come first: where the order is stands there at once, only the health word still has its place', () => {
    const html = draw(NowSection, 'IN_PRODUCTION', LOADING, THERE)
    expect(textOf(html)).toContain('Stitching now')
    expect(html).toContain('fw-dept-tile-count')
    expect(html).not.toContain('fw-pt-tile-comes')
    expect(html).toMatch(HEALTH_COMES)
  })

  it('the production read comes first: the health word stands there, the tiles still have their place; both there: no place left', () => {
    const first = draw(NowSection, 'IN_PRODUCTION', ready(), {})
    expect(first).not.toMatch(HEALTH_COMES)
    expect(count(first, 'class="fw-pt-tile-comes"')).toBe(4)
    const both = draw(NowSection, 'IN_PRODUCTION', ready(), THERE)
    expect(both).not.toMatch(/fw-pt-tile-comes|aria-busy|nds-skeleton/)
  })

  it('an order that has less to say keeps less: one that left nothing, one that was never printed only its sentence', () => {
    const gone = draw(NowSection, 'SHIPPED', LOADING, { basketsAsked: false })
    expect(gone).not.toMatch(/fw-pt-tile-comes|nds-skeleton/)
    const fresh = order('CONFIRMED')
    const unprinted = { ...fresh, lines: fresh.lines.map((line) => ({ ...line, progress: { ...line.progress, inWorkOrders: 0 } })) }
    const html = render(createElement(NowSection, { order: unprinted, model: { ...base('owner', unprinted, { tab: 'production' }).record, production: LOADING, flow: flow({}) } }))
    expect(html).not.toContain('fw-pt-tile-comes')
    expect(html).toMatch(/class="fw-kept-place" aria-hidden="true" inert="">No basket yet/)
  })

  it('a board that did not come has no place any more: it says so, also while the production read is on its way', () => {
    const html = draw(NowSection, 'IN_PRODUCTION', LOADING, { basketsProblem: 'problem.read.rate_limited' })
    expect(html).not.toContain('fw-pt-tile-comes')
    expect(textOf(html)).toContain("Couldn't load Baskets")
  })
})

describe('Baskets', () => {
  it('has one row for each line with work, and its own title, until the board is read', () => {
    const html = draw(WorkOrdersSection, 'IN_PRODUCTION', ready(), {})
    const rows = html.slice(html.indexOf('fw-flow-rows-come'), html.indexOf('fw-pt-wo-foot'))
    expect(count(rows, 'nds-skeleton')).toBe(basketsLikely(order('IN_PRODUCTION').lines))
    expect(html).not.toContain('fw-pt-wo-row')
  })

  it('the baskets stand there as soon as they are read, whatever else is', () => {
    const html = draw(WorkOrdersSection, 'IN_PRODUCTION', LOADING, THERE)
    expect(html).toContain('fw-flow-btable')
    expect(textOf(html)).toContain('B-0407')
    expect(html).not.toContain('nds-skeleton')
  })

  it('a reader without the board waits for the work orders, as before', () => {
    expect(draw(WorkOrdersSection, 'IN_PRODUCTION', LOADING, { basketsAsked: false })).toContain('class="fw-pt-skel"')
  })

  it('as many rows as lines that have a piece on a work order here, six at the most; a charge and a line that was taken out have none', () => {
    const line = (inWorkOrders: number, shipped = 0, more: object = {}) => ({ progress: { inWorkOrders, shipped }, ...more })
    expect(basketsLikely([line(3), line(2, 2), line(0), line(1, 0, { feeKind: 'SAMPLE' }), line(1, 0, { takenOut: true }), line(4, 1)])).toBe(2)
    expect(basketsLikely(Array.from({ length: 9 }, () => line(1)))).toBe(6)
  })
})

describe('Problems & holds', () => {
  it('says what stops the order only when that is read: never "Nothing stops this order." for a moment, nor after a read that failed', () => {
    expect(textOf(draw(ProblemsSection, 'IN_PRODUCTION', LOADING, THERE))).not.toContain('Nothing stops')
    expect(textOf(draw(ProblemsSection, 'IN_PRODUCTION', { status: 'failed', problem: 'problem.read.unavailable' }, THERE))).not.toContain('Nothing stops')
    expect(textOf(draw(ProblemsSection, 'IN_PRODUCTION', ready(), THERE))).toMatch(/stops? this order/)
  })
})

describe('the places are as high as what comes', () => {
  it('a tile with a picture and one without, one line on a desk and two on a phone, a row of the table and a card', () => {
    const css = readFileSync(new URL('./flow-production.css', import.meta.url), 'utf8')
    expect(css).toContain('.fw-pt-tile-comes { display: block; height: 104px; }')
    expect(css).toMatch(/@container fw-dept-strip \(max-width: 479\.98px\) \{\s+\.fw-pt-tile-comes:nth-child\(n \+ 3\) \{ height: 89px; \}/)
    expect(css).toMatch(/\.fw-flow-rows-come > span \{ display: block; height: 37px; \}/)
    expect(css).toMatch(/@container pt \(max-width: 719px\) \{\s+\.fw-pt-passed-comes \{ height: 30px; \}\s+\.fw-flow-rows-come \{ padding-top: 0; \}\s+\.fw-flow-rows-come > span \{ height: 194px; \}/)
  })
})
