/** The clock of the days of the ads pages. */
export const ADS_CLOCK = 'Europe/Rome'
const FORMAT = new Map<string, Intl.DateTimeFormat>()
/** The day there, as YYYY-MM-DD: half past eleven at night in London is the next day in Rome. */
export function dayIn(at: Date, zone: string): string {
  let f = FORMAT.get(zone)
  if (!f) FORMAT.set(zone, f = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }))
  return f.format(at)
}
