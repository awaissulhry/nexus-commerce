import { z } from 'zod'
import { pageLanguage } from './shape-sentence'

/**
 * A list of what is wrong (or to be known) inside a good answer: each entry has its sentence in English and, where the server has it, in both languages
 * (`words`). Read through this, a page simply shows `message`: it is the reader's own.
 *   z.object({ path: z.string(), message: z.string(), words: bothWords.optional() }).transform(readersOwn)
 */
export const bothWords = z.object({ en: z.string(), it: z.string() })

export function readersOwn<Entry extends { readonly message: string; readonly words?: { readonly en: string; readonly it: string } | undefined }>({ words, ...entry }: Entry): Omit<Entry, 'words'> {
  return words ? { ...entry, message: words[pageLanguage()] } : entry
}
