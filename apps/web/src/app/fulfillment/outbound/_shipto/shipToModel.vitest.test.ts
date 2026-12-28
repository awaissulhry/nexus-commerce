import { describe, expect, it } from 'vitest'
import { AMAZON_ADDRESS_REASON, LABEL_EXISTS_REASON, formFromShipTo, missingRequired, sameForm, shipToEditHeldReason, shipToLines, type ShipTo } from './shipToModel'

const shipTo: ShipTo = { name: 'Test Receiver', company: null, line1: 'Via Test 1', line2: null, city: 'Testville', state: 'RM', postalCode: '00100', countryCode: 'IT', phone: null, edited: true }

describe('ship-to section model', () => {
  it('lines: name, street, postal code + city, state · country', () => {
    expect(shipToLines(shipTo)).toEqual(['Test Receiver', 'Via Test 1', '00100 Testville', 'RM · IT'])
    expect(shipToLines(null)).toEqual([])
  })

  it('Change address is held on Amazon orders, closed orders and once a label exists; revert is not held by Amazon', () => {
    const base = { channel: 'EBAY', status: 'PROCESSING', shipments: [{ status: 'PACKED' }] }
    expect(shipToEditHeldReason(base)).toBeNull()
    expect(shipToEditHeldReason({ ...base, channel: 'AMAZON' })).toBe(AMAZON_ADDRESS_REASON)
    expect(shipToEditHeldReason({ ...base, channel: 'AMAZON' }, true)).toBeNull()
    expect(shipToEditHeldReason({ ...base, status: 'SHIPPED' })).toMatch(/shipped/)
    expect(shipToEditHeldReason({ ...base, shipments: [{ status: 'LABEL_PRINTED', labelUrl: 'x' }] })).toBe(LABEL_EXISTS_REASON)
    expect(shipToEditHeldReason({ ...base, shipments: [{ status: 'PACKED', labelAttemptId: 'a' }] })).toBe(LABEL_EXISTS_REASON)
    expect(shipToEditHeldReason({ ...base, shipments: [{ status: 'CANCELLED', labelUrl: 'x' }] })).toBeNull()
  })

  it('the form starts from the address the labels use; the required fields are checked', () => {
    const form = formFromShipTo(shipTo)
    expect(form).toMatchObject({ name: 'Test Receiver', addressLine1: 'Via Test 1', countryCode: 'IT', addressLine2: '' })
    expect(missingRequired(form)).toBeNull()
    expect(missingRequired({ ...form, addressLine1: ' ' })).toMatch(/street/)
    expect(missingRequired({ ...form, countryCode: 'Italy' })).toMatch(/2-letter/)
  })

  it('nothing typed is no change: spaces and small letters of the country do not count', () => {
    const form = formFromShipTo(shipTo)
    expect([sameForm(form, form), sameForm({ ...form, city: ' Testville', countryCode: 'it' }, form), sameForm({ ...form, phone: '1' }, form)]).toEqual([true, true, false])
  })
})
