/** Days as words for Today; the same way of writing as Insights. Pure. */
export { dayWords, euros, ownMoney, pct, signed } from '../insights/_lib/words'

export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const at = (day: string) => new Date(`${day}T00:00:00Z`)
export const addDays = (day: string, days: number) => new Date(at(day).getTime() + days * 86_400_000).toISOString().slice(0, 10)
export const weekday = (day: string) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][at(day).getUTCDay()]
