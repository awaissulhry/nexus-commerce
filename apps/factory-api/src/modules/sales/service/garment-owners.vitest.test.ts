import { describe, expect, it } from 'vitest'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { daysFor, entryWallOf, garmentFor, hiddenFor, hiddenLinksOf, linkHidden, type GarmentOwners, type HiddenLinks, type OfficeSight, type Reader } from './store'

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

  it('comes to its customer without its batch nor its work order (FR-1h, review S-R1); whole to who reaches every customer; a garment of the customer’s own order keeps them', () => {
    const garment = { serial: 'MADE-UP-S-1', batchNumber: 'MADE-UP-B-STOCK', workOrderNumber: 'MADE-UP-WO-STOCK', workOrderId: '01890a5d-ac96-774b-bcce-b30209900005', owners: stock(shipped(P)) }
    expect(garmentFor(office([P]), garment)).toEqual({ garment: { ...garment, batchNumber: null, workOrderNumber: null, workOrderId: null }, hidden: null })
    expect(garmentFor({ partyId: P }, garment).garment).toMatchObject({ serial: 'MADE-UP-S-1', batchNumber: null, workOrderNumber: null, workOrderId: null })
    expect(garmentFor(office('all'), garment).garment).toBe(garment)
    expect(garmentFor(office([Q]), garment)).toEqual({ garment: null, hidden: 'OTHER_CUSTOMER' })
    // A read that has no work order id (the repair and complaint reads) gets none added.
    const withoutId = { serial: garment.serial, batchNumber: garment.batchNumber, workOrderNumber: garment.workOrderNumber, owners: garment.owners }
    expect(garmentFor(office([P]), withoutId).garment).toEqual({ ...withoutId, batchNumber: null, workOrderNumber: null })
    const own = { serial: 'MADE-UP-S-2', batchNumber: 'MADE-UP-B-P', workOrderNumber: 'MADE-UP-WO-P', owners: { ...stock(shipped(P)), workOrderPartyId: P } }
    expect(garmentFor(office([P]), own).garment).toBe(own)
  })

  it('is a word of its customer’s search entry (its serial; never the stock batch); not of another customer’s entry nor of one of no customer', async () => {
    const order = { companyId: COMPANY, partyId: null, style: { brandPartyId: null }, batchNumber: 'MADE-UP-B-STOCK' }
    const db = {
      company: { findMany: async () => [{ id: COMPANY, timezone: 'Europe/Rome' }] },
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

describe('FR-1h (re-review N-R2): the days of a case about such a garment show to its customer only when they are its own shipment’s', () => {
  const utc = (day: string) => new Date(`${day}T00:00:00.000Z`)
  const order = { companyId: COMPANY, partyId: null, style: { brandPartyId: null }, batchNumber: 'MADE-UP-B-STOCK' }
  // It left on 2 March and was delivered on 4 March (midday in Rome: the same business day).
  const db = {
    company: { findMany: async () => [{ id: COMPANY, timezone: 'Europe/Rome' }] },
    garmentSerial: {
      findMany: async () => [
        { serial: 'MADE-UP-S-1', workOrderSize: { partyId: null, workOrder: order }, shipmentLine: { shipment: { companyId: COMPANY, partyId: P, status: 'DELIVERED', shippedAt: new Date('2026-03-02T10:00:00.000Z'), deliveredAt: new Date('2026-03-04T10:00:00.000Z') } } },
      ],
    },
    workOrder: { findMany: async () => [order] },
  } as unknown as Reader
  const row = (deliveredOn: Date | null) => ({ garmentSerial: 'MADE-UP-S-1', garmentBatch: 'MADE-UP-B-STOCK', deliveredOn, legalGuaranteeEndsOn: deliveredOn ? utc('2028-01-01') : null })

  it('its customer’s desk reads the day it left or was delivered; another day (its batch’s, filled before it left) and the legal guarantee from it are not shown', async () => {
    const hidden = await hiddenLinksOf(db, office([P]), [row(null)])
    expect([...hidden.serials]).toEqual([])
    expect([...(hidden.stockDays?.get('MADE-UP-S-1') ?? [])].sort()).toEqual(['2026-03-02', '2026-03-04'])
    expect(linkHidden(row(utc('2026-03-02')), hidden)).toBe(false)
    expect(linkHidden(row(utc('2026-03-04')), hidden)).toBe(false)
    expect(linkHidden(row(utc('2026-02-10')), hidden)).toBe(true)
    expect(linkHidden(row(null), hidden)).toBe(false)
    expect(daysFor(row(utc('2026-02-10')), hidden)).toMatchObject({ deliveredOn: null, legalGuaranteeEndsOn: null })
    expect(daysFor(row(utc('2026-03-04')), hidden)).toMatchObject({ deliveredOn: utc('2026-03-04') })
    // An audit value's day (the history's): the same rule.
    expect(linkHidden({ garmentSerial: 'MADE-UP-S-1', garmentBatch: null, deliveredOn: '2026-02-10' }, hidden)).toBe(true)
    expect(linkHidden({ garmentSerial: 'MADE-UP-S-1', garmentBatch: null, deliveredOn: '2026-03-02' }, hidden)).toBe(false)
  })

  it('who reaches every customer reads every day; a serial seen whole keeps its days; a serial hidden hides them as before', async () => {
    const all = await hiddenLinksOf(db, office('all'), [row(null)])
    expect(linkHidden(row(utc('2026-02-10')), all)).toBe(false)
    const whole: HiddenLinks = { serials: new Set(), batches: new Set(), stockDays: new Map() }
    expect(linkHidden(row(utc('2026-02-10')), whole)).toBe(false)
    const ofQ = await hiddenLinksOf(db, office([Q]), [row(null)])
    expect([...ofQ.serials]).toEqual(['MADE-UP-S-1'])
    expect(linkHidden(row(utc('2026-03-04')), ofQ)).toBe(true)
  })
})
