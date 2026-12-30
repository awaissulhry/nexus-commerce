import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { officeMessageSchema } from './api'
import { toTellAgain } from './state'
import { ownThreadMessage } from './use-record-thread'

/**
 * owr-s1-c2 (S5's look18 N10): opening order 0104's chat sent a read mark for its WORK ORDER's floor photo to the ORDER thread → 400.
 * An order chat also shows its work orders' floor notes (each on its own thread); the read mark names a message of the record's OWN
 * thread only. The office read keeps each message's thread.
 */
describe('owr-s1-c2: a read mark names a message of the chat\'s own thread only', () => {
  it('the own thread → yes; a work order\'s floor note → no; an older answer without the thread → yes (as before)', () => {
    expect(ownThreadMessage({ threadId: 't-order' }, 't-order')).toBe(true)
    expect(ownThreadMessage({ threadId: 't-wo' }, 't-order')).toBe(false)
    expect(ownThreadMessage({ threadId: 't-wo' }, undefined)).toBe(false)
    expect(ownThreadMessage({}, 't-order')).toBe(true)
  })
  it('the office read keeps each message\'s thread, and the read mark goes through the rule', () => {
    expect(officeMessageSchema.shape.threadId.parse('t-wo')).toBe('t-wo')
    expect(officeMessageSchema.shape.threadId.parse(undefined)).toBeUndefined()
    const hook = readFileSync(new URL('./use-record-thread.ts', import.meta.url), 'utf8')
    // Every message the page speaks of, the newest one and those that name the reader, is one of this very thread.
    expect(hook).toMatch(/const own = \(id: string\) => server\.messages\.find\(\(item\) => item\.id === id && ownThreadMessage\(item, server\.thread\?\.id\)\)/)
    expect(hook).toMatch(/const newest = own\(messageId\)/)
    expect(hook).toMatch(/own\(id\)\?\.mentions\?\.includes\(me\)/)
    expect(hook).toMatch(/if \(newest\) marker\.seen\(\{ id: newest\.id, at: newest\.at \}\)/)
  })

  it('what was told as seen is told once more within the minute, when a notification comes: its notice may be made only then', () => {
    const now = 1_000_000
    expect(toTellAgain(new Map([['old', now - 60_000], ['m1', now - 59_999], ['m2', now]]), now)).toEqual(['m1', 'm2'])
    expect(toTellAgain(new Map(), now)).toEqual([])
  })
})
