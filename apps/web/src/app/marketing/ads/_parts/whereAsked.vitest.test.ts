import { describe, expect, it } from 'vitest'
import { whereAsked, type AskedWhere } from './whereAsked'

const all = { channels: null, markets: null, places: null }
const w = (x: Partial<AskedWhere>): AskedWhere => {
  const places = x.places ?? [{ channel: 'AMAZON', market: 'IT' }, { channel: 'AMAZON', market: 'DE' }, { channel: 'EBAY', market: 'IT' }]
  return { choice: all, places, has: (c) => places.some((p) => p.channel.toLowerCase() === c), list: { state: 'read' }, ...x }
}
describe('what a page asks for', () => {
  it('with the list: the places that have ads, and no list of markets when all are chosen', () => {
    expect(whereAsked('amazon', w({}))).toEqual({ on: true, markets: null })
    expect(whereAsked('amazon', w({ choice: { ...all, markets: ['IT'] }, places: [{ channel: 'AMAZON', market: 'IT' }] }))).toEqual({ on: true, markets: ['IT'] })
    expect(whereAsked('ebay', w({ places: [{ channel: 'AMAZON', market: 'IT' }] }))).toEqual({ on: false, markets: null })
  })
  it('while the list is read, nothing is asked', () => {
    expect(whereAsked('amazon', w({ places: [], list: { state: 'reading' } })).on).toBe(false)
  })
  it('without the list: what the person picked, so the page asks and can say "not read"', () => {
    const lost = { places: [], list: { state: 'failed' as const } }
    expect(whereAsked('amazon', w(lost))).toEqual({ on: true, markets: null })
    expect(whereAsked('amazon', w({ ...lost, choice: { ...all, channels: ['ebay'] } })).on).toBe(false)
    expect(whereAsked('amazon', w({ ...lost, choice: { ...all, markets: ['DE'] } }))).toEqual({ on: true, markets: ['DE'] })
    expect(whereAsked('amazon', w({ ...lost, choice: { ...all, places: ['amazon-IT', 'ebay-DE'] } }))).toEqual({ on: true, markets: ['IT'] })
  })
})
