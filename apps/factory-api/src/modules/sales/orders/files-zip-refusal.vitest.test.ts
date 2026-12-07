import { describe, expect, it } from 'vitest'
import { ZIP_EMPTY_WORDS, ZIP_TOO_BIG_WORDS, zipRefusal } from './files-zip'

// gh-s1-money-tab (glitch hunt 12-07, C6): the office zip's refusals name their path, so the web says them in the reader's language.
describe('gh-s1-money-tab: the office zip refusals', () => {
  it('a 409 with the path zip/EMPTY or zip/TOO_BIG; the message stays the English log line', () => {
    const empty = zipRefusal('EMPTY')
    expect(empty).toMatchObject({ code: 'conflict', message: ZIP_EMPTY_WORDS.en, issues: [{ path: 'zip/EMPTY', message: ZIP_EMPTY_WORDS.en }] })
    expect(zipRefusal('TOO_BIG')).toMatchObject({ code: 'conflict', message: ZIP_TOO_BIG_WORDS.en, issues: [{ path: 'zip/TOO_BIG' }] })
  })
})
