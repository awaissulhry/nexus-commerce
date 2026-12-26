import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { stepOut, widest, withRoom, type RoomCol } from './room'
import type { Row } from './rows'

const row = (key: string, n: number | string | null) => ({ kind: 'line', key, n }) as unknown as Row, value = (r: Row) => (r as unknown as { n: number | string | null }).n

describe('room for the numbers', () => {
  it('measures only the rows that can be the widest: the biggest, the smallest under zero, the longest words', () => {
    expect(widest([row('a', 5), row('b', 900), row('c', -40), row('d', null)], value).map((r) => r.key)).toEqual(['b', 'c'])
    expect(widest([row('a', '€0.50'), row('b', '€1,234.56 low now'), row('c', '')], value).map((r) => r.key)).toEqual(['b'])
    expect(widest([], value)).toEqual([])
  })
  it('a column grows to its number, never shrinks, and a width of a person stays', () => {
    const cols = [{ colId: 'spend', width: 90 }, { colId: 'sales', width: 90 }, { colId: 'name', flex: 1, minWidth: 200 }, { headerName: 'All', children: [{ colId: 'orders', width: 80 }] }] as RoomCol[]
    const out = withRoom(cols, { spend: 120, sales: 60, orders: 100, name: 300 }, {})
    expect(out.map((c) => c.width ?? c.children?.[0]?.width ?? null)).toEqual([120, 90, null, 100])
    expect(withRoom(cols, { spend: 120 }, { spend: 70 })[0]).toBe(cols[0])
  })
})

describe('a list without room for all of its columns', () => {
  const cols = [{ colId: 'name', minWidth: 236 }, { colId: 'who', width: 116, context: { yields: 2 } }, { colId: 'bids', width: 120, context: { yields: 1 } }, { colId: 'may', width: 130 }] as RoomCol[]
  const left = (room: number | null) => stepOut(cols, room).filter((c) => !c.hide).map((c) => c.colId)
  it('lets the least needed one go first, and no more than it must', () => {
    expect([left(null), left(646), left(645), left(520)]).toEqual([['name', 'who', 'bids', 'may'], ['name', 'who', 'bids', 'may'], ['name', 'who', 'may'], ['name', 'may']])
  })
})

/** Next keeps a style file after a person leaves the page: a rule on a class of the design system may only work on the ads pages. */
it.each(['_manager/manager.css', '_one/one.css'])('%s changes nothing outside of these pages', (file) => {
  const css = readFileSync(join(__dirname, '..', file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const selectors = [...css.matchAll(/(?:^|[{};])\s*([^{};@][^{};]*)\{/g)].flatMap((m) => m[1]!.split(/,(?![^(]*\))/)).map((s) => s.trim()).filter((s) => s && !s.startsWith('@'))
  expect(selectors.length).toBeGreaterThan(20)
  expect(selectors.filter((s) => !/\.(am-|ads-long-words)/.test(s) && !/^(from|to|\d+%)$/.test(s))).toEqual([])
})
