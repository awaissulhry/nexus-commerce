/** Calendar — the answers of the server (`apps/api/src/services/calendar`). Days: 'YYYY-MM-DD' in the time of the business. */
export type Kind = 'sale' | 'price' | 'order' | 'arrive' | 'amazon' | 'carrier' | 'event' | 'ads' | 'content' | 'tax' | 'reminder' | 'note'
export interface Entry {
  id: string
  kind: Kind
  from: string
  until: string | null
  text: string
  title: string
  detail: string
  owner: { label: string; href: string } | null
  lock: string | null
  tone: 'now' | 'late' | null
  facts: Array<[string, string]>
  source: string | null
  own?: { title: string; words: string; done?: boolean; lift?: number; updatedAt?: string }
}
export interface Need { id: string; when: string; what: string; button: { label: string; href: string } | { label: string; plan: { name: string; firstDay: string; lastDay: string } }; entry: string; tone: 'danger' | 'warning' }
export interface CalendarAnswer { today: string; timeZone: string; entries: Entry[]; needs: Need[]; kinds: Kind[]; failed: Array<{ words: string; kinds: Kind[] }>; readAt: string }
export interface DayAnswer { day: string; lines: Array<{ words: string; href: string | null }>; failed: string[] }
export interface MoveAnswer { moved: boolean; question?: { title: string; words: string[]; warnings: string[]; yes: string }; undo?: { id: string; from: string; until: string | null }; words?: string }
