/**
 * T8 (N2) — the Amazon and eBay upload builders send the real carrier from the tracking-carrier registry, not
 * Shipment.carrierCode ('SENDCLOUD' / 'MANUAL' went to Amazon as "Other", to eBay as 'OTHER'). Real SQL (PGlite with
 * the production schema); no channel is called (the builders only read; the XML/body are built locally).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({
  default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }),
}))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
let seq = 0

async function shipmentFor(channel: 'AMAZON' | 'EBAY', data: Record<string, unknown>) {
  seq += 1
  return inside(async () => {
    const order = await database.client.order.create({ data: {
      channel, channelOrderId: `TEST-T8B-${seq}`, marketplace: 'IT', status: 'SHIPPED', currencyCode: 'EUR', totalPrice: '10.00',
      customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: { city: 'Testville' }, fulfillmentMethod: 'MFN',
    } as never })
    return (await database.client.shipment.create({ data: { orderId: order.id, status: 'SHIPPED', shippedAt: new Date('2026-12-01T10:00:00Z'), trackingNumber: `TEST-TRK-${seq}`, ...data } as never })).id
  })
}

beforeAll(async () => { database = await formulaDatabase() }, 180_000)
afterAll(async () => { await database?.close() }, 30_000)

describe('T8 — Amazon builder', () => {
  const xmlFor = async (data: Record<string, unknown>) => {
    const { buildConfirmationInputForShipment, __test } = await import('../amazon-pushback/index.js')
    const input = await inside(async () => buildConfirmationInputForShipment(await shipmentFor('AMAZON', data)))
    return __test.buildFeedXml(input!, 'TEST-MERCHANT')
  }

  it('a Sendcloud label with a listed carrier goes as its Amazon CarrierCode, not Other', async () => {
    const xml = await xmlFor({ carrierCode: 'SENDCLOUD', trackingCarrier: 'POSTE_ITALIANE', serviceName: 'Poste Delivery Business' })
    expect(xml).toContain('<CarrierCode>Poste Italiane</CarrierCode>')
    expect(xml).not.toContain('<CarrierCode>Other</CarrierCode>')
    expect(xml).not.toContain('<CarrierName>')
  })

  it('SEUR goes as Amazon\'s case-sensitive "Seur"', async () => {
    expect(await xmlFor({ carrierCode: 'SENDCLOUD', trackingCarrier: 'SEUR' })).toContain('<CarrierCode>Seur</CarrierCode>')
  })

  it('a MANUAL shipment with an unlisted carrier goes as CarrierCode Other followed by CarrierName (never CarrierName alone); an older Buy Shipping row by its service name', async () => {
    const other = await xmlFor({ carrierCode: 'MANUAL', trackingCarrier: 'Fercam', serviceName: 'Fercam' })
    expect(other).toMatch(/<CarrierCode>Other<\/CarrierCode>\s*<CarrierName>Fercam<\/CarrierName>/)
    expect(await xmlFor({ carrierCode: 'AMAZON_BUY_SHIPPING', serviceName: 'BRT' })).toContain('<CarrierCode>BRT</CarrierCode>')
  })

  it('nothing known → the old behaviour (<CarrierCode>Other</CarrierCode>)', async () => {
    expect(await xmlFor({ carrierCode: 'SENDCLOUD' })).toContain('<CarrierCode>Other</CarrierCode>')
  })
})

describe('T8 — eBay builder', () => {
  const codeFor = async (data: Record<string, unknown>) => {
    const { buildFulfillmentInputForShipment, __test } = await import('../ebay-pushback/index.js')
    const built = await inside(async () => buildFulfillmentInputForShipment(await shipmentFor('EBAY', data)))
    return __test.ebayCarrierCode(built!.input)
  }

  it('the registry eBay code for a listed carrier, Other for one eBay does not list, OTHER when nothing is known', async () => {
    expect(await codeFor({ carrierCode: 'SENDCLOUD', trackingCarrier: 'GLS' })).toBe('GLS')
    expect(await codeFor({ carrierCode: 'SENDCLOUD', trackingCarrier: 'POSTE_ITALIANE' })).toBe('PosteItaliane')
    expect(await codeFor({ carrierCode: 'SENDCLOUD', trackingCarrier: 'BRT' })).toBe('Bartolini')
    expect(await codeFor({ carrierCode: 'SENDCLOUD', trackingCarrier: 'TNT' })).toBe('Other')
    expect(await codeFor({ carrierCode: 'MANUAL', trackingCarrier: 'Fercam' })).toBe('Other')
    expect(await codeFor({ carrierCode: 'SENDCLOUD' })).toBe('OTHER')
  })
})

describe('T8 — the MANUAL carrier body', () => {
  it('validates the key against the order\'s channel; OTHER needs a name; the old carrierName maps when it can', async () => {
    const { resolveManualCarrier } = await import('./shipment.service.js')
    expect(resolveManualCarrier({ carrier: 'brt' }, 'AMAZON')).toEqual({ stored: 'BRT', serviceName: 'BRT (Bartolini)' })
    expect(resolveManualCarrier({ carrier: 'NOPE' }, 'EBAY')).toMatchObject({ error: expect.stringContaining('not valid for EBAY') })
    expect(resolveManualCarrier({ carrier: 'OTHER' }, 'ETSY')).toMatchObject({ error: expect.any(String) })
    expect(resolveManualCarrier({ carrier: 'OTHER', carrierOther: 'gls' }, 'ETSY')).toEqual({ stored: 'GLS', serviceName: 'gls' })
    expect(resolveManualCarrier({ carrierName: 'Fercam' }, 'SHOPIFY')).toEqual({ stored: 'Fercam', serviceName: 'Fercam' })
    expect(resolveManualCarrier({}, 'SHOPIFY')).toEqual({ stored: null, serviceName: null })
  })
})
