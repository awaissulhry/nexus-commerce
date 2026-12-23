import { useMemo } from 'react'
import { catalogueFor, createTranslator, type Translate } from '../i18n/messages'
import { useLocale } from '../i18n/provider'
import { DESIGNER_CONTACT_NS } from './model'
import { readsLists } from '../i18n/program-lists'

readsLists(DESIGNER_CONTACT_NS)

/** The wall's words read straight from the catalogue, for a hook that says them in a message at the foot of the page (as lib/undo/words.ts). */
export function useWallWords(): Translate {
  const locale = useLocale()
  return useMemo(() => createTranslator(locale, catalogueFor(locale, DESIGNER_CONTACT_NS, 'office')), [locale])
}
