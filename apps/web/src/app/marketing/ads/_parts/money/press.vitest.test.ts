/** One press of a person: what the server says about it, for each line. */
import { describe, expect, it } from 'vitest'
import { knownPress, linesOfPress, newPress, stopRefused } from './press'

describe('a press', () => {
  it('has an id of its own each time, and asks for the short wait', () => {
    const [a, b] = [newPress(), newPress()]
    expect(a.stopWindow).toBe('person'); expect(a.pressId).toMatch(/^[0-9a-f-]{36}$/); expect(a.pressId).not.toBe(b.pressId)
  })
  it('gives its id and its one time to every line that went', () => {
    const lines = [{ id: 'a', ok: true }, { id: 'b', ok: false, error: 'no' }]
    expect(linesOfPress({ lines, pressId: 'p1', stopUntil: '2026-01-01T00:00:20Z' })).toEqual([{ id: 'a', ok: true, pressId: 'p1', stopUntil: '2026-01-01T00:00:20Z' }, { id: 'b', ok: false, error: 'no' }])
    expect(linesOfPress({ lines })).toEqual(lines); expect(linesOfPress(null)).toBeNull(); expect(linesOfPress({ error: 'refused' })).toBeNull()
  })
  it('that was stopped while it was being sent sent nothing', () => {
    expect(linesOfPress({ lines: [{ id: 'a', ok: true }], pressId: 'p1', stopped: true, stopUntil: null })).toEqual([{ id: 'a', ok: false, error: 'Stopped before it went: nothing changed' }])
  })
  it('that the server knows already is said, and never sent a second time', () => {
    const press = { open: false, stopped: false, lines: 3, stopUntil: null }
    expect([knownPress({ error: 'press_id_used', press }), knownPress({ error: 'press_id_used', press: { ...press, stopped: true } }), knownPress({ error: 'press_id_used', message: 'known' }), knownPress({ error: 'other' }), knownPress(null)])
      .toEqual([{ ok: true, words: 'It was sent the first time: nothing was sent twice' }, { ok: false, words: 'It was stopped: nothing changed' }, { ok: false, words: 'known' }, null, null])
  })
  it('that cannot be stopped says why, line by line', () => {
    const said = { error: 'one_has_left', message: 'One has gone already.', tooLate: [{ outboundQueueId: 'q1', reason: 'Amazon has it' }] }
    expect([stopRefused(said, 'q1', ''), stopRefused(said, 'q2', ''), stopRefused(null, 'q1', 'No answer')]).toEqual(['Amazon has it', 'One has gone already.', 'No answer'])
  })
})
