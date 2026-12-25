/** ISO 3166-1 country codes used for business addresses (not marketplace identifiers). */
export const BUSINESS_COUNTRIES = 'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'.split(' ')

/* ── The clock of a business ─────────────────────────────────────────────────────────────────────────────────────── */

/** What the column was born with. Nobody chose it: until December 2026 no page used the time zone of a business. */
export const BORN_ZONE = 'America/New_York'
const HOME = { country: 'IT', zone: 'Europe/Rome' }
/** Countries with more than one time: the one a business there has if nobody says another. */
const MAIN_ZONE: Record<string, string> = {
  AR: 'America/Buenos_Aires', AU: 'Australia/Sydney', BR: 'America/Sao_Paulo', CA: 'America/Toronto', CD: 'Africa/Kinshasa', CL: 'America/Santiago', CN: 'Asia/Shanghai', CY: 'Asia/Nicosia', DE: 'Europe/Berlin',
  EC: 'America/Guayaquil', ES: 'Europe/Madrid', GL: 'America/Godthab', ID: 'Asia/Jakarta', KZ: 'Asia/Almaty', MN: 'Asia/Ulaanbaatar', MX: 'America/Mexico_City', MY: 'Asia/Kuala_Lumpur', NZ: 'Pacific/Auckland',
  PF: 'Pacific/Tahiti', PG: 'Pacific/Port_Moresby', PT: 'Europe/Lisbon', RU: 'Europe/Moscow', UA: 'Europe/Kiev', US: BORN_ZONE, UZ: 'Asia/Tashkent',
}
export function isZone(zone: string | null | undefined): zone is string {
  try { return !!zone && !!new Intl.DateTimeFormat('en-CA', { timeZone: zone }) } catch { return false }
}
const zones = new Map<string, readonly string[]>()
/** The time zones of a country, the main one first; [] = none known. */
export function zonesOf(country: string): readonly string[] {
  const code = country === 'UK' ? 'GB' : country
  if (!/^[A-Z]{2}$/.test(code)) return []
  const held = zones.get(code)
  if (held) return held
  // A method since 2024, a plain field before that.
  const place = new Intl.Locale(`und-${code}`) as Intl.Locale & { getTimeZones?: () => string[]; timeZones?: string[] }
  const all = place.getTimeZones?.() ?? place.timeZones ?? [], main = MAIN_ZONE[code] ?? all[0]
  const list = main ? [main, ...all.filter((zone) => zone !== main)] : []
  zones.set(code, list)
  return list
}
/** The same zone can have two names ("Europe/Kyiv", "Europe/Kiev"). */
const oneName = (zone: string) => new Intl.DateTimeFormat('en-CA', { timeZone: zone }).resolvedOptions().timeZone

export interface BusinessClock {
  timeZone: string
  /** The home country, as a market is called: Great Britain is UK. */
  country: string
  /** CHOSEN: a person chose the time zone in Settings, Company. COUNTRY: it is the time of the country. HOME: nothing is filled in, so the Italian time. */
  how: 'CHOSEN' | 'COUNTRY' | 'HOME'
}
/**
 * The one rule for the clock of a business. The stored time zone counts when a person chose it (`since`), or when it is one of the
 * country. Else it says nothing: the row was born in New York, and nobody ever looked. Then the time of the country counts, and the
 * Italian one for a row that nobody ever filled in (it holds the two values it was born with, or no country).
 */
export function businessClock(row: { timezone: string; country: string; since?: Date | string | null } | null): BusinessClock {
  const code = row?.country.trim().toUpperCase() ?? '', known = /^[A-Z]{2}$/.test(code)
  const chosen = !!row?.since && isZone(row.timezone)
  if (!row || (!chosen && (!known || (code === 'US' && row.timezone === BORN_ZONE)))) return { timeZone: HOME.zone, country: HOME.country, how: 'HOME' }
  const country = !known ? HOME.country : code === 'GB' ? 'UK' : code
  if (chosen) return { timeZone: row.timezone, country, how: 'CHOSEN' }
  const own = zonesOf(code)
  const fits = isZone(row.timezone) && own.some((zone) => oneName(zone) === oneName(row.timezone))
  return { timeZone: fits ? row.timezone : own[0] ?? HOME.zone, country, how: 'COUNTRY' }
}
