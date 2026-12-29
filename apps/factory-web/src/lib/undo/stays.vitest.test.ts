import { describe, expect, it } from 'vitest'
import { staysOpen } from './stays'

describe('a done-word that stays until it is closed', () => {
  const keys = ['notice.linkHanded', 'notice.chased']
  it('is one of the page’s own words that ask something, or tell of what cannot be taken back', () => {
    expect(staysOpen(keys, { key: 'notice.linkHanded' })).toBe(true)
    expect(staysOpen(keys, { key: 'notice.saved' })).toBe(false)
  })
  it('is known with the name of its catalogue, and among several words', () => {
    expect(staysOpen(keys, { key: 'purchasing-orders-depth:notice.chased' })).toBe(true)
    expect(staysOpen(keys, [{ key: 'notice.saved' }, { key: 'notice.chased' }])).toBe(true)
  })
  it('can be a whole family of words', () => {
    expect(staysOpen(['bank.'], { key: 'bank.done.proposed' })).toBe(true)
    expect(staysOpen(['bank.'], { key: 'banking' })).toBe(false)
  })
  it('is never one without a key', () => {
    expect(staysOpen(keys, null)).toBe(false)
    expect(staysOpen(keys, 'Saved.')).toBe(false)
  })
})
