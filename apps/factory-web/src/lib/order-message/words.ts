import { useMemo } from 'react'
import type { Locale } from '../i18n/locales'
import { catalogueFor, createTranslator, type Reader, type Translate } from '../i18n/messages'
import { useLocale, useReader } from '../i18n/provider'
import { readsLists } from '../i18n/program-lists'

/**
 * N32 — the message card's words (`messages/<locale>/order-message.json`), read straight from the catalogue as lib/record-picture/words.ts
 * reads its own (both doors, no provider needed); outside (the portal) `outside-words.json` › `order-message.*` wins key by key ("voi").
 */
export const MESSAGE_NS = 'order-message'
readsLists(MESSAGE_NS)

const CACHE = new Map<string, Translate>()

export function messageWordsFor(locale: Locale, reader: Reader = 'office'): Translate {
  const key = `${locale}:${reader}`
  let t = CACHE.get(key)
  if (!t) {
    t = createTranslator(locale, catalogueFor(locale, MESSAGE_NS, reader))
    CACHE.set(key, t)
  }
  return t
}

export function useMessageWords(): Translate {
  const locale = useLocale()
  const reader = useReader()
  return useMemo(() => messageWordsFor(locale, reader), [locale, reader])
}
