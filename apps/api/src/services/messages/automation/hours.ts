/**
 * Messages › Automatic — when a buyer may be written to: between `sendFrom` and `sendTo` on the buyer's clock, never at
 * night. PURE. (The review mailer's own hours answer "now" at 3 in the morning when no hour is set: not used here.)
 */
export interface Hours { sendFrom: number; sendTo: number; timeZone: string }

function clockIn(at: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(at)
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0)
  return { year: n('year'), month: n('month'), day: n('day'), hour: n('hour'), minute: n('minute'), second: n('second') }
}
/** The moment a clock in `timeZone` shows this day and hour. Asked twice: a change to summer time moves the first guess. */
export function momentAt(year: number, month: number, day: number, hour: number, timeZone: string): Date {
  const wanted = Date.UTC(year, month - 1, day, hour)
  let guess = wanted
  for (let i = 0; i < 2; i++) { const c = clockIn(new Date(guess), timeZone); guess += wanted - Date.UTC(c.year, c.month - 1, c.day, c.hour, c.minute, c.second) }
  return new Date(guess)
}
/** `from` itself when it lies inside the hours, else the start of the next ones. */
export function nextMoment(from: Date, { sendFrom, sendTo, timeZone }: Hours): Date {
  const c = clockIn(from, timeZone)
  if (c.hour >= sendFrom && c.hour < sendTo) return from
  return momentAt(c.year, c.month, c.day + (c.hour >= sendTo ? 1 : 0), sendFrom, timeZone)
}
/** 00:00 of this day on that clock: the daily limit counts from here. */
export function dayStart(at: Date, timeZone = 'Europe/Rome'): Date {
  const c = clockIn(at, timeZone)
  return momentAt(c.year, c.month, c.day, 0, timeZone)
}
