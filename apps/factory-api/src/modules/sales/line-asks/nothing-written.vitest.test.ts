import { describe, expect, it } from 'vitest'
import { answerOf, NothingWritten } from './nothing-written'

describe('a command with nothing to write', () => {
  it('answers what its work left with; a run that wrote answers its result; another error stays an error', async () => {
    const refused = [{ key: 'r1', ok: false }]
    expect(await answerOf(async () => Promise.reject(new NothingWritten(refused)))).toBe(refused)
    expect(await answerOf(async () => ({ result: 'written' }))).toBe('written')
    await expect(answerOf(async () => Promise.reject(new Error('lost')))).rejects.toThrow('lost')
  })
})
