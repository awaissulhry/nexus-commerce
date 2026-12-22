import { COUNTRY_CODES } from './geo'

/**
 * The time zones of a country, from the list that every browser and the server carry (Intl), so no zone is typed here by hand and no country
 * is forgotten: a new company or site gets the clock of where it stands.
 */

/** The zones of the countries a factory names most, for a browser that knows its zones but not whose they are; and Kosovo's, which the list does not name. */
const KNOWN: Readonly<Record<string, readonly string[]>> = { IT: ['Europe/Rome'], PK: ['Asia/Karachi'], GB: ['Europe/London'], FR: ['Europe/Paris'], DE: ['Europe/Berlin'], RO: ['Europe/Bucharest'], AL: ['Europe/Tirane'], TN: ['Africa/Tunis'], IN: ['Asia/Kolkata'], BD: ['Asia/Dhaka'], CN: ['Asia/Shanghai'], TR: ['Europe/Istanbul'], XK: ['Europe/Belgrade'] }

type ZonesOfLocale = { readonly timeZones?: readonly string[]; readonly getTimeZones?: () => readonly string[] | undefined }

/** Every zone of a country (its two-letter code); none for a code that is no country. */
export function zonesOfCountry(country: string | null | undefined): readonly string[] {
  const code = (country ?? '').trim().toUpperCase()
  if (!COUNTRY_CODES.includes(code)) return []
  try {
    const locale = new Intl.Locale(`und-${code}`) as unknown as ZonesOfLocale
    const zones = locale.getTimeZones?.() ?? locale.timeZones
    if (zones && zones.length > 0) return zones
  } catch {
    // An older browser: the short list below.
  }
  return KNOWN[code] ?? []
}

/** The zone of a country that has only one; null: several (somebody picks), or none known. */
export function zoneOfCountry(country: string | null | undefined): string | null {
  const zones = zonesOfCountry(country)
  return zones.length === 1 ? zones[0]! : null
}

/** Every zone there is, by name. */
export function allZones(): readonly string[] {
  const known = (Intl as unknown as { supportedValuesOf?: (key: 'timeZone') => string[] }).supportedValuesOf?.('timeZone') ?? Object.values(KNOWN).flat()
  return [...new Set([...known, ...COUNTRY_CODES.flatMap((code) => zonesOfCountry(code))])].sort()
}
