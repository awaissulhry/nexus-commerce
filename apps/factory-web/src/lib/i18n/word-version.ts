import { createHash } from 'node:crypto'
import { listsOf, readList } from './word-lists'
import { LOCALES } from './locales'

/** The languages the app has words in: the office's and the portal's, and the floor's Urdu drafts. */
const LANGUAGES: readonly string[] = [...LOCALES, 'ur']
export const speaks = (language: string): boolean => LANGUAGES.includes(language)

/**
 * The version of the app's words: a short print of all of them, the same in every copy of the server that runs this build. It stands in the
 * address of every list (app/words), so a browser keeps a list for good and asks again only when a word somewhere has changed. Server only.
 */
let version: string | null = null
export function wordsVersion(): string {
  if (version === null) {
    const hash = createHash('sha256')
    for (const language of LANGUAGES) for (const list of listsOf(language).sort()) hash.update(`${language}/${list}\n${JSON.stringify(readList(language, list))}\n`)
    version = hash.digest('base64url').slice(0, 10)
  }
  return version
}
