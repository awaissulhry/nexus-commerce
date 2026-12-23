import { describe, expect, it } from 'vitest'
import { chatAddress, chatInAddress } from './address'

describe('a chat in an address', () => {
  it('opens the chat it names, by its name, and nothing for any other word', () => {
    const address = chatAddress({ type: 'Party', id: 'p1', label: 'Seed Studio: tax & books' })
    expect(address).toBe('/home/today?chat=Party%3Ap1%3ASeed%20Studio%3A%20tax%20%26%20books')
    expect(chatInAddress(new URL(`https://x.test${address}`).searchParams.get('chat'))).toEqual({ type: 'Party', id: 'p1', label: 'Seed Studio: tax & books' })
    expect(chatInAddress('Party:p1')).toEqual({ type: 'Party', id: 'p1', label: '' })
    expect([null, '', 'Party', 'Party:', 'User:u1'].map(chatInAddress)).toEqual([null, null, null, null, null])
  })
})
