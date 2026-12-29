import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { bothWords, readersOwn } from './readers-own'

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
})
