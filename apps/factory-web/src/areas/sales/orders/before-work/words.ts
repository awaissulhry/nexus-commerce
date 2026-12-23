import { useMemo } from 'react'
import type { Locale } from '../../../../lib/i18n/locales'
import { catalogueFor, createTranslator, type Reader, type Translate } from '../../../../lib/i18n/messages'
import { useLocale, useReader } from '../../../../lib/i18n/provider'
import { readsLists } from '../../../../lib/i18n/program-lists'

/** The words of "Before the work starts" (`messages/<locale>/before-work.json`), read straight from the catalogue: the sent order's page and Today. */
export const BEFORE_NS = 'before-work'
readsLists(BEFORE_NS)

export const beforeWordsFor = (locale: Locale, reader: Reader = 'office'): Translate => createTranslator(locale, catalogueFor(locale, BEFORE_NS, reader))

export function useBeforeWords(): Translate {
  const locale = useLocale()
  const reader = useReader()
  return useMemo(() => beforeWordsFor(locale, reader), [locale, reader])
}
