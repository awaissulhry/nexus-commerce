/**
 * The number to call when someone is badly hurt. It belongs to the SITE: the floor shows it big before any form, on a red page, so it must
 * be the number of the country the factory stands in. The office may type another one (a hospital next door), and says once that it is
 * right ("Get the factory ready"); until then the start of the country counts. Pure.
 */

/** The start for a country with a number of its own; every other one starts with 112 (the European Union, and the number a GSM phone knows). */
const STARTS: Readonly<Record<string, string>> = Object.freeze({ PK: '1122' })
export const COMMON_EMERGENCY_NUMBER = '112'

/** What a site starts with, by the country of its address (two letters; unknown: the common one). */
export const emergencyStart = (country: string | null | undefined): string => STARTS[(country ?? '').trim().toUpperCase()] ?? COMMON_EMERGENCY_NUMBER

/** The site's number: the office's own, else the start of its country. */
export const emergencyNumberOf = (own: string | null | undefined, country: string | null | undefined): string => own ?? emergencyStart(country)

/** A number a phone can dial: digits, spaces and "-", a "+" in front (the database holds the same). */
const DIALLED = /^\+?[0-9]([0-9 -]{0,17}[0-9])$/
/** The number as it is kept, or null when no phone could dial it. */
export function emergencyText(typed: string): string | null {
  const number = typed.replace(/\s+/g, ' ').trim()
  return DIALLED.test(number) ? number : null
}

/** The link that opens the phone with the number. */
export const emergencyLink = (number: string): string => `tel:${number.replace(/[ -]/g, '')}`
