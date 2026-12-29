/** "Is publishing on?" in its new build (25 December 2026). */
import { describe, expect, it } from 'vitest'
import { channelCards, channelState, endRows, outcomeOf, placeWord, sentWords, switchWords, type Gate, type Rollup } from './gateModel'

const roll = (more: Partial<Rollup> = {}): Rollup => ({ channel: 'AMAZON', attempts: 100, succeeded: 97, gated: 0, failed: 3, rate_limited: 0, circuit_open: 0, timed_out: 0, success_pct: 97, ...more })
describe('is publishing on', () => {
  it('says what leaves Nexus, never a word of the server', () => {
    expect([switchWords(true, 'live'), switchWords(true, 'sandbox'), switchWords(true, 'dry-run'), switchWords(false, 'live')].map((one) => one.label)).toEqual(['On', 'Only a test shop', 'Only a rehearsal', 'Off'])
    expect([outcomeOf('circuit-open').label, outcomeOf('new-one').label, placeWord('EBAY', 'DE'), placeWord('SHOPIFY', null)]).toEqual(['Stopped after many errors', 'new-one', 'eBay Germany', 'Shopify'])
  })
  it('a channel: good, weak, stopped, or nothing sent', () => {
    expect([channelState(roll()), channelState(roll({ success_pct: 70 })), channelState(roll({ circuit_open: 1 })), channelState(roll({ attempts: 0, success_pct: null }))].map((one) => one.tone)).toEqual(['success', 'warning', 'danger', 'neutral'])
  })
  it('24 hours stand beside 7 days, and nothing is lost', () => {
    const a = { channel: 'AMAZON', mode: 'live', outcome: 'success', attempts: 5, distinct_skus: 1 }, b = { ...a, outcome: 'failed', attempts: 9, distinct_skus: 3 }
    expect(endRows([a], [b]).map((r) => [r.outcome, sentWords(r.day), sentWords(r.week)])).toEqual([['failed', '—', '9 (3 SKUs)'], ['success', '5 (1 SKU)', '—']])
  })
  it('a channel has one card, with its switch and its month', () => {
    const gate = { env: { AMAZON_PUBLISH_ENABLED: true, AMAZON_PUBLISH_MODE: 'live', EBAY_PUBLISH_ENABLED: false, EBAY_PUBLISH_MODE: 'dry-run' }, rollup30d: [roll(), roll({ channel: 'SHOPIFY' })] } as unknown as Gate
    expect(channelCards(gate).map((one) => [one.channel, one.may?.label ?? null, one.month?.attempts ?? null])).toEqual([['AMAZON', 'On', 100], ['EBAY', 'Off', null], ['SHOPIFY', null, 100]])
  })
})
