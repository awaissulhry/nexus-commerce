import { describe, expect, it, vi } from 'vitest'
import { onceMore } from './once-more.js'

const taken = Object.assign(new Error('Unique constraint failed'), { code: 'P2002' })

describe('two saves of one thing at the same moment', () => {
  it('the second one finds the name taken, and saves once more', async () => {
    const save = vi.fn().mockRejectedValueOnce(taken).mockResolvedValueOnce('saved')
    expect([await onceMore(save), save.mock.calls.length]).toEqual(['saved', 2])
  })
  it('once more, not for ever; and any other trouble is told at once', async () => {
    const always = vi.fn().mockRejectedValue(taken), other = vi.fn().mockRejectedValue(new Error('no connection'))
    await expect(onceMore(always)).rejects.toBe(taken); await expect(onceMore(other)).rejects.toThrow('no connection')
    expect([always.mock.calls.length, other.mock.calls.length]).toEqual([2, 1])
  })
})
