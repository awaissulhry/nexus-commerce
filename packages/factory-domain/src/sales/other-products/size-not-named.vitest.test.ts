import { describe, expect, it } from 'vitest'
import { SIZE_NOT_NAMED, sizeNotNamedCheck, sizeNotNamedIn, sizeNotNamedWords, type SizeNotNamed, sizeToPickCheck, sizeToPickWords } from './size-not-named'

const asSample = (line: string): SizeNotNamed => ({ line, words: 'as the sample', size: '50', guessed: 'BASE' })

describe('a size in own words that names no size of the product, asked before the line is made', () => {
  it('says the line, the words, the size it is made in and why; a warning a person may pass', () => {
    const check = sizeNotNamedCheck([asSample('Line 2')])
    expect(check).toEqual({ code: SIZE_NOT_NAMED, words: 'Line 2: “as the sample” names no size. Going on makes it in 50 (the base size) and keeps the words on the line.', said: sizeNotNamedWords([asSample('Line 2')]), overridable: true })
    expect(sizeNotNamedWords([asSample('Line 2')]).it).toBe('Riga 2: “as the sample” non indica nessuna taglia. Andando avanti si fa in 50 (la taglia base) e le parole restano sulla riga.')
    expect(sizeNotNamedCheck([])).toBeNull()
  })

  it('the same words on several lines are one sentence; other words, or a product without a base size, another', () => {
    const { en } = sizeNotNamedWords([asSample('Line 2'), { line: 'Line 3', words: 'small', size: 'S/M', guessed: 'FIRST' }, asSample('Line 5')])
    expect(en).toBe('Lines 2, 5: “as the sample” names no size. Going on makes them in 50 (the base size) and keeps the words on the lines. Line 3: “small” names no size. Going on makes it in S/M (the product’s first size) and keeps the words on the line.')
  })

  it('is read back in both languages, also with a line’s own name and quotes in the words; any other warning is not it', () => {
    const rows: SizeNotNamed[] = [asSample('Line 2'), asSample('Line 5'), { line: 'Jacket: “Dusk”. Two', words: 'like “Ada”. Same', size: '4 XL', guessed: 'FIRST' }, asSample('New line 3')]
    const words = sizeNotNamedWords(rows)
    for (const locale of ['it', 'en'] as const) expect(sizeNotNamedIn(words.en, locale)).toBe(words[locale])
    expect(words.it).toContain('Righe 2, 5: ')
    expect(words.it).toContain('Nuova riga 3: ')
    expect(sizeNotNamedIn('Line 2: sizes come later.', 'it')).toBeNull()
  })
})

describe('the Confirm of an order never guesses a size', () => {
  it('is a stop nobody passes, said in both languages, once for each line and words', () => {
    const rows = [
      { line: 'Line 1', words: 'M', size: '52', guessed: 'BASE' as const },
      { line: 'Line 1', words: 'M', size: '52', guessed: 'BASE' as const },
      { line: 'Line 2', words: 'as the “sample”', size: '52', guessed: 'BASE' as const },
    ]
    expect(sizeToPickCheck([])).toBeNull()
    expect(sizeToPickCheck(rows)).toEqual({ code: SIZE_NOT_NAMED, words: 'Line 1: “M” is not one of our sizes. Pick the size. Line 2: “as the \'sample\'” is not one of our sizes. Pick the size.', overridable: false })
    expect(sizeToPickWords(rows.slice(0, 1)).it).toBe('Riga 1: “M” non è una delle nostre taglie. Scegliete la taglia.')
  })
})
