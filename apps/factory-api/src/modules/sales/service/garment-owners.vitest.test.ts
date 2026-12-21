import { describe, expect, it } from 'vitest'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { entryWallOf, garmentFor, hiddenFor, type GarmentOwners, type OfficeSight, type Reader } from './store'

/**
 * FR-1e (fix round 2026-12-21, review N-E2): a garment of a stock work order (a work order of no customer) that has LEFT for
 * customer P is P's — P's portal, a desk limited to P and P's search entries see it — without its batch (the stock work order's,
 * every customer's). Only the shipment counts: not one still being packed, never one made for someone else. The ids are made up.
 */
const T = '01890a5d-ac96-774b-bcce-b30209900001'
const COMPANY = '01890a5d-ac96-774b-bcce-b30209900002'
const P = '01890a5d-ac96-774b-bcce-b30209900003'
const Q = '01890a5d-ac96-774b-bcce-b30209900004'
const VIEW: Permission = 'sales.service.view'

const grant = (parties: Grant['parties']): Grant => ({ permissions: [VIEW], companies: 'all', sites: 'all', parties })
const office = (parties: Grant['parties']): OfficeSight => ({ actor: { audience: 'office', tenantId: T, grants: [grant(parties)] }, permission: VIEW })
const shipped = (partyId: string, left = true): GarmentOwners['shippedTo'] => ({ companyId: COMPANY, partyId, left })
const stock = (shippedTo: GarmentOwners['shippedTo'], madeFor: string | null = null): GarmentOwners => ({ companyId: COMPANY, brandPartyId: null, workOrderPartyId: null, madeForPartyId: madeFor, shippedTo })

describe('FR-1e (review N-E2): a stock garment that left for a customer is that customer’s', () => {
  it('its customer’s desk and portal see it; another customer, a shipment not left, a garment made for someone else do not', () => {
    expect(hiddenFor(office([P]), stock(shipped(P)))).toBeNull()
    expect(hiddenFor({ partyId: P }, stock(shipped(P)))).toBeNull()
    expect(hiddenFor(office('all'), stock(shipped(P)))).toBeNull()
    expect(hiddenFor(office([Q]), stock(shipped(P)))).toBe('OTHER_CUSTOMER')
    expect(hiddenFor({ partyId: Q }, stock(shipped(P)))).toBe('OTHER_CUSTOMER')
    expect(hiddenFor(office([P]), stock(shipped(P, false)))).toBe('EVERY_CUSTOMER')
    expect(hiddenFor({ partyId: P }, stock(shipped(P, false)))).toBe('EVERY_CUSTOMER')
    expect(hiddenFor(office([P]), stock(null))).toBe('EVERY_CUSTOMER')
    expect(hiddenFor(office([P]), stock(shipped(P), Q))).toBe('OTHER_CUSTOMER')
  })

  it('comes to its customer without its batch; whole to who reaches every customer; a garment of the customer’s own order keeps it', () => {
    const garment = { serial: 'MADE-UP-S-1', batchNumber: 'MADE-UP-B-STOCK', owners: stock(shipped(P)) }
    expect(garmentFor(office([P]), garment)).toEqual({ garment: { ...garment, batchNumber: null }, hidden: null })
    expect(garmentFor({ partyId: P }, garment).garment).toMatchObject({ serial: 'MADE-UP-S-1', batchNumber: null })
    expect(garmentFor(office('all'), garment).garment).toBe(garment)
    expect(garmentFor(office([Q]), garment)).toEqual({ garment: null, hidden: 'OTHER_CUSTOMER' })
    const own = { serial: 'MADE-UP-S-2', batchNumber: 'MADE-UP-B-P', owners: { ...stock(shipped(P)), workOrderPartyId: P } }
    expect(garmentFor(office([P]), own).garment).toBe(own)
  })

  it('is a word of its customer’s search entry (its serial; never the stock batch); not of another customer’s entry nor of one of no customer', async () => {
    const order = { companyId: COMPANY, partyId: null, style: { brandPartyId: null }, batchNumber: 'MADE-UP-B-STOCK' }
    const db = {
      garmentSerial: { findMany: async () => [{ serial: 'MADE-UP-S-1', workOrderSize: { partyId: null, workOrder: order }, shipmentLine: { shipment: { companyId: COMPANY, partyId: P, status: 'DELIVERED' } } }] },
      workOrder: { findMany: async () => [order] },
    } as unknown as Reader
    const row = { garmentSerial: 'MADE-UP-S-1', garmentBatch: 'MADE-UP-B-STOCK' }
    const wallOf = await entryWallOf(db, [row])
    const ofP = wallOf(row, { companyId: COMPANY, partyId: P, everyParty: false })
    expect([...ofP.serials]).toEqual([])
    expect([...ofP.batches]).toEqual(['MADE-UP-B-STOCK'])
    expect([...wallOf(row, { companyId: COMPANY, partyId: Q, everyParty: false }).serials]).toEqual(['MADE-UP-S-1'])
    expect([...wallOf(row, { companyId: COMPANY, partyId: null, everyParty: false }).serials]).toEqual(['MADE-UP-S-1'])
    expect([...wallOf(row, { companyId: COMPANY, partyId: null, everyParty: true }).serials]).toEqual([])
  })
})
