/** The clock of the days of the ads pages. */
export const ADS_CLOCK = 'Europe/Rome'
export const dayIn = (at: Date, zone: string): string => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)
