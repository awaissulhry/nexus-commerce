import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { bothWords, readersOwn, readersOwnFix, readersOwnWords } from './readers-own'

const entry = z.object({ path: z.string(), message: z.string(), words: bothWords.optional() }).transform(readersOwn)
afterEach(() => vi.unstubAllGlobals())

describe('a sentence inside a good answer', () => {
  it('is the reader’s own; without the Italian it stays as it came', () => {
    const both = { path: 'size', message: 'Not a size.', words: { en: 'Not a size.', it: 'Non è una taglia.' } }
    expect(entry.parse(both)).toEqual({ path: 'size', message: 'Not a size.' })
    vi.stubGlobal('document', { documentElement: { lang: 'it' } })
    expect(entry.parse(both)).toEqual({ path: 'size', message: 'Non è una taglia.' })
    expect(entry.parse({ path: 'size', message: 'Not a size.' })).toEqual({ path: 'size', message: 'Not a size.' })
  })

  it('is the reader’s own too where the Italian stands beside it, and so is what to do', () => {
    const check = { words: 'Held.', wordsIt: 'Fermo.' }
    const refused = { message: 'Not here.', messageIt: 'Non è qui.', fix: 'Scan it.', fixIt: 'Leggilo.' }
    expect(readersOwnWords(check)).toEqual({ words: 'Held.' })
    expect(readersOwnFix(refused)).toEqual({ message: 'Not here.', fix: 'Scan it.' })
    vi.stubGlobal('document', { documentElement: { lang: 'it' } })
    expect(readersOwnWords(check)).toEqual({ words: 'Fermo.' })
    expect(readersOwnFix(refused)).toEqual({ message: 'Non è qui.', fix: 'Leggilo.' })
    expect(readersOwnFix({ message: 'Not here.', fix: null })).toEqual({ message: 'Not here.', fix: null })
  })
})
