import { describe, expect, it } from 'vitest'
import { widest, withRoom, type RoomCol } from './room'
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
