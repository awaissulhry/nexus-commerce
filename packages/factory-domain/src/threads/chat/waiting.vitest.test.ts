import { describe, expect, it } from 'vitest'
import { CHAT_UNDO_MS, CHAT_WAIT_MS, CHAT_WAIT_STATES, CHAT_WAIT_STUCK_MS, chatWaitProblemOf, mayUndoWait, undoLeftMs, waitIsDue } from './waiting'

/** Ten seconds before a message goes to the other side: when it goes, until when it is taken back, and what a refusal is called. */
describe('a message in its ten seconds', () => {
  const at = new Date('2026-12-22T10:00:00.000Z')
  const later = (ms: number) => new Date(at.getTime() + ms)
  it('is due when its time came; one taken up and never finished, after a minute; an ended one never', () => {
    const wait = (state: (typeof CHAT_WAIT_STATES)[number]) => ({ state, goesAt: later(CHAT_WAIT_MS), updatedAt: at })
    expect(waitIsDue(wait('WAITS'), later(CHAT_WAIT_MS - 1))).toBe(false)
    expect(waitIsDue(wait('WAITS'), later(CHAT_WAIT_MS))).toBe(true)
    expect(waitIsDue(wait('GOING'), later(CHAT_WAIT_STUCK_MS - 1))).toBe(false)
    expect(waitIsDue(wait('GOING'), later(CHAT_WAIT_STUCK_MS))).toBe(true)
    for (const state of ['SENT', 'UNDONE', 'FAILED'] as const) expect(waitIsDue(wait(state), later(1_000_000))).toBe(false)
  })
  it('Undo stands ten seconds; the server waits a little longer, so a press in the last second still finds it', () => {
    expect(CHAT_WAIT_MS).toBeGreaterThan(CHAT_UNDO_MS)
    expect(undoLeftMs(later(CHAT_WAIT_MS), at)).toBe(CHAT_UNDO_MS)
    expect(undoLeftMs(later(CHAT_WAIT_MS), later(CHAT_UNDO_MS - 1))).toBe(1)
    expect(undoLeftMs(later(CHAT_WAIT_MS), later(CHAT_UNDO_MS + 500))).toBe(0)
  })
  it('is taken back while it waits, and when it could not go; never when it is going or went', () => {
    expect(CHAT_WAIT_STATES.filter(mayUndoWait)).toEqual(['WAITS', 'FAILED'])
  })
  it('a refusal is said by its own word; a file’s by "files"; a right or a chat that is gone by "no right"; anything else is the rest', () => {
    expect(chatWaitProblemOf({ code: 'conflict', paths: ['refusal/CLOSED'] })).toBe('CLOSED')
    expect(chatWaitProblemOf({ code: 'conflict', paths: ['refusal/SOMETHING_NEW'] })).toBe('OTHER')
    expect(chatWaitProblemOf({ code: 'validation_failed', paths: ['body/attachments/0'] })).toBe('FILES')
    expect(chatWaitProblemOf({ code: 'not_found', paths: [] })).toBe('NO_RIGHT')
    expect(chatWaitProblemOf({ code: 'forbidden', paths: ['refusal/DESIGNER_ONLY_OFFICE'] })).toBe('NO_RIGHT')
  })
})
