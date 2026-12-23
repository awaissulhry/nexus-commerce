import { useMemo } from 'react'
import type { Locale } from '../i18n/locales'
import { catalogueFor, createTranslator, type Reader, type Translate } from '../i18n/messages'
import { useLocale, useReader } from '../i18n/provider'
import { readsLists } from '../i18n/program-lists'

/**
 * The Undo bar's own words, read straight from the catalogue as the window frame reads its own (lib/window-shell/words.ts): the bar is
 * drawn at the shell, above the page's catalogues, and no page has to load a namespace for it.
 */
export const UNDO_NS = 'undo'
readsLists(UNDO_NS)

const CACHE = new Map<string, Translate>()

export function undoWordsFor(locale: Locale, reader: Reader): Translate {
  const key = `${locale}:${reader}`
  let words = CACHE.get(key)
  if (!words) {
    words = createTranslator(locale, catalogueFor(locale, UNDO_NS, reader))
    CACHE.set(key, words)
  }
  return words
}

export function useUndoWords(): Translate {
  const locale = useLocale()
  const reader = useReader()
  return useMemo(() => undoWordsFor(locale, reader), [locale, reader])
}
