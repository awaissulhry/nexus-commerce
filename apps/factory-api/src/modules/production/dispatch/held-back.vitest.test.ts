import { describe, expect, it } from 'vitest'
import { heldBack } from './held-back'

describe('heldBack (S5 N25): a repeat is answered from its receipt, never refused by what the first send changed', () => {
  it('gives the facts read before the command', async () => {
    const held = await heldBack(async () => ({ row: 'r1' }))
    expect(held()).toEqual({ row: 'r1' })
  })

  it('keeps a refusal until it is asked for, the same error each time', async () => {
    const refusal = new Error('Assignment not found.')
    const held = await heldBack(async () => {
      throw refusal
    })
    expect(held).toThrow(refusal)
    expect(held).toThrow(refusal)
  })
})
