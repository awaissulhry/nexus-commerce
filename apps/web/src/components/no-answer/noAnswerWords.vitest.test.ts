import { describe, expect, it } from 'vitest'
import { noAnswerWords, readFailure, readTime } from './noAnswerWords'

describe('the line while Nexus does not answer', () => {
  const at = () => '19:12'
  it('says that it goes on by itself, how old the page is, and the next try', () => {
    expect(noAnswerWords({ lastGood: 1, trying: false, offline: false }, 8, at)).toEqual({ title: 'Nexus does not answer. It tries again by itself.', age: 'You see the page of 19:12. What you typed stays.', next: 'Next try in 8 s.' })
    expect(noAnswerWords({ lastGood: 1, trying: true, offline: false }, 8, at).next).toBe('Trying now…')
    expect(noAnswerWords({ lastGood: 1, trying: false, offline: false }, 0, at).next).toBe('Trying now…')
  })
  it('names the missing internet of the device; an age that nobody knows is not said', () => {
    expect(noAnswerWords({ lastGood: null, trying: false, offline: true }, 3, at)).toMatchObject({ title: 'This device has no internet. Nexus goes on by itself when it is back.', age: null })
  })
  it('is back', () => expect(noAnswerWords(null, null)).toEqual({ title: 'Nexus answers again.', age: null, next: null }))
})

describe('a list that could not be read', () => {
  it('🔴 the browser\'s "Failed to fetch" and a proxy\'s number are "did not answer"; the server\'s own words stay', () => {
    for (const message of ['Failed to fetch', 'TypeError: Failed to fetch', 'Load failed', 'NetworkError when attempting to fetch resource.', 'HTTP 502', 'HTTP 503', 'Request failed (504)', 'HTTP 500']) {
      expect(readFailure(message), message).toEqual({ page: 'Nexus did not answer. It reads again by itself as soon as it does.', strip: 'Nexus did not answer.' })
    }
    expect(readFailure('You do not have the right for this.')).toEqual({ page: 'The server said: You do not have the right for this.', strip: 'Could not refresh (You do not have the right for this.).' })
    expect(readFailure('HTTP 422').page).toBe('The server said: HTTP 422')
  })
  it('the time of the rows is the clock of the shop, wherever the browser stands', () => {
    expect([readTime(Date.parse('2026-12-24T18:12:00Z')), readTime(null)]).toEqual(['19:12', 'before'])
  })
})
