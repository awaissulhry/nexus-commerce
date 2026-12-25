/** How the page Bids says a time and a short fact. Pure. The short forms of the models ("46.4 % · 30 d") are for tables. */
import { whenSaid as said } from '../../dayparting/_model/clock'

/** "Today 09:12", "Yesterday 17:40", "Tomorrow 06:00", "11 Dec 08:05"; `inside`: in the middle of a sentence ("today 09:12"). */
export function whenSaid(iso: string | null | undefined, { inside = false, now = new Date() }: { inside?: boolean; now?: Date } = {}): string {
  if (!iso || !Number.isFinite(Date.parse(iso))) return '–'
  // Read a day later from tomorrow's side: what is "today" there is tomorrow here.
  const next = said(iso, undefined, new Date(now.getTime() + 86_400_000)), text = next.startsWith('Today ') ? next.replace('Today', 'Tomorrow') : said(iso, undefined, now)
  return inside ? text.replace(/^(Today|Yesterday|Tomorrow)/, (w) => w.toLowerCase()) : text
}

/** "7 orders · ACoS 46.4 % · 30 d" is "7 orders, ACoS 46.4%, 30 days". */
export const plainText = (s: string): string => s.replace(/ · /g, ', ').replace(/(\d) %/g, '$1%').replace(/\b(\d+) d\b/g, (_, n: string) => `${n} ${n === '1' ? 'day' : 'days'}`)
