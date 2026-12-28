/** "Hold" of Orders: when it can end, also for a late order that has no parcel yet, and what it costs at Amazon. Pure. */
import { describe, expect, it } from 'vitest'
import { amazonWords, holdEnds, lateAtAmazon, NO_END } from './holdModel'

const NOW = new Date('2026-12-28T09:00:00.000Z')
const at = (h: number) => new Date(NOW.getTime() + h * 3_600_000).toISOString()
const row = (channel: string, h: number | null) => ({ channel, shipBy: h === null ? null : { at: at(h), words: '', tone: 'neutral' as const } })

describe('when a hold can end', () => {
  const open = (shipBy: string | null, noParcel: boolean) => { const { ends, first, held } = holdEnds(shipBy, noParcel, NOW); const last = ends.find((e) => e.value === NO_END)!; return { first, held, free: !last.heldReason, times: ends.length - 1 } }
  it('🔴 a late order without a parcel: only "When I release it", and it can be pressed', () => {
    expect(open(at(-30), true)).toEqual({ first: NO_END, held: null, free: true, times: 0 })
  })
  it('an order that is not late and has no parcel: a time, as before; in the last 2 hours nothing', () => {
    expect(open(at(30), true)).toMatchObject({ first: 'latest', held: null, free: false })
    expect(open(at(1), true)).toEqual({ first: NO_END, held: 'It must ship within 2 hours: there is no time left to wait', free: false, times: 0 })
    expect(open(null, true)).toMatchObject({ held: expect.any(String), free: false })
  })
  it('a parcel is there: both, as before', () => {
    expect(open(at(30), false)).toMatchObject({ first: 'latest', held: null, free: true })
    expect(open(at(-30), false)).toEqual({ first: NO_END, held: null, free: true, times: 0 })
  })
})

describe('🔴 what it costs at Amazon', () => {
  it('counts only late Amazon orders', () => {
    expect(lateAtAmazon([row('AMAZON', -1), row('AMAZON', 5), row('AMAZON', null), row('EBAY', -9)], NOW)).toBe(1)
  })
  it('says it for one and for many, and nothing when it costs nothing', () => {
    expect(amazonWords(0, 3)).toBeNull()
    expect(amazonWords(1, 1)).toMatchObject({ title: 'Amazon counts it as shipped late', words: expect.stringContaining('late shipment rate') })
    expect([amazonWords(1, 4)!.title, amazonWords(3, 4)!.title, amazonWords(4, 4)!.title]).toEqual(['1 of them is late at Amazon', '3 of them are late at Amazon', 'All of them are late at Amazon'])
  })
})
