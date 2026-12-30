import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiErrorFrom, issueSaid } from './errors'

/** The server's sentence, in the language of the page: every page that shows `error.message` shows the reader's own. */
const EN = 'The order is with the factory already.'
const IT = 'L’ordine è già in fabbrica.'
const read = (error: Record<string, unknown>, status = 409) => apiErrorFrom(status, { error: { code: 'conflict', requestId: 'r', ...error } })
const italian = () => vi.stubGlobal('document', { documentElement: { lang: 'it' } })

afterEach(() => vi.unstubAllGlobals())

describe('what the server says', () => {
  it('is the Italian sentence on an Italian page, and the English one as it came stays beside it', () => {
    expect(read({ message: EN, words: { en: EN, it: IT } })).toMatchObject({ message: EN, english: EN })
    italian()
    expect(read({ message: EN, words: { en: EN, it: IT } })).toMatchObject({ message: IT, english: EN })
  })
  it('comes from the issue that says the same', () => {
    italian()
    expect(read({ message: EN, issues: [{ path: 'refusal/WITH_US', message: EN, words: { en: EN, it: IT } }] })).toMatchObject({ message: IT, english: EN })
    expect(read({ message: EN, issues: [{ path: 'refusal/OTHER', message: 'Other.', words: { en: 'Other.', it: 'Altro.' } }] })).toMatchObject({ message: EN, english: EN })
  })
  it('has words of its own when the server has none: nothing found, a busy factory', () => {
    italian()
    expect(read({ code: 'not_found', message: 'Not found.' }, 404).message).toBe('Non si trova.')
    expect(read({ code: 'not_ready', message: 'The factory is busy. Try again in a moment.' }, 503).message).toBe('La fabbrica è occupata. Riprova tra un momento.')
  })
  it('stays as it came when there is no Italian, or a broken one', () => {
    italian()
    expect(read({ message: EN }).message).toBe(EN)
    expect(read({ message: EN, words: { en: EN } }).message).toBe(EN)
    expect(read({ message: EN, words: 'no' }).message).toBe(EN)
  })
  it('an issue is said the same way, and its own sentence stays the English one', () => {
    italian()
    const { issues } = read({ message: 'Not like this.', issues: [{ path: 'body/a', message: EN, words: { en: EN, it: IT } }, { path: 'body/b', message: 'Old.' }, { path: 'body/c' }] })
    expect(issues.map(issueSaid)).toEqual([IT, 'Old.', ''])
    expect(issues[0]!.message).toBe(EN)
  })
})
