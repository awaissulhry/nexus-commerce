import { useMemo } from 'react'
import { catalogueFor, createTranslator, type Translate } from '../i18n/messages'
import { useLocale, useReader } from '../i18n/provider'
import type { BackPlace } from './back'
import { FRAME_NS } from './model'

/**
 * owr-b-56 — Back's words, ONE copy for every record band (FINISH row 1; P ui.js:306-311 `backWord`): where it goes ("Orders",
 * "Seed Racing", "Design desk"), from the record frame's catalogue (messages/<locale>/record-frame.json `backTo`), read straight from
 * the catalogue as the window frame reads its own (lib/window-shell/words.ts), so any page says them without loading the namespace.
 * Moved here from the order band (sales/orders/record/band/view/BandParts.tsx, which re-exports it).
 */
const CACHE = new Map<string, Translate>()

/** Back's words: the place's word; a customer page of the record's own customer says its name; `fallback` when nothing before is known. */
export function useBackWords(): (place: BackPlace | null, fallback: string) => string {
  const locale = useLocale()
  const reader = useReader()
  const words = useMemo(() => {
    const key = `${locale}:${reader}`
    let found = CACHE.get(key)
    if (!found) {
      found = createTranslator(locale, catalogueFor(locale, FRAME_NS, reader))
      CACHE.set(key, found)
    }
    return found
  }, [locale, reader])
  return (place, fallback) => (!place ? fallback : place.kind === 'customer' && place.name ? place.name : words(`backTo.${place.kind}`))
}
