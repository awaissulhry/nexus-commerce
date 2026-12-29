import { describe, expect, it } from 'vitest'
import { fieldSaid, valueCanBeSaid, valueSaid } from './field-words'

describe('a change in a conversation, in words', () => {
  it('a field has a name in both languages; an id is said as what it points at', () => {
    expect(fieldSaid('desiredDate', 'it')).toBe('Richiesto per')
    expect(fieldSaid('lines', 'en')).toBe('Lines')
    expect(fieldSaid('ownerId', 'it')).toBe('Responsabile')
  })
  it('a field without a name here is something else in both languages, never an inner name', () => {
    expect([fieldSaid('someGroupId', 'en'), fieldSaid('someGroupId', 'it')]).toEqual(['Something else', 'Un altro dato'])
  })
  it('an inner word is said in words, or not at all; a code, a size and a currency are said as written', () => {
    expect([valueSaid('priority', 'HIGH', 'it'), valueSaid('priority', 'URGENT', 'en')]).toEqual(['alta', 'urgent'])
    expect(valueCanBeSaid('DAMAGED_IN_TRANSIT', 'reasonCode')).toBe(false)
    expect(valueCanBeSaid('HIGH', 'priority')).toBe(true)
    for (const [field, value] of [['size', 'XL'], ['currency', 'EUR'], ['name', 'HIGH']] as const) {
      expect(valueCanBeSaid(value, field)).toBe(true)
      expect(valueSaid(field, value, 'it')).toBe(value)
    }
  })
  it('a list, an object and an inner id are never shown', () => {
    for (const value of [[{ seq: 10 }], { a: 1 }, '3da86734-bce0-8255-b265-fdd3ba7862d4', '[{"seq":10}]']) expect(valueCanBeSaid(value)).toBe(false)
    for (const value of [null, 12, true, 'Matching gloves', '2027-05-03']) expect(valueCanBeSaid(value)).toBe(true)
  })
})
