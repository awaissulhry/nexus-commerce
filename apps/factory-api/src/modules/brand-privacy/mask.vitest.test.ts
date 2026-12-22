import { describe, expect, it } from 'vitest'
import { SEES_ALL, SEES_NOTHING } from '@nexus/factory-domain/brand-privacy/rules'
import { lineShipToInput, lineShipToRead } from '../sales/portal-ordering/grid-schemas'
import { HIDDEN_ADDRESS, lineAddressFor, orderAddressesFor } from './mask'

/** N22 (session 6): a line's own delivery address for a reader the brand does not share addresses with. Made-up addresses only. */
const ADDRESS = { name: 'Made-up Rider', line1: 'Via Esempio 1', postalCode: '00000', city: 'Seedville', country: 'IT' }

describe('lineAddressFor', () => {
  it('a line with its own address: the marker in its place, and no address-book id', () => {
    const line = { id: 'l1', shipTo: ADDRESS, shipToAddressId: 'a1', note: 'x' }
    expect(lineAddressFor(line, SEES_NOTHING)).toEqual({ id: 'l1', shipTo: HIDDEN_ADDRESS, note: 'x' })
  })

  it('a line with only its address-book id is its own address too', () => {
    expect(lineAddressFor({ id: 'l1', shipTo: null, shipToAddressId: 'a1' }, SEES_NOTHING)).toEqual({ id: 'l1', shipTo: HIDDEN_ADDRESS })
  })

  it('a line as the order stays as the order; a line read without the field stays without it', () => {
    expect(lineAddressFor({ id: 'l1', shipTo: null, shipToAddressId: null }, SEES_NOTHING)).toEqual({ id: 'l1', shipTo: null })
    expect(lineAddressFor({ id: 'l1' }, SEES_NOTHING)).toEqual({ id: 'l1' })
  })

  it('the address asked for a line reads as not asked; a reader who sees addresses reads the line as it is', () => {
    const line = { id: 'l1', shipTo: ADDRESS, shipToAddressId: null, status: { code: 'CHANGE_ASKED', asked: { shipTo: { asked: ADDRESS, addressId: null } } } }
    expect(lineAddressFor(line, SEES_NOTHING)).toEqual({ id: 'l1', shipTo: HIDDEN_ADDRESS, status: { code: 'CHANGE_ASKED', asked: { shipTo: null } } })
    expect(lineAddressFor(line, SEES_ALL)).toBe(line)
  })

  it('the factory\'s designer reads a shared address without its person, on the order and on its lines', () => {
    const person = { contactName: 'Made-up Rita', phone: '+39 000 0000' }
    const bare = { ...ADDRESS, contactName: null, phone: null }
    const sees = { address: true, people: false } as const
    const order = { billTo: { ...ADDRESS, ...person }, shipTo: { ...ADDRESS, ...person }, lines: [{ id: 'l1', shipTo: { ...ADDRESS, ...person }, shipToAddressId: null }] }
    expect(orderAddressesFor(order, sees)).toMatchObject({ billTo: bare, shipTo: bare, lines: [{ id: 'l1', shipTo: bare }] })
  })

  it("an order's lines get the same", () => {
    const order = { billTo: ADDRESS, shipTo: ADDRESS, lines: [{ id: 'l1', shipTo: ADDRESS, shipToAddressId: null }, { id: 'l2', shipTo: null, shipToAddressId: null }] }
    expect(orderAddressesFor(order, SEES_NOTHING).lines).toEqual([{ id: 'l1', shipTo: HIDDEN_ADDRESS }, { id: 'l2', shipTo: null }])
  })
})

describe('the contracts', () => {
  it('a line read carries the address or the marker, nothing else', () => {
    expect(lineShipToRead.safeParse(HIDDEN_ADDRESS).success).toBe(true)
    expect(lineShipToRead.safeParse(ADDRESS).success).toBe(true)
    expect(lineShipToRead.safeParse({ hidden: false }).success).toBe(false)
  })

  it('a write that holds the marker is refused', () => {
    expect(lineShipToInput.safeParse(HIDDEN_ADDRESS).success).toBe(false)
    expect(lineShipToInput.safeParse({ ...ADDRESS, hidden: true }).success).toBe(false)
    expect(lineShipToInput.safeParse(ADDRESS).success).toBe(true)
  })
})
