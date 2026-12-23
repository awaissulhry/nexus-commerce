import { bringWordLists } from '../../lib/i18n/bring'
import { baseLocaleOf, isFloorLocale, type FloorLocale, type Locale } from '../../lib/i18n/locales'
import { WAREHOUSE_NS } from './view/parts'

/**
 * The language in which the phone tells the office something: the office's own, whoever holds the phone. Its words come first; where they
 * cannot (no network since the start), the phone tells it in its own language: the office hears it all the same.
 */
export async function officeLanguage(site: string | null | undefined, own: FloorLocale): Promise<Locale> {
  const office = baseLocaleOf(isFloorLocale(site) ? site : 'en')
  try {
    await bringWordLists(office, [WAREHOUSE_NS, 'floor-issue'])
    return office
  } catch {
    return baseLocaleOf(own)
  }
}
