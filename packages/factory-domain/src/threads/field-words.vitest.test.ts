import { describe, expect, it } from 'vitest'
import { fieldSaid, valueCanBeSaid } from './field-words'

describe('a change in a conversation, in words', () => {
  it('a field has a name in both languages; an id is said as what it points at', () => {
    expect(fieldSaid('desiredDate', 'it')).toBe('Richiesto per')
    expect(fieldSaid('lines', 'en')).toBe('Lines')
    expect(fieldSaid('ownerId', 'it')).toBe('Responsabile')
  })
  it('a field without a name here is said as words, never as an inner name', () => {
    expect(fieldSaid('leadTimeDays', 'en')).toBe('Lead time days')
    expect(fieldSaid('someGroupId', 'en')).toBe('Some group')
  })
  it('a list, an object and an inner id are never shown', () => {
    for (const value of [[{ seq: 10 }], { a: 1 }, '3da86734-bce0-8255-b265-fdd3ba7862d4', '[{"seq":10}]']) expect(valueCanBeSaid(value)).toBe(false)
    for (const value of [null, 12, true, 'Matching gloves', '2027-05-03']) expect(valueCanBeSaid(value)).toBe(true)
  })
})
