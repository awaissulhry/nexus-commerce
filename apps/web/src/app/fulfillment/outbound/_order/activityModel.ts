/**
 * Outbound v2 (U3, ov2/order-customs-activity) — the Activity tab's words, pure (board O09Activity). Node tests import
 * it; ActivityTab.tsx only draws what it returns.
 *
 *   activityFeed(o, now)     every parcel's audit rows (shipments[].activity) and the order's ship-to edits
 *                            (orderActivity), merged, newest first: label, tone, "<when> · <who>", "Parcel n · A → B";
 *                            the empty words; "Newest 50 shown" when the read hit its cap
 *   noteRows(notes, now)     the order's notes, newest first: who, when, body
 *   addNoteHeld(s)           why Add note waits: Working… · Reload to check first · Type a note first
 *   savedSince(notes, b, t)  after an unknown answer: does the fresh read hold this note, made at or after the press?
 *
 * Who: an audit row carries only `userId` today → "A teammate" when set, "Nexus" when not (a step the system took).
 * A row with `userName` (asked of the backend) shows that name.
 */
import type { Tone } from './orderModalModel'
import { STATUS } from './parcelsModel'

/** One AuditLog row as the order read returns it (fulfillment.routes.ts outbound/orders/:id). */
export interface AuditRow {
  id: string
  entityId: string
  action: string
  before?: unknown
  after?: unknown
  metadata?: unknown
  userId: string | null
  userName?: string | null
  createdAt: string
}

export interface ActivityOrder {
  shipments: ReadonlyArray<{ id: string; status: string; activity?: readonly unknown[] }>
  orderActivity?: readonly unknown[]
}

/** The order read keeps the newest 50 audit rows of the order and its parcels (one query, `take: 50`). */
export const AUDIT_CAP = 50

const LABEL: Record<string, string> = {
  'print-label': 'Label bought',
  'void-label': 'Label voided',
  'void-label-failed': 'Void failed',
  'mark-shipped': 'Marked shipped',
  hold: 'Put on hold',
  release: 'Released',
  'auto-cancel-from-order': 'Cancelled with the order',
  'manual-cancel': 'Cancelled',
  'ship-to-edit': 'Ship-to address edited',
  'ship-to-revert': 'Channel address restored',
}

/** The action in words: a known one by name, any other with its dashes as spaces ("split-parcel" → "Split parcel"). */
export function actionLabel(action: string): string {
  if (LABEL[action]) return LABEL[action]
  const words = action.replace(/[-_]+/g, ' ').trim()
  return words ? words[0].toUpperCase() + words.slice(1) : 'Changed'
}

/** The row's tone, as the old drawer coloured it: void / cancel danger, hold warning, shipped / print / release success. */
export function actionTone(action: string): Tone {
  if (action.includes('void') || action.includes('cancel')) return 'danger'
  if (action.includes('hold')) return 'warning'
  if (action.includes('release') || action.includes('shipped') || action.includes('print')) return 'success'
  return 'neutral'
}

export function whoWords(row: Pick<AuditRow, 'userId' | 'userName'>): string {
  if (row.userName) return row.userName
  return row.userId ? 'A teammate' : 'Nexus'
}

const pad = (n: number) => String(n).padStart(2, '0')
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()

/** "Today 10:12" · "Yesterday 18:40" · "Mon 7 Dec, 21:02" (the board's words). */
export function whenWords(iso: string, now: number): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return 'Time not known'
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`
  const today = new Date(now)
  if (sameDay(d, today)) return `Today ${time}`
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  if (sameDay(d, yesterday)) return `Yesterday ${time}`
  return `${d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}, ${time}`
}

const statusOf = (v: unknown): string | null => {
  const s = v && typeof v === 'object' ? (v as { status?: unknown }).status : null
  return typeof s === 'string' && s ? s : null
}

/** A parcel status in the Parcels tab's words; one it does not name (CANCELLED) in plain words. */
export function statusWord(s: string): string {
  const named = STATUS[s]?.[1]
  if (named) return named
  const words = s.toLowerCase().replace(/_/g, ' ')
  return words[0].toUpperCase() + words.slice(1)
}

export interface ActivityRow {
  key: string
  label: string
  tone: Tone
  /** "<when> · <who>". */
  byline: string
  /** "Parcel 2 · Packed → Label printed", "Parcel 1", or null (an order row). */
  detail: string | null
}

export interface ActivityFeed {
  rows: ActivityRow[]
  /** The words when there is no row. */
  empty: string | null
  /** "Newest 50 shown" when the read hit its cap. */
  capped: string | null
}

const asRows = (list: readonly unknown[] | undefined) => (list ?? []) as readonly AuditRow[]

export function activityFeed(o: ActivityOrder, now: number): ActivityFeed {
  // Numbered as the Parcels tab numbers them: the live parcels in the order they were made (a cancelled one is history).
  const live = o.shipments.filter((s) => s.status !== 'CANCELLED')
  const nOf = (id: string) => { const i = live.findIndex((p) => p.id === id); return i >= 0 ? i + 1 : null }
  const merged: Array<{ row: AuditRow; parcelId: string | null }> = [
    ...o.shipments.flatMap((s) => asRows(s.activity).map((row) => ({ row, parcelId: s.id }))),
    ...asRows(o.orderActivity).map((row) => ({ row, parcelId: null })),
  ]
  merged.sort((a, b) => (Date.parse(b.row.createdAt) || 0) - (Date.parse(a.row.createdAt) || 0) || (a.row.id < b.row.id ? 1 : -1))
  const rows = merged.map(({ row, parcelId }): ActivityRow => {
    let detail: string | null = null
    if (parcelId) {
      const n = nOf(parcelId)
      const parcel = n ? `Parcel ${n}` : 'A cancelled parcel'
      const before = statusOf(row.before)
      const after = statusOf(row.after)
      detail = before && after && before !== after ? `${parcel} · ${statusWord(before)} → ${statusWord(after)}`
        : after && !before ? `${parcel} · ${statusWord(after)}` : parcel
    }
    return { key: row.id, label: actionLabel(row.action), tone: actionTone(row.action), byline: `${whenWords(row.createdAt, now)} · ${whoWords(row)}`, detail }
  })
  return {
    rows,
    empty: rows.length ? null : o.shipments.length ? 'Nothing has happened to the parcels yet.' : 'No parcel yet, so nothing has happened here.',
    capped: merged.length >= AUDIT_CAP ? `Newest ${AUDIT_CAP} shown` : null,
  }
}

/** One OrderNote as GET /orders/:id/notes returns it. */
export interface OrderNoteRow {
  id: string
  body: string
  authorEmail?: string | null
  authorUserId?: string | null
  pinned?: boolean
  createdAt: string
}

export function noteRows(notes: readonly OrderNoteRow[], now: number) {
  return [...notes]
    .sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0))
    .map((n) => ({ key: n.id, who: n.authorEmail || 'A teammate', when: whenWords(n.createdAt, now), body: n.body }))
}

export const NOTE_EMPTY = 'Type a note first'
export const NOTE_RELOAD = 'Reload to check first'

/** Why Add note waits; null = it may be pressed. */
export function addNoteHeld(s: { text: string; saving: boolean; unsure: boolean }): string | null {
  if (s.saving) return 'Working…'
  if (s.unsure) return NOTE_RELOAD
  if (!s.text.trim()) return NOTE_EMPTY
  return null
}

/**
 * After an unknown answer: the fresh read has a note with this body made at or after the press. The server's clock and
 * the browser's may differ a little, so "after the press" allows a minute before it.
 */
export const CLOCK_SLACK_MS = 60_000
export function savedSince(notes: readonly OrderNoteRow[], body: string, pressedAt: number): boolean {
  const want = body.trim()
  return notes.some((n) => n.body.trim() === want && (Date.parse(n.createdAt) || 0) >= pressedAt - CLOCK_SLACK_MS)
}
