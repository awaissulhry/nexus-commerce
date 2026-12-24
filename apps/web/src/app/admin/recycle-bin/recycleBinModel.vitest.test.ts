import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ageWords, askTitle, daysOf, doneWords, things } from './recycleBinModel'

const plan = (goes: number, stays = 0) => ({ kind: 'order' as const, more: false,
  goes: Array.from({ length: goes }, (_, i) => ({ id: `g${i}`, label: `Order ${i}`, detail: null, deletedAt: '2026-12-01T00:00:00Z' })),
  stays: Array.from({ length: stays }, (_, i) => ({ id: `s${i}`, label: `Order ${i}`, reason: 'x' })) })

describe('the recycle bin page', () => {
  it('counts in the words of each kind', () => {
    expect([things('product', 1), things('order', 2), things('purchaseOrder', 1200)]).toEqual(['1 product', '2 orders', '1,200 purchase orders'])
    expect(askTitle(plan(3))).toBe('Delete 3 orders for good?')
    expect(askTitle(plan(0, 2))).toBe('Nothing can be deleted for good')
    expect(doneWords('order', 3, 1)).toBe('3 orders deleted for good. 1 stays.')
    expect(doneWords('order', 0, 2)).toBe('Nothing was deleted. 2 stay.')
  })
  it('says how old the oldest is', () => {
    const now = Date.parse('2026-12-24T12:00:00Z')
    expect([ageWords('2026-12-24T01:00:00Z', now), ageWords('2026-12-23T01:00:00Z', now), ageWords('2026-12-04T01:00:00Z', now), ageWords(null, now)]).toEqual(['today', 'yesterday', '20 days ago', ''])
  })
  it('takes only a whole number of days: an empty field is never 0 (it was: everything in the bin)', () => {
    expect([daysOf('30'), daysOf(' 0 '), daysOf(''), daysOf('-1'), daysOf('1.5'), daysOf('abc')]).toEqual([30, 0, null, null, null, null])
  })
  it('🔴 asks only /api addresses: the web passes no other address on to the server', () => {
    const page = readFileSync(join(__dirname, 'RecycleBinClient.tsx'), 'utf8')
    expect(page).toMatch(/\/api\/admin\/recycle-bin\//)
    expect(page).not.toMatch(/getBackendUrl\(\)\}\/admin\//)
    expect(page).not.toMatch(/window\.confirm/)
  })
})
