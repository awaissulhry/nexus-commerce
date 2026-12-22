/**
 * Where a call for help comes from when it hangs on a station its sender does not stand at. The call goes out AT ONCE: it needs a
 * station of the people who answer it (HelpCall.stationId is required), and that station is not where the person is. So the call says
 * so itself, in the first line of its words, the place line:
 *
 *   "Where: not said yet"          the sender stands at no station (an own phone with no department picked, a tablet nobody placed)
 *   "Where: Stitching"             the same, once the person said it (or the phone knew the department)
 *   "Station: SEW-01 · Stitching"  the sender stands at SEW-01, and that station already carried the call of somebody else who stands
 *                                  at no station: a station carries one open call of a kind, so this one hangs on another
 *
 * Every reader takes the place from here, never the station the call hangs on: whoever comes to help runs to the place they read. The
 * words of the person stay under it. Pure.
 */

export const PLACE_LOCALES = ['en', 'it'] as const
export type PlaceLocale = (typeof PLACE_LOCALES)[number]

const PREFIX: Readonly<Record<PlaceLocale, string>> = Object.freeze({ en: 'Where: ', it: 'Dove: ' })
const AT_STATION: Readonly<Record<PlaceLocale, string>> = Object.freeze({ en: 'Station: ', it: 'Postazione: ' })
/** How the place line begins (a read finds such calls by it): of a call from no station, of one from a named station, and both. */
export const NOWHERE_PREFIXES: readonly string[] = Object.freeze(PLACE_LOCALES.map((locale) => PREFIX[locale]))
export const AT_STATION_PREFIXES: readonly string[] = Object.freeze(PLACE_LOCALES.map((locale) => AT_STATION[locale]))
export const PLACE_PREFIXES: readonly string[] = Object.freeze([...NOWHERE_PREFIXES, ...AT_STATION_PREFIXES])
/** Between a station's code and its name on the place line. */
const BETWEEN = ' · '

const NOT_SAID: Readonly<Record<PlaceLocale, string>> = Object.freeze({ en: 'not said yet', it: 'non ancora detto' })
/** What a call shows in the place of a station: its short name and its line under it. */
const SHOWN: Readonly<Record<PlaceLocale, { readonly unknown: string; readonly ask: string; readonly said: string; readonly basket: string }>> = Object.freeze({
  en: { unknown: 'Place not known', ask: 'Ask the person', said: 'Said by the person', basket: 'With the basket' },
  it: { unknown: 'Luogo non noto', ask: 'Chiedi alla persona', said: 'Detto dalla persona', basket: 'Con il cesto' },
})

export interface SaidPlace {
  /** The place the person named; null: not said yet. */
  readonly name: string | null
  readonly locale: PlaceLocale
  /** The code of the station the sender stands at, when the call had to hang on another one. */
  readonly station?: string
}

/** The place line's facts of a sender who stands at this station. */
export const placeAtStation = (station: { readonly code: string; readonly name: string }, locale: PlaceLocale): SaidPlace => ({ name: `${station.code}${BETWEEN}${station.name}`, locale, station: station.code })

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** The place line of a call's words, or null: the call was sent from the station it names. */
export function saidPlaceOf(note: string | null): SaidPlace | null {
  const line = (note ?? '').split('\n', 1)[0]!
  const at = PLACE_LOCALES.find((each) => line.startsWith(AT_STATION[each]))
  if (at) {
    const name = line.slice(AT_STATION[at].length).trim()
    return { name, locale: at, station: name.split(BETWEEN, 1)[0]! }
  }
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

/** The words of a person at the station the call hangs on: what they typed never reads as a place line (a space keeps it apart). */
export const plainWords = (words: string | null): string | null => (saidPlaceOf(words) === null ? words : ` ${words}`)

/** The words to keep: the place line first, then the person's words, within `limit` (the place is never cut). */
export function withPlace(words: string | null, place: SaidPlace, limit: number): string {
  const line = `${(place.station === undefined ? PREFIX : AT_STATION)[place.locale]}${place.name === null ? NOT_SAID[place.locale] : oneLine(place.name).slice(0, 120)}`
  const own = words?.trim() ?? ''
  return own === '' ? line : `${line}\n${own}`.slice(0, limit)
}

/**
 * What stands in the place of the station's code and name for such a call; `basket`: the name of the basket it is about, which says where
 * to go while no place is known.
 */
export function placeShown(place: SaidPlace, basket: string | null = null): { readonly code: string; readonly name: string } {
  const words = SHOWN[place.locale]
  if (place.station !== undefined) return { code: place.station, name: place.name?.slice(place.station.length + BETWEEN.length) || place.station }
  if (place.name === null && basket !== null) return { code: basket, name: words.basket }
  return place.name === null ? { code: words.unknown, name: words.ask } : { code: place.name, name: words.said }
}

// ---- how it is told where no page shows it: the bell, the mail, the push ----------------------------------------------------------

/** STATION: "from station SEW-01"; NEAR: "near Stitching"; BASKET: "about basket B-0431"; TEAM: "of team A"; UNKNOWN: "place not known". */
export const TOLD_PLACES = ['STATION', 'NEAR', 'BASKET', 'TEAM', 'UNKNOWN'] as const
export type ToldPlace = (typeof TOLD_PLACES)[number]

/**
 * The place a notice names, and its word. A team leader's ask is the team's; a call that says its place names that; one about a basket
 * the basket; else nobody knows it yet and the notice says so. Only a call from the station it hangs on names that station.
 */
export function toldPlaceOf(call: { readonly note: string | null; readonly stationCode: string; readonly basket: string | null; readonly team: string | null }): { readonly told: ToldPlace; readonly label: string } {
  if (call.team !== null) return { told: 'TEAM', label: call.team }
  const place = saidPlaceOf(call.note)
  if (place === null) return { told: 'STATION', label: call.stationCode }
  if (place.station !== undefined) return { told: 'STATION', label: place.station }
  if (place.name !== null) return { told: 'NEAR', label: place.name }
  return call.basket === null ? { told: 'UNKNOWN', label: placeShown(place).code } : { told: 'BASKET', label: call.basket }
}
