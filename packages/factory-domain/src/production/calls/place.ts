/**
 * Where a call for help comes from. A call goes out AT ONCE, so it always hangs on a station (HelpCall.stationId): the one its sender
 * stands at, or, when they stand at no station (an own phone with no department picked, a tablet nobody placed), one of the people who
 * answer it. Such a call says so (`standsElsewhere`), with the place its sender said or their phone knew (`place`; null: not said yet).
 * Every reader takes the place from here, never the station a call only hangs on: whoever comes to help runs to the place they read. Pure.
 */

import { CALL_LIMITS } from './rules'

export const PLACE_LOCALES = ['en', 'it'] as const
export type PlaceLocale = (typeof PLACE_LOCALES)[number]
/** The language of a company's words for a place (its own people read them). */
export const placeLocaleOf = (locale: string | null | undefined): PlaceLocale => (locale === 'en' ? 'en' : 'it')

/** The place of a call, as the database keeps it. */
export interface CallPlaceFacts {
  /** The sender does not stand at the station the call hangs on. */
  readonly standsElsewhere: boolean
  /** The place they said; null: not said yet (or they stand at the station). */
  readonly place: string | null
}

export const PLACE_MAX = 200
/** A place to keep: one line, never blank, never longer than the database takes; null: none. */
export function placeText(words: string | null | undefined): string | null {
  const line = (words ?? '').replace(/\s+/g, ' ').trim().slice(0, PLACE_MAX).trim()
  return line === '' ? null : line
}
/** A station as the place of a sender whose call is out already and hangs somewhere else. */
export const placeOfStation = (station: { readonly code: string; readonly name: string }): string => placeText(`${station.code} · ${station.name}`)!

/** What a call shows in the place of a station: its short name and its line under it. */
const SHOWN: Readonly<Record<PlaceLocale, { readonly unknown: string; readonly ask: string; readonly said: string; readonly basket: string }>> = Object.freeze({
  en: { unknown: 'Place not known', ask: 'Ask the person', said: 'Said by the person', basket: 'With the basket' },
  it: { unknown: 'Luogo non noto', ask: 'Chiedi alla persona', said: 'Detto dalla persona', basket: 'Con il cesto' },
})

/**
 * What stands in the place of the station's code and name for a call that hangs elsewhere; `basket`: the name of the basket it is about,
 * which says where to go while no place is known.
 */
export function placeShown(place: string | null, locale: PlaceLocale, basket: string | null = null): { readonly code: string; readonly name: string } {
  const words = SHOWN[locale]
  if (place !== null) return { code: place, name: words.said }
  return basket === null ? { code: words.unknown, name: words.ask } : { code: basket, name: words.basket }
}

// ---- how it is told where no page shows it: the bell, the mail, the push ----------------------------------------------------------

/** STATION: "from station SEW-01"; NEAR: "near Stitching"; BASKET: "about basket B-0431"; TEAM: "of team A"; UNKNOWN: "place not known". */
export const TOLD_PLACES = ['STATION', 'NEAR', 'BASKET', 'TEAM', 'UNKNOWN'] as const
export type ToldPlace = (typeof TOLD_PLACES)[number]

/**
 * The place a notice names, and its word. A team leader's ask is the team's; a call that says its place names that; one about a basket
 * the basket; else nobody knows it yet and the notice says so. Only a call from the station it hangs on names that station.
 */
export function toldPlaceOf(call: CallPlaceFacts & { readonly stationCode: string; readonly basket: string | null; readonly team: string | null }, locale: PlaceLocale): { readonly told: ToldPlace; readonly label: string } {
  if (call.team !== null) return { told: 'TEAM', label: call.team }
  if (!call.standsElsewhere) return { told: 'STATION', label: call.stationCode }
  if (call.place !== null) return { told: 'NEAR', label: call.place }
  return call.basket === null ? { told: 'UNKNOWN', label: placeShown(null, locale).code } : { told: 'BASKET', label: call.basket }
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
