/** Is a sale day ready: what could not be read is never "ready". Made-up names and numbers. */
import { describe, expect, it, vi } from 'vitest'
import type { AdsCalDate } from '@nexus/shared/ads-calendar'

vi.mock('../../../db.js', () => ({ default: {} }))
import { readyOf } from './calendar.js'

const sale = { id: 'event:e', kind: 'sale', name: 'Fair', from: '2026-06-01', to: '2026-06-03' } as AdsCalDate, lamp = (stock: { units: number } | null) => ({ id: 'p', costMissing: 0, stock })
const of = (clashes: number | null, stock: { units: number } | null) => Object.fromEntries(readyOf(sale, [sale], [lamp(stock)], clashes, new Map()).checks.map((c) => [c.id, [c.ok, c.n, c.of]]))

describe('the checks before a sale day', () => {
  it('stock there and no clash', () => expect(of(0, { units: 9 })).toMatchObject({ stock: [true, 1, 1], clash: [true, 0, null] }))
  it('🔴 the stock was not read: neither the stock nor "no clash" is ready, and no number stands there', () => expect(of(null, null)).toMatchObject({ stock: [false, null, null], clash: [false, null, null], cost: [true, 1, 1] }))
})
