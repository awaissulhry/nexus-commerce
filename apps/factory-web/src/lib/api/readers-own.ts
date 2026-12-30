import { z } from 'zod'
import { pageLanguage } from './shape-sentence'

/** The same for an entry that has its Italian beside it as `messageIt` and `fixIt` (a check and what to do about it). */
export function readersOwnFix<Entry extends { readonly message: string; readonly messageIt?: string | undefined; readonly fix: string | null; readonly fixIt?: string | undefined }>({ messageIt, fixIt, ...entry }: Entry): Omit<Entry, 'messageIt' | 'fixIt'> {
  return pageLanguage() === 'it' ? { ...entry, message: messageIt ?? entry.message, fix: fixIt ?? entry.fix } : entry
}

/** The same for an entry that says it as `words`, with its Italian beside it as `wordsIt` (a check of a page, where a value comes from). */
export function readersOwnWords<Entry extends { readonly words: string; readonly wordsIt?: string | undefined }>({ wordsIt, ...entry }: Entry): Omit<Entry, 'wordsIt'> {
  return pageLanguage() === 'it' ? { ...entry, words: wordsIt ?? entry.words } : entry
}

/**
 * A list of what is wrong (or to be known) inside a good answer: each entry has its sentence in English and, where the server has it, in both languages
 * (`words`). Read through this, a page simply shows `message`: it is the reader's own.
 *   z.object({ path: z.string(), message: z.string(), words: bothWords.optional() }).transform(readersOwn)
 */
export const bothWords = z.object({ en: z.string(), it: z.string() })

export function readersOwn<Entry extends { readonly message: string; readonly words?: { readonly en: string; readonly it: string } | undefined }>({ words, ...entry }: Entry): Omit<Entry, 'words'> {
  return words ? { ...entry, message: words[pageLanguage()] } : entry
}
