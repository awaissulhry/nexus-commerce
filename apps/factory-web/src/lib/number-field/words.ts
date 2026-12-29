import { useMemo } from 'react'
import type { Locale } from '../i18n/locales'
import { catalogueFor, createTranslator, type Reader, type Translate } from '../i18n/messages'
import { useLocale, useReader } from '../i18n/provider'
import { readsLists } from '../i18n/program-lists'

/**
 * The number field's own words, read straight from the catalogue as the window frame reads its
 * own (lib/window-shell/words.ts): no page has to load a namespace for them. en + it in `messages/<locale>/number-field.json`.
 */
export const NUMBER_FIELD_NS = 'number-field'
readsLists(NUMBER_FIELD_NS)

const CACHE = new Map<string, Translate>()

/** The field's words in a language, as `reader` reads them (built once per language and reader). */
export function numberFieldWordsFor(locale: Locale, reader: Reader): Translate {
  const key = `${locale}:${reader}`
  let words = CACHE.get(key)
  if (!words) {
    words = createTranslator(locale, catalogueFor(locale, NUMBER_FIELD_NS, reader))
    CACHE.set(key, words)
  }
  return words
}

/** The field's words in the page's language and its reader's words. */
export function useNumberFieldWords(): Translate {
  const locale = useLocale()
  const reader = useReader()
  return useMemo(() => numberFieldWordsFor(locale, reader), [locale, reader])
}
