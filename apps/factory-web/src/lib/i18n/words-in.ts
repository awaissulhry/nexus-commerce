import { useMemo } from 'react'
import { useListsHere } from './lists'
import type { Locale } from './locales'
import { createScopedTranslator, messagesFor, type Translate } from './messages'

/**
 * The words of a list in a language that is not the page's, for a part that draws in it: a label in its customer's language. The browser holds the
 * page's own language only (program-lists.ts), so another one is brought when it is chosen; until it is here "…" stands in its places, and the page
 * around it stays.
 */
export function useWordsIn(language: Locale, list: string): Translate {
  const here = useListsHere(language, useMemo(() => [list], [list]), { alone: true })
  return useMemo(() => (here ? createScopedTranslator(language, messagesFor(language, [list]), list) : () => '…'), [here, language, list])
}
