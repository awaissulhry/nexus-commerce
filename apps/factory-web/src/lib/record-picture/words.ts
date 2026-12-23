import { useMemo } from 'react'
import type { Locale } from '../i18n/locales'
import { catalogueFor, createTranslator, type Reader, type Translate } from '../i18n/messages'
import { useLocale, useReader } from '../i18n/provider'
import { useFloorLanguage } from '../floor-words/provider'
import { urduWordsFor } from '../floor-words/urdu-words'
import { readsLists } from '../i18n/program-lists'

/**
 * owb-b4 w4.3 — the picture parts' words (`messages/<locale>/record-picture.json`), read straight from the catalogue as
 * `lib/order-cells/words.ts` reads its own (no provider needed: the office and the portal open the same window the same way), as its
 * reader reads them: outside (the portal), `outside-words.json` › `record-picture.*` wins key by key ("voi", "You decide it").
 */

export const PICTURE_NS = 'record-picture'
readsLists(PICTURE_NS)

const CACHE = new Map<string, Translate>()

export function pictureWordsFor(locale: Locale, reader: Reader = 'office'): Translate {
  const key = `${locale}:${reader}`
  let t = CACHE.get(key)
  if (!t) {
    t = createTranslator(locale, catalogueFor(locale, PICTURE_NS, reader))
    CACHE.set(key, t)
  }
  return t
}

/** The picture words of the page's language and reader. */
export function usePictureWords(): Translate {
  const locale = useLocale()
  const reader = useReader()
  // owr-a-gh-floor-words-3: on the floor in Urdu, Urdu over English.
  const urdu = useFloorLanguage() === 'ur'
  return useMemo(() => (urdu ? urduWordsFor(PICTURE_NS, reader) : pictureWordsFor(locale, reader)), [urdu, locale, reader])
}
