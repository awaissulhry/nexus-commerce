import { loadLists } from '#word-lists'
import type { FloorLocale, Locale } from './locales'

/** The files of some word lists in a language; Urdu is its drafts over the English words (messages.ts messagesFor). */
export const listNames = (language: Locale | FloorLocale, lists: readonly string[]): string[] => (language === 'ur' ? lists.flatMap((list) => [`en/${list}`, `ur/${list}`]) : lists.map((list) => `${language}/${list}`))

/**
 * Brings word lists now, in a press that waits anyway: the words of a question in its reader's language, a file's words. Without a network it
 * fails as any request does: ask for the words BEFORE the act they belong to, so a press never leaves half of its work behind.
 */
export const bringWordLists = async (language: Locale | FloorLocale, lists: readonly string[]): Promise<void> => {
  await loadLists(listNames(language, lists))
}
