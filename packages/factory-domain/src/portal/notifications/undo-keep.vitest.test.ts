import { describe, expect, it } from 'vitest'
import { HOLD_CAP_MS } from '../../approvals-out/hold'
import { keptWaitMs, UNDO_KEEP_LOOK_MS, UNDO_KEEP_MORE_MS } from './undo-keep'
import { UNDO_NOTICE_WAIT_MS } from './undo-wait'

const T = Date.parse('2026-12-29T08:00:00.000Z')
const act = { occurredAt: '2026-12-29T08:00:00.000Z', ownWaitMs: UNDO_NOTICE_WAIT_MS }
const after = (seconds: number) => new Date(T + seconds * 1000)

describe('an act waits while a person is at its message', () => {
  it('no page keeps it, or the page let it go: it goes', () => {
    expect(keptWaitMs(act, false, after(12))).toBe(0)
  })

  it('kept: the worker comes back in two seconds and looks again', () => {
    expect(keptWaitMs(act, true, after(12))).toBe(UNDO_KEEP_LOOK_MS)
    expect(keptWaitMs(act, true, after(59))).toBe(1_000)
  })

  it('never longer than a minute in all, whatever a page says', () => {
    expect(UNDO_NOTICE_WAIT_MS + UNDO_KEEP_MORE_MS).toBe(60_000)
    expect(keptWaitMs(act, true, after(60))).toBe(0)
    expect(keptWaitMs(act, true, after(600))).toBe(0)
    // The sweepers take an act for lost a minute after its time: never one that a page still keeps.
    expect(UNDO_KEEP_MORE_MS).toBeLessThan(HOLD_CAP_MS)
  })

  it('an act that waits longer by itself keeps its own wait; a time nobody can read is not waited for', () => {
    expect(keptWaitMs({ ...act, ownWaitMs: 60_000 }, true, after(60))).toBe(UNDO_KEEP_LOOK_MS)
    expect(keptWaitMs({ occurredAt: 'soon', ownWaitMs: 12_000 }, true, after(1))).toBe(0)
  })
})
