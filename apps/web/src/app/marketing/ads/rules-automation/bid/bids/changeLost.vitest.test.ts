import { describe, expect, it } from 'vitest'
import { sentLine } from './changeModel'

describe('the answer was lost, and Nexus had the press', () => {
  const say = (known: number, n: number) => sentLine(Array.from({ length: n }, () => ({ ok: true, verb: 'sent' })), { known, kept: 0, undone: null, left: known ? n : 0, queued: known ? Array.from({ length: n }, () => ({ queueId: 'p', pressId: 'p', stopAt: 20_000 })) : [], now: 0 }).line
  it('says how many wait, and never counts what it cannot know', () => {
    expect(say(3, 3)).toBe('Nexus got it, and nothing was sent twice. All 3 wait to go. You can stop them for 20 seconds.')
    expect(say(2, 3)).toBe('Nexus got it, and nothing was sent twice. 2 of 3 wait to go: the list shows which. You can stop them for 20 seconds.')
    expect(say(0, 1)).toBe('Nexus got it, and nothing was sent twice. Nothing of it waits: the list shows what changed.')
  })
})
