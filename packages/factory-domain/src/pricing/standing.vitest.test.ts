import { describe, expect, it } from 'vitest'
import { afterTyped, backTo, countingPrice, type StoredAgreed } from './standing'

const THEN = new Date('2026-12-01T10:00:00.000Z')
const NOW = new Date('2026-12-20T10:00:00.000Z')
const agreed: StoredAgreed = { unitPrice: '540', state: 'AGREED', agreedAt: THEN, agreedById: 'customer', standing: null }
const me = { at: NOW, byId: 'office' }

describe('the price agreed before counts until the customer says yes to the new one', () => {
  it('a new price waits, the old yes stands beside it with its day and person', () => {
    const waits = afterTyped(agreed, { price: '550', state: 'OFFER' }, me)
    expect(waits).toEqual({ unitPrice: '550', state: 'OFFER', agreedAt: null, agreedById: null, standing: { price: '540', at: THEN, byId: 'customer' } })
    expect(countingPrice({ unitPrice: '550', state: 'OFFER', standingPrice: '540' })).toEqual({ unitPrice: '540', state: 'AGREED' })
    // A second new price: still the same yes from before.
    expect(afterTyped(waits, { price: '560', state: 'OFFER' }, me).standing).toEqual({ price: '540', at: THEN, byId: 'customer' })
  })
  it('the old price typed again, or the new one taken back: agreed as it was', () => {
    const waits = afterTyped(agreed, { price: '550', state: 'OFFER' }, me)
    expect(afterTyped(waits, { price: '540.00', state: 'OFFER' }, me)).toEqual(agreed)
    expect(backTo(waits.standing!)).toEqual(agreed)
  })
  it('agreed now: the new price is the price, nothing stands beside it', () => {
    expect(afterTyped(afterTyped(agreed, { price: '550', state: 'OFFER' }, me), { price: '545', state: 'AGREED' }, me)).toEqual({ unitPrice: '545', state: 'AGREED', agreedAt: NOW, agreedById: 'office', standing: null })
  })
  it('never agreed before: the offer prices, and nothing stands', () => {
    const first: StoredAgreed = { unitPrice: '40', state: 'OFFER', agreedAt: null, agreedById: null, standing: null }
    expect(afterTyped(first, { price: '42', state: 'OFFER' }, me).standing).toBeNull()
    expect(countingPrice({ unitPrice: '42', state: 'OFFER', standingPrice: null })).toEqual({ unitPrice: '42', state: 'OFFER' })
    expect(countingPrice({ unitPrice: '42', state: 'AGREED' })).toEqual({ unitPrice: '42', state: 'AGREED' })
  })
})
