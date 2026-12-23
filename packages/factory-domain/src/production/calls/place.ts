/**
 * Where a call for help comes from. A call goes out AT ONCE, so it always hangs on a station (HelpCall.stationId): the one its sender
 * stands at, or, when they stand at no station (an own phone with no department picked, a tablet nobody placed), one of the people who
 * answer it. Such a call says so (`standsElsewhere`), with the place its sender said or their phone knew (`place`; null: not said yet).
 * Every reader takes the place from here, never the station a call only hangs on: whoever comes to help runs to the place they read. Pure.
 */

import { CALL_LIMITS } from './rules'

export const PLACE_LOCALES = ['en', 'it'] as const
export type PlaceLocale = (typeof PLACE_LOCALES)[number]
/** The language a company keeps its places in. */
export const placeLocaleOf = (locale: string | null | undefined): PlaceLocale => (locale === 'en' ? 'en' : 'it')

/** The languages a call's place is read in: the office's two, and Urdu on the floor. */
export const READER_LOCALES = [...PLACE_LOCALES, 'ur'] as const
export type ReaderLocale = (typeof READER_LOCALES)[number]
/** The language of who reads the place; one these words do not exist in: the company's. */
export function readerLocaleOf(locale: string | null | undefined, company: PlaceLocale): ReaderLocale {
  const base = (locale ?? '').trim().toLowerCase().split(/[-_]/)[0]
  return READER_LOCALES.find((known) => known === base) ?? company
}

/** The place of a call, as the database keeps it. */
export interface CallPlaceFacts {
  /** The sender does not stand at the station the call hangs on. */
  readonly standsElsewhere: boolean
  /** The place they said; null: not said yet (or they stand at the station). */
  readonly place: string | null
  /** A person hurt: where who called is since. They may not be the one who is hurt, so it never takes the place of the place. */
  readonly callerPlace?: string | null
}

export const PLACE_MAX = 200
/** A place to keep: one line, never blank, never longer than the database takes; null: none. */
export function placeText(words: string | null | undefined): string | null {
  const line = (words ?? '').replace(/\s+/g, ' ').trim().slice(0, PLACE_MAX).trim()
  return line === '' ? null : line
}
const BEHIND = ' · '
/** A station as the place of a sender whose call is out already and hangs somewhere else. */
export const placeOfStation = (station: { readonly code: string; readonly name: string }): string => placeText(`${station.code}${BEHIND}${station.name}`)!

/** A department as the place of a sender, with the station they picked there by hand behind it: "Stitching", "Stitching · SEW-01 · Sewing 1". */
export const placeOfDepartment = (department: string, picked: { readonly code: string; readonly name: string } | null = null): string => placeText(picked ? `${department}${BEHIND}${placeOfStation(picked)}` : department)!

/** What a call shows in the place of a station: its short name and its line under it. */
const SHOWN: Readonly<Record<ReaderLocale, { readonly unknown: string; readonly ask: string; readonly said: string; readonly basket: string; readonly maybe: string }>> = Object.freeze({
  en: { unknown: 'Place not known', ask: 'Ask the person', said: 'Said by the person', basket: 'With the basket', maybe: 'who called is near {place} now' },
  it: { unknown: 'Luogo non noto', ask: 'Chiedi alla persona', said: 'Detto dalla persona', basket: 'Con il cesto', maybe: 'chi ha chiamato ora è vicino a {place}' },
  // Draft words: a native reader checks them.
  ur: { unknown: 'جگہ معلوم نہیں', ask: 'اس شخص سے پوچھیں', said: 'اس شخص نے بتایا', basket: 'ٹوکری کے ساتھ', maybe: 'جس نے بلایا وہ اب {place} کے پاس ہے' },
})

/** A department with its names: the place a sender tapped is one of them, in the language the company keeps. */
export interface NamedPlace {
  readonly name: string
  readonly shortName: string
  readonly nameI18n: unknown
}
const namesOf = (place: NamedPlace): Readonly<Record<string, string>> =>
  Object.fromEntries(Object.entries(place.nameI18n && typeof place.nameI18n === 'object' ? place.nameI18n : {}).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].trim() !== ''))
/** The warehouse is no department of the factory, and a person can stand there: its own word, read in each language as a department's name is. */
export const WAREHOUSE_PLACE = Object.freeze({ name: 'Warehouse', shortName: 'Warehouse', nameI18n: Object.freeze({ en: 'Warehouse', it: 'Magazzino', ur: 'گودام' }) }) satisfies NamedPlace

/** Every word a department goes by. */
export const placeNamesOf = (place: NamedPlace): string[] => [...new Set([place.name, place.shortName, ...Object.values(namesOf(place))])]

/**
 * A kept place in the language of who reads it: "Cucitura" is "Stitching" for an English reader. Only a department's name and the warehouse's is turned; a line,
 * a station and a person's own words stay as they are, and so does a name that two departments share with different words for this reader.
 */
export function placeFor(place: string, departments: readonly NamedPlace[], locale: ReaderLocale): string {
  const plain = (words: string) => words.trim().toLocaleLowerCase('en')
  const named = (among: readonly NamedPlace[]) => among.filter((entry) => placeNamesOf(entry).some((name) => plain(name) === plain(place)))
  const own = named(departments)
  const words = new Set((own.length > 0 ? own : named([WAREHOUSE_PLACE])).map((entry) => placeText(namesOf(entry)[locale]) ?? placeText(entry.name)))
  const [one] = words
  if (words.size === 1 && one) return one
  // A department with the station behind it: the department is turned, the station keeps its name.
  const at = words.size === 0 ? place.indexOf(BEHIND) : -1
  return at < 0 ? place : `${placeFor(place.slice(0, at), departments, locale)}${place.slice(at)}`
}

/**
 * What stands in the place of the station's code and name for a call that hangs elsewhere; `basket`: the name of the basket it is about,
 * which says where to go while no place is known.
 */
export function placeShown(place: string | null, locale: ReaderLocale, basket: string | null = null): { readonly code: string; readonly name: string } {
  const words = SHOWN[locale]
  if (place !== null) return { code: place, name: words.said }
  return basket === null ? { code: words.unknown, name: words.ask } : { code: basket, name: words.basket }
}

/**
 * Where a call is, and where who called is since. Who calls for a person hurt often runs on for help: whoever comes goes to the place of the
 * call, and may ask the other one (`maybe`: that place, in the reader's language).
 */
export const stationShown = (station: string, maybe: string | null, locale: ReaderLocale): string => (maybe === null ? station : `${station}${BEHIND}${SHOWN[locale].maybe.replace('{place}', maybe)}`)
/** The same as a line of its own, under the place: a sentence with the place in it is not the same in every language. */
export const maybeShown = (maybe: string | null, locale: ReaderLocale): string | null => {
  if (maybe === null) return null
  const words = SHOWN[locale].maybe.replace('{place}', maybe)
  return words.charAt(0).toUpperCase() + words.slice(1)
}

// ---- how it is told where no page shows it: the bell, the mail, the push ----------------------------------------------------------

/** STATION: "from station SEW-01"; NEAR: "near Stitching"; BASKET: "about basket B-0431"; TEAM: "of team A"; UNKNOWN: "place not known". */
export const TOLD_PLACES = ['STATION', 'NEAR', 'BASKET', 'TEAM', 'UNKNOWN'] as const
export type ToldPlace = (typeof TOLD_PLACES)[number]

/**
 * The place a notice names, and its word. A team leader's ask is the team's; a call that says its place names that; one about a basket
 * the basket; else nobody knows it yet and the notice says so. Only a call from the station it hangs on names that station.
 */
export function toldPlaceOf(call: CallPlaceFacts & { readonly stationCode: string; readonly basket: string | null; readonly team: string | null }, locale: ReaderLocale): { readonly told: ToldPlace; readonly label: string } {
  if (call.team !== null) return { told: 'TEAM', label: call.team }
  const both = (place: string) => stationShown(place, call.callerPlace ?? null, locale)
  if (!call.standsElsewhere) return { told: 'STATION', label: both(call.stationCode) }
  if (call.place !== null) return { told: 'NEAR', label: both(call.place) }
  return call.basket === null ? { told: 'UNKNOWN', label: both(placeShown(null, locale).code) } : { told: 'BASKET', label: both(call.basket) }
}

// ---- whose call it is -------------------------------------------------------------------------------------------------------------

/**
 * The kinds of help that are one call per PERSON, also at one station: two people hurt at one station are two calls. Every other kind is one
 * call per station (the machine is down once, whoever says it). The database keeps the same list (HelpCall.perPerson).
 */
/** A person is hurt: the call every site has, whatever its list says. */
export const SAFETY_CODE = 'SAFETY' as const
export const PER_PERSON_CODES: readonly string[] = Object.freeze([SAFETY_CODE])
export const isPerPersonCode = (code: string): boolean => PER_PERSON_CODES.includes(code)

/**
 * Does this open call answer the next press of its kind on the device, "your call is out"? Always, except a call per person that names
 * nobody: the next press may be somebody else's, so it answers only the second tap of a moment (CALL_LIMITS.samePressMs).
 */
export const answersNextPress = (call: { readonly code: string; readonly named: boolean; readonly sentAt: Date }, pressedAt: Date): boolean =>
  !isPerPersonCode(call.code) || call.named || Math.abs(pressedAt.getTime() - call.sentAt.getTime()) <= CALL_LIMITS.samePressMs
