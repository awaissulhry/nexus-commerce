/**
 * The Calendar keeps no date of its own but notes and reminders: every other entry is read from the area that owns it, says so,
 * and opens there. Days are 'YYYY-MM-DD' in the time of the business; both days of an entry are in it.
 */
import type { Viewer } from '../../lib/auth/viewer.js'

export const KINDS = ['sale', 'price', 'order', 'arrive', 'amazon', 'carrier', 'event', 'ads', 'content', 'tax', 'reminder', 'note'] as const
export type Kind = (typeof KINDS)[number]
export interface Entry {
  /** `<source>:<id>`; the write side finds the owner with it. */
  id: string
  kind: Kind
  from: string
  /** The last day, when it is not the first one. */
  until: string | null
  /** Short, for the board. */
  text: string
  title: string
  detail: string
  /** The page that owns it; null = it is changed here. */
  owner: { label: string; href: string } | null
  /** Why it stays on its day; null = it can be moved. */
  lock: string | null
  tone: 'now' | 'late' | null
  facts: Array<[string, string]>
  /** Where a public date comes from, in words. */
  source: string | null
  /** A note, a reminder or an own event: what its window opens with. */
  own?: { title: string; words: string; done?: boolean; lift?: number; updatedAt?: string }
}
export interface Need { id: string; when: string; what: string; button: { label: string; href: string } | { label: string; plan: { name: string; firstDay: string; lastDay: string } }; entry: string; tone: 'danger' | 'warning' }
export interface Ask { from: string; until: string; today: string; timeZone: string; country: string; now: Date; viewer: Viewer }

export const many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : more}`
const format = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
/** "Mon 4 Jan" */
export const longDay = (day: string) => format.format(new Date(`${day}T00:00:00Z`)).replace(',', '').replace('Sept', 'Sep')
export const lastOf = (e: Pick<Entry, 'from' | 'until'>) => e.until ?? e.from
export const within = (e: Pick<Entry, 'from' | 'until'>, ask: Pick<Ask, 'from' | 'until'>) => e.from <= ask.until && lastOf(e) >= ask.from
