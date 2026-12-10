import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ShipmentRequestDetails } from './buy-shipping.js'

const resolveConnection = vi.fn(async () => ({ id: 'order-owner-not-primary' }))
const callAPI = vi.fn(async () => ({ ShippingServiceList: [] }))
const getAmazonSpClient = vi.fn(async () => ({ callAPI }))
vi.mock('../connection-resolver.service.js', () => ({ resolveConnection }))
vi.mock('../../lib/amazon-sp-client.js', () => ({ getAmazonSpClient }))
const { getEligibleShippingServices, createShipment, cancelBuyShippingShipment } = await import('./buy-shipping.js')

const SERVICE = { shippingServiceId: 'TEST-SVC-ID', shippingServiceOfferId: 'TEST-OFFER-ID' }
const details: ShipmentRequestDetails = {
  amazonOrderId: '123-4567890-1234567',
  itemList: [{ orderItemId: 'item', quantity: 1 }],
  shipFromAddress: { name: 'Sender', addressLine1: 'Street', city: 'Rome', postalCode: '00100', countryCode: 'IT' },
  weightGrams: 1000,
}

describe('Buy Shipping account routing', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('NEXUS_ENABLE_AMAZON_BUY_SHIPPING', 'true')
    resolveConnection.mockResolvedValue({ id: 'order-owner-not-primary' })
  })

  it('quotes with the account attributed to the order', async () => {
    await getEligibleShippingServices(details)
    expect(resolveConnection).toHaveBeenCalledWith({ channel: 'AMAZON', channelOrderId: details.amazonOrderId })
    expect(getAmazonSpClient).toHaveBeenCalledWith('order-owner-not-primary')
  })

  it('purchases with the account attributed to the order', async () => {
    // The minimal fixture stops after the request; routing must already be correct.
    await expect(createShipment(details, SERVICE)).rejects.toThrow('no Shipment')
    expect(getAmazonSpClient).toHaveBeenCalledWith('order-owner-not-primary')
    expect(callAPI).toHaveBeenCalledWith(expect.objectContaining({ operation: 'createShipment' }))
  })

  it('createShipment sends the service id as ShippingServiceId and the offer id as ShippingServiceOfferId (MFN v0)', async () => {
    await expect(createShipment(details, SERVICE)).rejects.toThrow('no Shipment')
    const call = (callAPI.mock.calls as unknown as Array<[{ body: Record<string, unknown> }]>).at(-1)![0]
    expect(call.body).toMatchObject({ ShippingServiceId: 'TEST-SVC-ID', ShippingServiceOfferId: 'TEST-OFFER-ID' })
  })

  it('never falls back to another account when the order owner is disconnected', async () => {
    resolveConnection.mockRejectedValueOnce(new Error('Order owner is not active'))
    await expect(createShipment(details, SERVICE)).rejects.toThrow('not active')
    expect(getAmazonSpClient).not.toHaveBeenCalled()
    expect(callAPI).not.toHaveBeenCalled()
  })

  // T12 (N6) — the void runs on the account that bought the label (resolved from the order, as the purchase), through
  // the SP client (whose every call goes through the channel gateway), with Amazon's ShipmentId.
  it('cancels with the account attributed to the order and the stored ShipmentId', async () => {
    callAPI.mockResolvedValueOnce({} as never)
    expect(await cancelBuyShippingShipment('TEST-AMZ-SHIP-1', details.amazonOrderId)).toEqual({ ok: true })
    expect(resolveConnection).toHaveBeenCalledWith({ channel: 'AMAZON', channelOrderId: details.amazonOrderId })
    expect(getAmazonSpClient).toHaveBeenCalledWith('order-owner-not-primary')
    expect(callAPI).toHaveBeenCalledWith({ operation: 'cancelShipment', endpoint: 'merchantFulfillment', path: { shipmentId: 'TEST-AMZ-SHIP-1' } })
  })

  it('a cancel Amazon refuses is definite; no answer is not; a disconnected order owner never falls back', async () => {
    callAPI.mockRejectedValueOnce(Object.assign(new Error('Shipment already picked up'), { statusCode: 400 }) as never)
    expect(await cancelBuyShippingShipment('TEST-AMZ-SHIP-2', details.amazonOrderId)).toEqual({ ok: false, reason: 'Shipment already picked up', definite: true })
    callAPI.mockRejectedValueOnce(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }) as never)
    expect(await cancelBuyShippingShipment('TEST-AMZ-SHIP-3', details.amazonOrderId)).toMatchObject({ ok: false, definite: false })
    vi.clearAllMocks()
    resolveConnection.mockRejectedValueOnce(new Error('Order owner is not active'))
    expect(await cancelBuyShippingShipment('TEST-AMZ-SHIP-4', details.amazonOrderId)).toMatchObject({ ok: false, reason: 'Order owner is not active' })
    expect(getAmazonSpClient).not.toHaveBeenCalled()
    expect(callAPI).not.toHaveBeenCalled()
  })
})
