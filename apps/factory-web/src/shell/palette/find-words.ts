import { CATALOGUE, type Translate } from '../../lib/i18n/messages'
import { LOCALES } from '../../lib/i18n/locales'
import type { Findable, FindText } from './find-list'

/**
 * The words of an entry of the find list: its name and its place in the reader's language, and the other words people type, of every
 * language of the office (an Italian word finds the page also while the office speaks English).
 */
export function findTexts(entry: Pick<Findable, 'id' | 'kind' | 'place'>, t: Translate): FindText {
  const key = `${entry.kind}.${entry.id}`
  const others = LOCALES.flatMap((locale) => {
    const own = CATALOGUE[locale]['find'] ?? {}
    return [own[key] ?? '', own[`words.${entry.id}`] ?? '', own[`place.${entry.place}`] ?? '']
  })
  return { label: t(key), more: others.join(' ') }
}
