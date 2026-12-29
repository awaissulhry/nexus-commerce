import { useMemo } from 'react'
import type { Locale } from '../i18n/locales'
import { catalogueFor, createTranslator, type Reader, type Translate } from '../i18n/messages'
import { useLocale, useReader } from '../i18n/provider'
import { readsLists } from '../i18n/program-lists'

/** The date field's own words, read straight from the catalogue as the number field reads its own (lib/number-field/words.ts): no page has to load them. */
export const DATE_FIELD_NS = 'date-field'
readsLists(DATE_FIELD_NS)

const CACHE = new Map<string, Translate>()

export function useDateFieldWords(): Translate {
  const locale: Locale = useLocale()
  const reader: Reader = useReader()
  return useMemo(() => {
    const key = `${locale}:${reader}`
    const words = CACHE.get(key) ?? createTranslator(locale, catalogueFor(locale, DATE_FIELD_NS, reader))
    CACHE.set(key, words)
    return words
  }, [locale, reader])
}
