/** Outbound v2 order popup (boards O07–O10): header words, state + the one primary, menu, tabs, refusals. */
import { describe, expect, it } from 'vitest'
import { cancelReasons } from './orderModalModel'
import { refusalBanner } from './refusals'

describe('cancel: why', () => {
  it('asks three reasons, and says where the shop pays for one', () => {
    expect(cancelReasons('EBAY').map((r) => r.id)).toEqual(['buyer', 'stock', 'address'])
    expect(cancelReasons('EBAY').find((r) => r.id === 'stock')?.note).toContain('against your shop')
    expect(cancelReasons('SHOPIFY').every((r) => r.note === null)).toBe(true)
  })
})

describe('refusals (O10c)', () => {
  it('turns each API code into what happened and what to do; never shows the code', () => {
    expect(refusalBanner(409, { code: 'SHIPMENT_STATE' })).toMatchObject({ tone: 'warning', title: 'Someone else changed this parcel', reload: true })
    expect(refusalBanner(409, { code: 'ORDER_CLOSED' }).title).toBe('This order is cancelled: it gets no new shipment')
    expect(refusalBanner(502, { code: 'CARRIER_REFUSED', carrier: 'SENDCLOUD', reason: 'the parcel is already with the carrier' }).title)
      .toBe('Sendcloud refused: the parcel is already with the carrier')
    expect(refusalBanner(409, { code: 'TRACKING_ALREADY_SENT' }, { channel: 'eBay' }).title).toBe("eBay already has this parcel's tracking")
    // The server says which number stands there now.
    expect(refusalBanner(409, { code: 'TRACKING_CHANGED', error: 'Somebody typed the number AB12 after you opened this window.' })).toMatchObject({ title: 'Another number stands on this parcel now', desc: expect.stringContaining('AB12'), reload: true })
    for (const code of ['SHIPMENT_EXISTS', 'LABEL_STATE_UNKNOWN', 'VOID_IN_SELLER_CENTRAL', 'VOID_STATE_UNKNOWN', 'ADDRESS_INVALID']) {
      expect(JSON.stringify(refusalBanner(409, { code }))).not.toContain(code)
    }
  })

  it('an unknown refusal shows the API words; a 5xx says it may have happened', () => {
    expect(refusalBanner(400, { error: 'orderIds must be a non-empty array' })).toMatchObject({ title: 'orderIds must be a non-empty array', desc: 'Nothing was changed.' })
    expect(refusalBanner(500, null)).toMatchObject({ title: 'The server did not answer', reload: true })
  })
})
