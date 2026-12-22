import { describe, expect, it } from 'vitest'
import { partnerTemplateOf } from '../auth/roles/templates'
import { addressFor, designerSees, HIDDEN_ADDRESS, isBrandPaper, isDesignerShareWhat, isHiddenAddress, PRIVACY_WORDS, readsAsDesigner, SEES_ALL, SEES_NOTHING, withoutPerson, type DesignerShareFact } from './rules'

/** N22 (owner round 2026-12-17, session 6): what a designer sees, in every case. */
const ORDER = { recordType: 'SalesOrder', recordId: 'order-1' } as const
const REQUEST = { recordType: 'PortalOrderRequest', recordId: 'request-1' } as const
const OTHER = { recordType: 'SalesOrder', recordId: 'order-2' } as const
const share = (what: DesignerShareFact['what'], record: { recordType: string; recordId: string } | null = null, endedAt: string | null = null): DesignerShareFact => ({ what, recordType: record?.recordType ?? null, recordId: record?.recordId ?? null, endedAt })

describe('designerSees', () => {
  it('a person who is no designer sees every address and contact, whatever is shared; a price never comes from this rule', () => {
    expect(designerSees({ isDesigner: false, shares: [], records: [ORDER] })).toEqual(SEES_ALL)
    expect(designerSees({ isDesigner: false, shares: [share('PRICE')] })).toEqual({ priceShared: false, address: true, endCustomer: true })
  })

  it('a designer sees none of the three from the start', () => {
    expect(designerSees({ isDesigner: true, shares: [], records: [ORDER, REQUEST] })).toEqual(SEES_NOTHING)
  })

  it('an "always" share opens that thing on every order and for the brand as a whole, never another thing', () => {
    const shares = [share('ADDRESS')]
    for (const records of [[ORDER], [OTHER], [REQUEST], []]) expect(designerSees({ isDesigner: true, shares, records })).toEqual({ priceShared: false, address: true, endCustomer: false })
  })

  it('a share on one order opens that order only, with the request it came from; never the brand as a whole', () => {
    const shares = [share('PRICE', ORDER), share('END_CUSTOMER', REQUEST)]
    expect(designerSees({ isDesigner: true, shares, records: [ORDER, REQUEST] })).toEqual({ priceShared: true, address: false, endCustomer: true })
    expect(designerSees({ isDesigner: true, shares, records: [OTHER] })).toEqual(SEES_NOTHING)
    expect(designerSees({ isDesigner: true, shares })).toEqual(SEES_NOTHING)
  })

  it('a share that ended opens nothing; a new one beside it does', () => {
    const ended = share('ADDRESS', null, '2026-12-17T10:00:00.000Z')
    expect(designerSees({ isDesigner: true, shares: [ended], records: [ORDER] })).toEqual(SEES_NOTHING)
    expect(designerSees({ isDesigner: true, shares: [ended, share('ADDRESS')], records: [ORDER] }).address).toBe(true)
  })

  it('a record id alone never matches: its type counts too; a half-named share opens nothing', () => {
    expect(designerSees({ isDesigner: true, shares: [share('PRICE', { recordType: 'PortalOrderRequest', recordId: ORDER.recordId })], records: [ORDER] })).toEqual(SEES_NOTHING)
    expect(designerSees({ isDesigner: true, shares: [{ what: 'PRICE', recordType: 'SalesOrder', recordId: null, endedAt: null }], records: [ORDER] })).toEqual(SEES_NOTHING)
  })
})

describe('who reads as a designer', () => {
  it('the customer Designer; no other customer role', () => {
    expect(readsAsDesigner(partnerTemplateOf('customer-designer')!.permissions)).toBe(true)
    for (const key of ['customer-admin', 'customer-buyer', 'customer-finance', 'customer-quality', 'customer-production', 'customer-viewer']) expect(readsAsDesigner(partnerTemplateOf(key)!.permissions), key).toBe(false)
  })

  it('a person with two roles reads by the wider one; a person without any reads as a designer', () => {
    expect(readsAsDesigner([...partnerTemplateOf('customer-designer')!.permissions, ...partnerTemplateOf('customer-buyer')!.permissions])).toBe(false)
    expect(readsAsDesigner([])).toBe(true)
  })
})

describe('the marker of a hidden address', () => {
  it('stands for an address the reader may not see; an address that is not there stays "to follow"', () => {
    const address = { name: 'Seed Racing', city: 'Modena' }
    expect(addressFor(address, SEES_ALL)).toBe(address)
    expect(addressFor(address, SEES_NOTHING)).toBe(HIDDEN_ADDRESS)
    expect(addressFor(null, SEES_NOTHING)).toBeNull()
  })

  it('a shared address read without its person (the factory\'s designer, whatever is shared): never who receives, a phone, an e-mail, the driver\'s words', () => {
    const address = { name: 'Seed Racing', contactName: 'Made-up Rita', phone: '+39 000 0000', email: 'rita@brand.example', deliveryNotes: 'Ring Rita', line1: 'Via Esempio 1', city: 'Modena' }
    const bare = { name: 'Seed Racing', contactName: null, phone: null, email: null, deliveryNotes: null, line1: 'Via Esempio 1', city: 'Modena' }
    expect(addressFor(address, { address: true, people: false })).toEqual(bare)
    expect(withoutPerson({ city: 'Modena' })).toEqual({ city: 'Modena' }) // a field it does not have stays out
    expect(withoutPerson(null)).toBeNull()
    expect(addressFor(address, { address: false, people: false })).toBe(HIDDEN_ADDRESS)
  })

  it('is known only by its whole shape: a real address with a field of that name is an address', () => {
    expect(isHiddenAddress(HIDDEN_ADDRESS)).toBe(true)
    expect(isHiddenAddress(JSON.parse(JSON.stringify(HIDDEN_ADDRESS)))).toBe(true)
    for (const value of [null, undefined, 'hidden', [], {}, { hidden: false }, { hidden: true, city: 'Modena' }]) expect(isHiddenAddress(value)).toBe(false)
  })
})

it('every word is there in both languages; the three things are known by name', () => {
  for (const [key, words] of Object.entries(PRIVACY_WORDS)) expect(words.it.length > 0 && words.en.length > 0, key).toBe(true)
  expect(['PRICE', 'ADDRESS', 'END_CUSTOMER', 'PHONE', null].map(isDesignerShareWhat)).toEqual([true, true, true, false, false])
})

describe('a shipment\u2019s papers', () => {
  it('a shipment, a parcel and a DDT of a shipment, a repair or a return are the brand\u2019s; a workshop\u2019s or a supplier\u2019s DDT is not', () => {
    expect(isBrandPaper('Shipment')).toBe(true)
    expect(isBrandPaper('Parcel')).toBe(true)
    expect(isBrandPaper('Package')).toBe(true)
    expect(isBrandPaper('Ddt', { shipmentId: 'shipment', sourceType: null })).toBe(true)
    expect(isBrandPaper('Ddt', { shipmentId: null, sourceType: 'RepairOrder' })).toBe(true)
    expect(isBrandPaper('Ddt', { shipmentId: null, sourceType: 'ReturnAuthorisation' })).toBe(true)
    expect(isBrandPaper('Ddt', { shipmentId: null, sourceType: 'SubcontractOrder' })).toBe(false)
    expect(isBrandPaper('Ddt', { shipmentId: null, sourceType: 'SupplierClaim' })).toBe(false)
    expect(isBrandPaper('Ddt', null)).toBe(false)
    expect(isBrandPaper('SalesOrder')).toBe(false)
  })
})
