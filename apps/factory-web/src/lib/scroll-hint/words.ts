import { useMemo } from 'react'
import type { Locale } from '../i18n/locales'
import { catalogueFor, createTranslator, type Reader, type Translate } from '../i18n/messages'
import { useLocale, useReader } from '../i18n/provider'
import { readsLists } from '../i18n/program-lists'

/**
 * owr-b-13 13.4 — the scroll hint's own words (the "›" button's name), read straight from the catalogue as the window frame reads its
 * own (lib/window-shell/words.ts): no page has to load a namespace for them. en + it in `messages/<locale>/scroll-hint.json`.
 */
export const SCROLL_HINT_NS = 'scroll-hint'
readsLists(SCROLL_HINT_NS)

const CACHE = new Map<string, Translate>()

/** The hint's words in a language, as `reader` reads them (built once per language and reader). */
export function scrollHintWordsFor(locale: Locale, reader: Reader): Translate {
  const key = `${locale}:${reader}`
  let words = CACHE.get(key)
  if (!words) {
    words = createTranslator(locale, catalogueFor(locale, SCROLL_HINT_NS, reader))
    CACHE.set(key, words)
  }
  return words
}

/** The hint's words in the page's language and its reader's words. */
export function useScrollHintWords(): Translate {
  const locale = useLocale()
  const reader = useReader()
  return useMemo(() => scrollHintWordsFor(locale, reader), [locale, reader])
}
