/** Words that a person typed in a window are not thrown away by one key: what counts as not saved. Pure. */
import { describe, expect, it } from 'vitest'
import { carries, isChanged, isQuestion, leftOut, lostKind, lostWords, type Field } from './lostWords'

const words = (first: string, now: string): Field => ({ kind: 'words', first, now })
const choice = (first: string, now: string): Field => ({ kind: 'choice', first, now })

describe('what is lost when a window closes', () => {
  it('typed words are, also in a window without a main button', () => {
    expect(lostKind([words('', 'Call the buyer')], false)).toBe('words')
    expect(lostKind([words('Old', 'New')], true)).toBe('words')
  })
  it('a field that stands as it stood before is not, nor are spaces alone', () => {
    expect(lostKind([words('Old', 'Old')], true)).toBeNull()
    expect(lostKind([words('', '  ')], true)).toBeNull()
    expect(isChanged(words('Old', 'Old '))).toBe(false)
  })
  it('a changed choice counts only where a main button would save it', () => {
    expect(lostKind([choice('false', 'true')], true)).toBe('choice')
    expect(lostKind([choice('false', 'true')], false)).toBeNull()
    expect(lostKind([choice('a', 'b'), words('', 'x')], true)).toBe('words')
  })
  it('says what is not saved and how to close', () => {
    expect(lostWords('words', 'key')).toBe('Your words are not saved. Press Esc again to close.')
    expect(lostWords('words', 'press')).toBe('Your words are not saved. Press beside it again to close.')
    expect(lostWords('choice', 'pull')).toBe('Your choice is not saved. Pull it down again to close.')
  })
})

describe('what a call has saved', () => {
  it('the words that it carried, also cut, in capitals or in a text with marks', () => {
    expect(carries(JSON.stringify({ note: 'Call the buyer' }), words('', ' Call the buyer\n'))).toBe(true)
    expect(carries(JSON.stringify({ sku: 'JACKET-1' }), words('', 'jacket-1'))).toBe(true)
    expect(carries(JSON.stringify({ html: '<p>Warm <strong>and</strong> dry</p>' }), words('', '<div>Warm <b>and</b> dry</div>'))).toBe(true)
    expect(carries(JSON.stringify({ note: 'one\ntwo' }), words('', 'one\ntwo'))).toBe(true)
  })
  it('🔴 not the words that stand open beside another press', () => {
    expect(carries(JSON.stringify({ why: 'later' }), words('', 'Call the buyer'))).toBe(false)
  })
  it('a number is read before it goes out, so it counts; so does a choice, and a body nobody can read', () => {
    expect(carries(JSON.stringify({ shippingCents: 3350 }), words('', '33,50'))).toBe(true)
    expect(carries(JSON.stringify({}), choice('a', 'b'))).toBe(true)
    expect(carries(null, words('', 'Call the buyer'))).toBe(true)
  })
  it('a call that only asks saves nothing', () => {
    for (const path of ['/api/pricing/sales/check', '/api/returns/desk/1/pay-question', '/api/fulfillment/purchase-orders/plan', '/api/reviews/1/translate', '/api/orders/count?x=1']) expect([path, isQuestion(path)]).toEqual([path, true])
    for (const path of ['/api/pricing/sales', '/api/orders/1/ship-to', '/api/products/bulk-save', '/api/checks/1', '/api/fulfillment/purchase-orders/place']) expect([path, isQuestion(path)]).toEqual([path, false])
  })
})

it('advertising and the Agent Fleet stay as they are', () => {
  for (const path of ['/w/1/marketing/ads', '/w/1/marketing/ads/rules', '/w/1/settings/advertising', '/w/1/fleet/approvals']) expect([path, leftOut(path)]).toEqual([path, true])
  for (const path of ['/w/1/orders/all', '/w/1/marketing/content', '/w/1/settings/company']) expect([path, leftOut(path)]).toEqual([path, false])
})
