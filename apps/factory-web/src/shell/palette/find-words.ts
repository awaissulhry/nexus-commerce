import { CATALOGUE, type Translate } from '../../lib/i18n/messages'
import { LOCALES } from '../../lib/i18n/locales'
import type { Findable, FindText } from './find-list'
import { readsLists } from '../../lib/i18n/program-lists'

readsLists('find')

/** The line under the name: where a setting stands, what an act makes. */
export const WHERE = { setting: 'place', act: 'does' } as const

/** The line under a name: where it stands; for something of a part the company does not use yet, that. */
export const placeWords = (entry: Pick<Findable, 'kind' | 'place' | 'off'>, t: Translate): string => (entry.off ? t('off', { part: t(`part.${entry.off}`) }) : t(`${WHERE[entry.kind]}.${entry.place}`))

/**
 * The words of an entry of the find list: its name and its place in the reader's language, and the other words people type, of every
 * language of the office (an Italian word finds the page also while the office speaks English).
 */
export function findTexts(entry: Pick<Findable, 'id' | 'kind' | 'place'>, t: Translate): FindText {
  const key = `${entry.kind}.${entry.id}`
  const others = LOCALES.flatMap((locale) => {
    const own = CATALOGUE[locale]['find'] ?? {}
    // The line under an act says what it makes; it is not searched ("ready to take orders" is no answer to "orders").
    return [own[key] ?? '', own[`words.${entry.id}`] ?? '', entry.kind === 'setting' ? (own[`place.${entry.place}`] ?? '') : '']
  })
  return { label: t(key), more: others.join(' ') }
}
