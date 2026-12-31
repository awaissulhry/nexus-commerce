import { flattenMessages, listNameOf, valueOf } from './flatten'

/**
 * The word lists (`messages/<language>/<list>.json`), one interface and two ways to hold them; `#word-lists` in package.json picks:
 *
 *   word-lists.ts           the server, the build and the tests: every list at once, from the first moment.
 *   word-lists.browser.ts   the browser: a list when a page asks for it, each at an address of its own (app/words). Everybody paid for every word of
 *                           every screen in both languages before (12.6 MB, 3.6 MB on the line), at the sign-in page too.
 *
 * Nobody imports these two: messages.ts reads them (`catalogueFor`, `messagesFor`, `CATALOGUE`), and lists.tsx waits for them.
 */

export type WordList = Readonly<Record<string, string>>

const MODULES = import.meta.glob('./*/*.json', { base: '../../../messages', eager: true }) as Record<string, unknown>
const LISTS = new Map<string, WordList>()
const NAMES = new WeakMap<WordList, string>()
for (const [path, module] of Object.entries(MODULES)) {
  const name = listNameOf(path)
  if (!name) continue
  const words = Object.freeze(flattenMessages(valueOf(module)))
  LISTS.set(name, words)
  NAMES.set(words, name)
}

/**
 * While a page is made on the server, the names of the lists it uses are written into its set, for the browser to ask for at once (lists.tsx).
 * A list is used when it is read, and when a word of it is said: many helpers read their list once and keep their translator for good.
 */
let noted: Set<string> | null = null
export function noteListsInto(names: Set<string> | null): void {
  noted = names
}
/** What says that a word of these words was said; null: not a list by itself (words that came another way). `like`: the list a changed copy was made from. */
export function noteOfList(words: WordList, like?: WordList): (() => void) | null {
  const name = NAMES.get(like ?? words)
  if (!name) return null
  if (like) NAMES.set(words, name)
  return () => void noted?.add(name)
}

/** A list now, or undefined when there is no file by that name. */
export function readList(language: string, list: string): WordList | undefined {
  const name = `${language}/${list}`
  const words = LISTS.get(name)
  if (words) noted?.add(name)
  return words
}

const BY_LANGUAGE = new Map<string, Set<string>>()
for (const name of LISTS.keys()) {
  const [language, list] = name.split('/') as [string, string]
  BY_LANGUAGE.set(language, (BY_LANGUAGE.get(language) ?? new Set()).add(list))
}
/** The lists there are in a language. */
export const listsOf = (language: string): string[] => [...(BY_LANGUAGE.get(language) ?? [])]
/** Whether there is such a list. */
export const isList = (language: string, list: string): boolean => LISTS.has(`${language}/${list}`)

/** Whether all of them can be read now. */
export const listsReady = (_names: readonly string[]): boolean => true

/** Asks for lists; null: nothing to wait for. */
export const loadLists = (_names: readonly string[]): Promise<void> | null => null

/** The same for a part that draws. */
export const listsComing = (_names: readonly string[]): Promise<void> | null => null

/** Asks again for what did not come (the browser only). */
export const askAgain = (): void => undefined
export const askPack = (_language: string, _pack: string, _lists: readonly string[]): void => undefined
export const sayNewVersion = (_is: boolean): void => undefined

/** The lists that programs read by themselves (program-lists.ts; the browser only). */
export const noteProgramLists = (_lists: readonly string[]): void => undefined
export const programLists = (): readonly string[] => []
export const onLaterPrograms = (_tell: (lists: readonly string[]) => void): void => undefined

/** Told when a list came. */
export const onList = (_tell: () => void): (() => void) => () => undefined

/** The lists the server's page named (the browser only). */
export const namedByThePage = (): readonly string[] => []

/** The version whose lists are asked for (the browser only). */
export const readListsFrom = (_version: string): void => undefined
