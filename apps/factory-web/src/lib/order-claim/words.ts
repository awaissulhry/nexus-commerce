import { useMemo } from 'react'
import type { Locale } from '../i18n/locales'
import { catalogueFor, createTranslator, type Reader, type Translate } from '../i18n/messages'
import { useLocale, useReader } from '../i18n/provider'
import { readsLists } from '../i18n/program-lists'

/**
 * owr-s2-33 (W-14f; P/ship.js:188-193 claimModal) — the words of the ONE "Log a complaint or a return" window
 * (`messages/<locale>/order-claim.json`), read straight from the catalogue as `lib/record-picture/words.ts` reads its own (no
 * provider needed: the office and the portal open the same window), as its reader reads them. The shared catalogue says the office's
 * words ("Log a complaint or a return", "The customer says something is wrong.", Save); a reader outside (the portal) reads
 * `outside-words.json` › `order-claim.*` key by key ("Report a complaint or a return", "Tell the factory", "voi") — the only words the
 * design changes between the two doors.
 */

export const CLAIM_NS = 'order-claim'
/** Quality's own catalogue: "How it came in" and the four channels the office logs by hand (never a second word for them). */
export const COMPLAINTS_NS = 'complaints'
readsLists(CLAIM_NS, COMPLAINTS_NS)

const CACHE = new Map<string, Translate>()

export function claimWordsFor(locale: Locale, reader: Reader = 'office', namespace: string = CLAIM_NS): Translate {
  const key = `${namespace}:${locale}:${reader}`
  let t = CACHE.get(key)
  if (!t) {
    t = createTranslator(locale, catalogueFor(locale, namespace, reader))
    CACHE.set(key, t)
  }
  return t
}

/** The window's words in the page's language, as its reader reads them. */
export function useClaimWords(): Translate {
  const locale = useLocale()
  const reader = useReader()
  return useMemo(() => claimWordsFor(locale, reader), [locale, reader])
}

/** Quality's complaint words (the office's channel field only). */
export function useComplaintWords(): Translate {
  const locale = useLocale()
  return useMemo(() => claimWordsFor(locale, 'office', COMPLAINTS_NS), [locale])
}
