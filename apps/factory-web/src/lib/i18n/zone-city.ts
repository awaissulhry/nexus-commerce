/** The names of the clocks people know by another name in Italian, or whose city is not in the zone's own name. */
const CITY: Readonly<Record<string, readonly [en: string, it: string]>> = {
  'Europe/Athens': ['Athens', 'Atene'], 'Europe/Berlin': ['Berlin', 'Berlino'], 'Europe/Brussels': ['Brussels', 'Bruxelles'], 'Europe/Bucharest': ['Bucharest', 'Bucarest'], 'Europe/Copenhagen': ['Copenhagen', 'Copenaghen'], 'Europe/Dublin': ['Dublin', 'Dublino'],
  'Europe/Lisbon': ['Lisbon', 'Lisbona'], 'Europe/Ljubljana': ['Ljubljana', 'Lubiana'], 'Europe/London': ['London', 'Londra'], 'Europe/Luxembourg': ['Luxembourg', 'Lussemburgo'], 'Europe/Belgrade': ['Belgrade', 'Belgrado'], 'Europe/Paris': ['Paris', 'Parigi'],
  'Europe/Prague': ['Prague', 'Praga'], 'Europe/Rome': ['Rome', 'Roma'], 'Europe/Stockholm': ['Stockholm', 'Stoccolma'], 'Europe/Tirane': ['Tirana', 'Tirana'], 'Europe/Vatican': ['Vatican City', 'Città del Vaticano'], 'Europe/Warsaw': ['Warsaw', 'Varsavia'],
  'Europe/Zagreb': ['Zagreb', 'Zagabria'], 'Europe/Zurich': ['Zurich', 'Zurigo'], 'Africa/Algiers': ['Algiers', 'Algeri'], 'Africa/Cairo': ['Cairo', 'Il Cairo'], 'Africa/Tunis': ['Tunis', 'Tunisi'], 'Asia/Jerusalem': ['Jerusalem', 'Gerusalemme'],
  'Asia/Dhaka': ['Dhaka', 'Dacca'], 'Asia/Kolkata': ['Kolkata', 'Calcutta'], 'Asia/Shanghai': ['Shanghai', 'Shanghai'], 'America/Mexico_City': ['Mexico City', 'Città del Messico'], 'America/Sao_Paulo': ['São Paulo', 'San Paolo'], 'America/Bogota': ['Bogotá', 'Bogotà'],
}
/** A clock by its city, as people say it: "Karachi". */
export const cityOf = (zone: string, locale: string): string => CITY[zone]?.[locale === 'it' ? 1 : 0] ?? (zone.split('/').at(-1) ?? zone).replaceAll('_', ' ')
