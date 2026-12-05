import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render } from '../../../../lib/record-thread/parts/testing'
import { rolePermissions } from '../../../../shell/design-data'
import { order } from '../_demo/fixtures'
import { abilitiesOf } from '../model'
import { base } from './fixtures'
import { headMoreShown, linesReaderOf } from './lines-table'
import { oneTableModeOf } from './lines-one/adapter'
import { CONFIRMED_READ, ready } from './overview/fixtures'
import type { OrderRecordModel } from './record-model'
import { LinesTab } from './view/LinesTab'

/**
 * owr-s4-f7c-more (END RUN 20, run 47527551594; the lead's pick A, 2026-12-05: no function may be lost) — owr-s4-f7c took the Lines head's
 * "More ▾" off the design face, but the PLANNER (workorders.manage, not orders.manage) reads the READ table (oneTableModeOf: no line ⋯),
 * so Make work orders… on a confirmed order had no door left on the page (the band's ⋯ offers it only in production). The head keeps its
 * "More ▾" for a reader on the read table with an act in it; who changes lines has no head More (each line's ⋯ and the band's ⋯).
 * Close lines… and Reopen… need orders.manage (web and API manifest) = the line editor: no reader lost them.
 */

type Flow = NonNullable<OrderRecordModel['flow']>
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const FLOW = { legs: null, baskets: [] } as unknown as Flow
const value = order('CONFIRMED')
const PLANNER = rolePermissions('planner')
const planner = (): OrderRecordModel => ({ ...base('manager', value, { tab: 'lines', can: abilitiesOf(PLANNER), production: ready(CONFIRMED_READ) }).record, flow: FLOW })
const owner = (): OrderRecordModel => ({ ...base('owner', value, { tab: 'lines', production: ready(CONFIRMED_READ) }).record, flow: FLOW })
const draw = (model: OrderRecordModel) => render(createElement(LinesTab, { order: value, model }), 'en')
const HEAD_MORE = 'aria-label="More for the lines"'

describe('owr-s4-f7c-more: the design face\'s Lines head "More ▾" — a reader on the read table only', () => {
  it('the premise: the planner makes work orders but may not change lines, so the Lines tab is the read table (no line ⋯)', () => {
    expect(PLANNER).toContain('workorders.manage')
    expect(PLANNER).not.toContain('orders.manage')
    const can = abilitiesOf(PLANNER)
    expect(oneTableModeOf(value, linesReaderOf(can).writes)).toBe('confirmed')
    expect(headMoreShown(linesReaderOf(can))).toBe(true)
    expect(headMoreShown(linesReaderOf(owner().can))).toBe(false)
  })
  it('the planner sees the head\'s "More ▾" (Make work orders… inside: its only door on a confirmed order) and no line ⋯', () => {
    const html = draw(planner())
    expect(html).toContain(HEAD_MORE)
    expect(html).not.toContain('aria-label="Actions for line')
  })
  it('the line editor (the Owner) sees no head "More ▾": each line\'s ⋯ has the acts', () => {
    const html = draw(owner())
    expect(html).not.toContain(HEAD_MORE)
    expect(html).toContain('aria-label="Actions for line')
  })
  it('the older face keeps its ⋯ for both', () => {
    expect(draw({ ...planner(), flow: null })).toContain(HEAD_MORE)
    expect(draw({ ...owner(), flow: null })).toContain(HEAD_MORE)
  })
  it('the source: the answer line takes the menu; Close lines… / Reopen… stay orders.manage\'s (no other reader lost them)', () => {
    const head = read('./view/lines/LinesHead.tsx')
    expect(head).toContain('more={showMore && headMoreShown(reader) ? <Menu align="right"')
    expect(head).toContain("triggerProps={{ 'aria-label': t('lines.head.more') }} items={items} /> : null}")
    expect(read('./view/lines/LinesLook.tsx')).toContain('{more}')
    expect(head).toMatch(/if \(model\.can\.manage\) \{\n\s+const closeWait = closeLinesHeld/)
    const daily = read('../daily-model.ts')
    expect(daily).toMatch(/export function closeLinesHeld\(order: Order, can: OrderAbilities\): Phrase \| null \{\n\s+if \(!can\.manage\) return phrase\('held\.noManage'\)/)
    expect(daily).toMatch(/export function reopenHeld\(order: Order, can: OrderAbilities\): Phrase \| null \{\n\s+if \(!can\.manage\) return phrase\('held\.noManage'\)/)
  })
})
