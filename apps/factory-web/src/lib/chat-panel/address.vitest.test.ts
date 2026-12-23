import { describe, expect, it } from 'vitest'
import { chatAddress, chatInAddress } from './address'

describe('a chat in an address', () => {
  it('opens the chat it names, by its id alone, and nothing for any other word', () => {
    const address = chatAddress({ type: 'Party', id: 'p1', label: 'Seed Studio' } as Parameters<typeof chatAddress>[0])
    expect(address).toBe('/home/today?chat=Party%3Ap1')
    expect(chatInAddress(new URL(`https://x.test${address}`).searchParams.get('chat'))).toEqual({ type: 'Party', id: 'p1', label: '' })
    expect([null, '', 'Party', 'Party:', 'User:u1'].map(chatInAddress)).toEqual([null, null, null, null, null])
  })
})
