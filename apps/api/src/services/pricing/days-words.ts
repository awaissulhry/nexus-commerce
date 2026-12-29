/** A day in a sentence for a person: "2027-01-31" → "31 Jan"; with the year when it is not this one or the next. */
export function dayWords(day: string, now = new Date()): string {
  const date = new Date(`${day.slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return day
  const far = Math.abs(date.getTime() - now.getTime()) > 300 * 86_400_000
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', ...(far ? { year: 'numeric' } : {}), timeZone: 'UTC' }).format(date).replace('Sept', 'Sep')
}
