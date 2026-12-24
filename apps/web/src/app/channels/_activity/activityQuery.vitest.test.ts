import { describe, expect, it } from 'vitest'
import { askOf, filtersOf, paramsOf, savedParams, viewOf } from './activityQuery'

const at = (q: string) => viewOf(new URLSearchParams(q))
describe('the address of Activity', () => {
  it('goes there and back without words that say nothing', () => {
    expect(paramsOf(at(''))).toEqual({})
    expect(paramsOf(at('kind=push&state=wait&account=acc1&hours=720&page=2&size=50'))).toEqual({ kind: 'push', state: 'wait', account: 'acc1', hours: '720', page: '2', size: '50' })
  })
  it('takes a word it does not know as "all"', () => { expect(at('kind=nonsense&hours=13&size=7')).toMatchObject({ kind: 'all', hours: 24, size: 25 }) })
  it('asks a problem only together with its account', () => { expect(at('problem=x').problem).toBe(''); expect(at('problem=x&account=a').problem).toBe('x') })
  it('Live is everything of the last hour, whatever the time filter says', () => { expect(askOf(at('kind=live&hours=720'))).toMatchObject({ kind: '', hours: '1' }) })
  it('counts the filters for "Clear"', () => { expect(filtersOf(at(''))).toBe(0); expect(filtersOf(at('state=bad&hours=168&q=abc'))).toBe(3) })
})
describe('a link to an old log page', () => {
  it('keeps its filters', () => {
    expect(paramsOf(at('kind=call&listingId=l1&since=30d'))).toEqual({ kind: 'call', listing: 'l1', hours: '720' })
    expect(paramsOf(at('kind=call&orderId=99-1&success=false'))).toEqual({ kind: 'call', q: '99-1', state: 'bad' })
    expect(paramsOf(at('kind=push&tab=dead'))).toEqual({ kind: 'push', state: 'bad' })
    expect(paramsOf(at('kind=live&productId=p1'))).toEqual({ kind: 'live', product: 'p1' })
  })
})
describe('a search saved on an old page', () => {
  it('keeps its meaning', () => {
    expect(savedParams({ surface: 'api-calls', filters: { channel: 'EBAY', success: 'false', operation: 'getOrders' } })).toEqual({ kind: 'call', channel: 'EBAY', state: 'bad', q: 'getOrders' })
    expect(savedParams({ surface: 'webhooks', filters: { processed: 'false' } })).toEqual({ kind: 'incoming', state: 'bad' })
    expect(savedParams({ surface: 'activity', filters: { kind: 'job', state: 'bad' } })).toEqual({ kind: 'job', state: 'bad' })
  })
})
