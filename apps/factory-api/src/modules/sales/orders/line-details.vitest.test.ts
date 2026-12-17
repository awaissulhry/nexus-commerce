import { describe, expect, it } from 'vitest'
import { movedDetails, type DetailsNow } from './line-details'

const HOME = { name: 'Rider', line1: 'Via Roma 1', line2: null, postalCode: '20121', city: 'Milano', province: 'MI', country: 'IT', contactName: null, phone: null }
const line = (over: Partial<DetailsNow> = {}): DetailsNow => ({ customerNote: 'Said on the phone', materialText: null, shipTo: null, shipToAddressId: null, ...over })
const NONE = { note: false, material: false, address: false }

describe('what a change of a line\'s details moves (an office Save with nothing new is said in words, never an error)', () => {
  it('nothing: an absent part, the same words with blanks around them, a blank over nothing, the order\'s address again', () => {
    expect(movedDetails({}, line())).toEqual(NONE)
    expect(movedDetails({ customerNote: ' Said on the phone ', materialText: '  ', shipTo: null }, line())).toEqual(NONE)
    expect(movedDetails({ shipTo: { copy: HOME, addressId: null } }, line({ shipTo: HOME }))).toEqual(NONE)
  })
  it('each part that differs, a cleared one too', () => {
    expect(movedDetails({ customerNote: null }, line())).toEqual({ ...NONE, note: true })
    expect(movedDetails({ materialText: 'Kangaroo' }, line())).toEqual({ ...NONE, material: true })
    expect(movedDetails({ shipTo: { copy: HOME, addressId: null } }, line())).toEqual({ ...NONE, address: true })
    expect(movedDetails({ shipTo: null }, line({ shipTo: HOME, shipToAddressId: 'a1' }))).toEqual({ ...NONE, address: true })
    // The same words from the address book: the line then follows that entry.
    expect(movedDetails({ shipTo: { copy: HOME, addressId: 'a1' } }, line({ shipTo: HOME }))).toEqual({ ...NONE, address: true })
  })
})
