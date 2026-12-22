/**
 * Where a call for help comes from when its sender stands at no station (an own phone with no department picked, a tablet nobody
 * placed). The call goes out AT ONCE: it hangs on a station of the people who answer it (HelpCall.stationId is required), and that
 * station is not where the person is. So the call says so itself: the first line of its words is the place line, "Where: not said yet"
 * until the person says it, then the place they named. Every reader gets the place from here (`saidPlace`), never the station it hangs
 * on; the words of the person stay under it. Pure.
 */

export const PLACE_LOCALES = ['en', 'it'] as const
export type PlaceLocale = (typeof PLACE_LOCALES)[number]

const PREFIX: Readonly<Record<PlaceLocale, string>> = Object.freeze({ en: 'Where: ', it: 'Dove: ' })
/** How the place line of a call begins (a read finds such calls by it). */
export const placePrefix = (locale: PlaceLocale): string => PREFIX[locale]

const NOT_SAID: Readonly<Record<PlaceLocale, string>> = Object.freeze({ en: 'not said yet', it: 'non ancora detto' })
/** What a call shows in the place of a station: its short name and its line under it. */
const SHOWN: Readonly<Record<PlaceLocale, { readonly unknown: string; readonly ask: string; readonly said: string }>> = Object.freeze({
  en: { unknown: 'Place not known', ask: 'Ask the person', said: 'Said by the person' },
  it: { unknown: 'Luogo non noto', ask: 'Chiedi alla persona', said: 'Detto dalla persona' },
})

export interface SaidPlace {
  /** The place the person named; null: not said yet. */
  readonly name: string | null
  readonly locale: PlaceLocale
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** The place line of a call's words, or null: the call was sent from the station it names. */
export function saidPlaceOf(note: string | null): SaidPlace | null {
  const line = (note ?? '').split('\n', 1)[0]!
  const locale = PLACE_LOCALES.find((each) => line.startsWith(PREFIX[each]))
  if (!locale) return null
  const name = line.slice(PREFIX[locale].length).trim()
  return { name: name === NOT_SAID[locale] || name === '' ? null : name, locale }
}

/** The person's own words, without the place line; null: none. */
export function wordsOfNote(note: string | null): string | null {
  if (note === null || saidPlaceOf(note) === null) return note
  const words = note.split('\n').slice(1).join('\n').trim()
  return words === '' ? null : words
}

/** The words to keep: the place line first, then the person's words, within `limit` (the place is never cut). */
export function withPlace(words: string | null, place: SaidPlace, limit: number): string {
  const line = `${PREFIX[place.locale]}${place.name === null ? NOT_SAID[place.locale] : oneLine(place.name).slice(0, 120)}`
  const own = words?.trim() ?? ''
  return own === '' ? line : `${line}\n${own}`.slice(0, limit)
}

/** What stands in the place of the station's code and name for such a call. */
export function placeShown(place: SaidPlace): { readonly code: string; readonly name: string } {
  const words = SHOWN[place.locale]
  return place.name === null ? { code: words.unknown, name: words.ask } : { code: place.name, name: words.said }
}
