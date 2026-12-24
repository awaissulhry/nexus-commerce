import { describe, expect, it } from 'vitest'
import { startCarrier } from './lastCarrier'

const LIST = [{ key: 'POSTE' }, { key: 'BRT' }, { key: 'OTHER' }]
describe('the carrier a tracking number is typed for', () => {
  it('never opens on the first name of the list', () => expect(startCarrier(LIST, null)).toBe(''))
  it('opens on the one used last, while the channel still knows it', () => {
    expect(startCarrier(LIST, 'BRT')).toBe('BRT')
    expect(startCarrier(LIST, 'GONE')).toBe('')
  })
  it('a list of one needs no choice', () => expect(startCarrier([{ key: 'OTHER' }], null)).toBe('OTHER'))
})
