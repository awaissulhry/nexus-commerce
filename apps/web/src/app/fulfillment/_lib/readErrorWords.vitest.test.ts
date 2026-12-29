import { describe, expect, it } from 'vitest'
import { answerWords, countOrDash, readAnswerWords, readErrorForm, readFailedTitle, refreshFailedTitle, refreshFailedWords, thrownWords, isNoRight, noRightTitle } from './readErrorWords'

describe('readErrorWords (R-V1)', () => {
  it('one title grammar', () => {
    expect(readFailedTitle('the ship queue')).toBe('Could not read the ship queue')
    expect(refreshFailedTitle('the shipments ')).toBe('Could not refresh the shipments')
  })

  it("the server's words, else its status", async () => {
    expect(answerWords(503, { error: 'Database busy' })).toBe('Database busy')
    expect(answerWords(503, null)).toBe('Nexus answered 503.')
    expect(answerWords(500, { error: '  ' })).toBe('Nexus answered 500.')
    expect(await readAnswerWords(new Response('not json', { status: 502 }))).toBe('Nexus answered 502.')
    expect(thrownWords(new Error('Failed to fetch'))).toBe('Failed to fetch')
    expect(thrownWords('x')).toBe('Nexus did not answer.')
  })

  it('the refresh banner says when the shown data was read', () => {
    const now = Date.parse('2026-12-14T10:00:00Z')
    const at = Date.parse('2026-12-14T04:11:00Z')
    expect(refreshFailedWords('Nexus answered 503.', at, { now, timeZone: 'UTC' })).toBe('Nexus answered 503. What you see is from the last read (today 04:11).')
    expect(refreshFailedWords('Busy', null)).toBe('Busy. What you see is from the last read.')
  })

  it('a count not read is "—", never 0', () => {
    expect(countOrDash(0)).toBe(0)
    expect(countOrDash(4, true)).toBe('—')
    expect(countOrDash(null)).toBe('—')
    expect(countOrDash(undefined)).toBe('—')
  })

  it('empty state with nothing shown, banner with data shown, nothing without an error', () => {
    expect(readErrorForm('x', false)).toBe('empty')
    expect(readErrorForm('x', true)).toBe('banner')
    expect(readErrorForm(null, true)).toBeNull()
  })

  it('🔴 a missing right is no broken read: it says so, and offers no "Try again" (15-12, 25 December 2026)', () => {
    expect(['Access denied', 'HTTP 403', ' HTTP 403: Access denied', 'Nexus answered 403. Nothing was changed.'].map(isNoRight)).toEqual([true, true, true, true])
    expect(['HTTP 500', 'Nexus answered 503.', 'HTTP 4030', 'The marketplace said: Access denied', '', null, undefined].map(isNoRight)).toEqual([false, false, false, false, false, false, false])
    expect(noRightTitle('the ship queue')).toBe('You cannot see the ship queue')
  })
})
