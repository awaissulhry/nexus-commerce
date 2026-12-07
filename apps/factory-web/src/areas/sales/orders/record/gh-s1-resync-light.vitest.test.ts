import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// gh-s1-resync-light (lead 43's speed sweep: the order page's 30 s resync cost 377 queries / 627 ms — every production part, the
// forecast, Money's parts on every tab): the resync reads the order once, then everything only when its version moved; else the floor's
// parts, the tab on screen and, every 4th time or on Production, the forecast.
const page = readFileSync(new URL('./OrderRecord.tsx', import.meta.url), 'utf8')
const body = page.slice(page.indexOf('  reconnectRef.current = () => {'), page.indexOf('\n  }\n', page.indexOf('  reconnectRef.current = () => {')))
const same = body.slice(body.indexOf('const tab = tabRef.current'))

describe('gh-s1-resync-light: the resync asks only what can have moved', () => {
  it('one order read first; the order and all beside it only when its version moved', () => {
    expect(body).toContain('getOrder(api, orderId)')
    expect(body).not.toContain('void load()')
    expect(body).toContain('if (!value || fresh.version > value.version) {')
  })
  it('the same version: the floor (headline, work, quality), the forecast every 4th time or on Production, never Money on another tab', () => {
    expect(same).toContain("production.again(tab === 'production' || turn % 4 === 0 ? ['headline', 'work', 'quality', 'dates'] : ['headline', 'work', 'quality'])")
    expect(same).not.toContain('PRODUCTION_PARTS')
    expect(same).toContain("if (tab === 'money') loadParts(value)")
    expect(same).toContain("if (tab === 'files') orderFiles.reload()")
    for (const floor of ['flow.actions.onBaskets?.()', 'floorAsks.again()', 'void asks.again()']) expect(same, floor).toContain(floor)
  })
})
