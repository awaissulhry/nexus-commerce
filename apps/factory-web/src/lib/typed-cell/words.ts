import { useMemo } from 'react'
import type { Locale } from '../i18n/locales'
import { catalogueFor, createTranslator, type Reader, type Translate } from '../i18n/messages'
import { readsLists } from '../i18n/program-lists'
import { useLocale, useReader } from '../i18n/provider'

/** The words of a typed field, read straight from the catalogue as the Undo bar reads its own (lib/undo/words.ts): no page has to load them. */
export const TYPED_NS = 'typed-cell'
readsLists(TYPED_NS)

const CACHE = new Map<string, Translate>()

export function typedWordsFor(locale: Locale, reader: Reader): Translate {
  const key = `${locale}:${reader}`
  let words = CACHE.get(key)
  if (!words) CACHE.set(key, (words = createTranslator(locale, catalogueFor(locale, TYPED_NS, reader))))
  return words
}

export function useTypedWords(): Translate {
  const locale = useLocale()
  const reader = useReader()
  return useMemo(() => typedWordsFor(locale, reader), [locale, reader])
}
