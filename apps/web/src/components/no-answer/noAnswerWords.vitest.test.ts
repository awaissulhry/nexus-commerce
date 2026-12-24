import { describe, expect, it } from 'vitest'
import { noAnswerWords } from './noAnswerWords'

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
