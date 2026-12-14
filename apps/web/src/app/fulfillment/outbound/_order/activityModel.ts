/**
 * Outbound v2 (U3, ov2/order-customs-activity) — the Activity tab's words, pure (board O09Activity). Node tests import
 * it; ActivityTab.tsx only draws what it returns.
 *
 *   activityFeed(o, now)     every parcel's audit rows (shipments[].activity) and the order's ship-to edits
 *                            (orderActivity), merged, newest first: "Label bought · parcel 1", tone, "<when> · <who>", "A → B";
 *                            the empty words; "Newest 50 shown" when the read hit its cap
 *   noteRows(notes, now, me) the order's notes, newest first: who ("You" · "A teammate", never an e-mail), when, body
 *   addNoteHeld(s)           why Add note waits: Saving… · Working… · Reload to check first · Type a note first
 *   noteBoxLocked(s)         the note box is read-only while its save runs (text typed then could be lost)
 *   noteIntent(o, b, last)   the key slot of one Add note press: the same text after an unknown answer → the same slot
 *   savedSince(notes, b, t)  after an unknown answer: does the fresh read hold this note, made at or after the press?
 *
 * Who: an audit row's `userName` (the display name, never an e-mail) when the read gives one; else "A teammate" when a
 * person did it (`userId` set), "Nexus" when not (a step the system took).
 */
import type { Tone } from './orderModalModel'
import { STATUS } from './parcelsModel'
import { clockWords, dayWords, whenWords } from '../../_lib/whenWords'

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

/**
 * Every action the API writes on a Shipment (and the order's ship-to rows) in operator words (board O09Activity). Each
 * says only what the row records: "Void not confirmed" is a row the carrier left unanswered, not a void.
 */
const LABEL: Record<string, string> = {
  'print-label': 'Label bought',
  'label-purchase-started': 'Label purchase started',
  'label-purchase-unknown': 'Label purchase not confirmed',
  'label-purchase-reconciled': 'Label found with the carrier and recorded',
  'label-purchase-cleared': 'Label purchase cleared',
  'label-bought-not-recorded': 'Label bought but not recorded',
  'void-label': 'Label voided',
  'void-label-failed': 'Void failed',
  'void-label-unknown': 'Void not confirmed',
  'void-label-not-recorded': 'Label voided but not recorded',
  'void-checked': 'Void checked at the carrier',
  'mark-shipped': 'Marked shipped',
  'tracking-upload-send-missing': 'Tracking upload queued',
  hold: 'Put on hold',
  release: 'Released',
  'auto-cancel-from-order': 'Cancelled with the order',
  'manual-cancel': 'Cancelled',
  'soft-delete': 'Shipment deleted',
  restore: 'Shipment restored',
  'hard-delete': 'Shipment deleted for good',
  create: 'Shipment created',
  'ship-to-edit': 'Ship-to address edited',
  'ship-to-revert': 'Channel address restored',
}

/** Rows whose before / after is not the parcel's status (a tracking message's PENDING): no "A → B" for them. */
const NOT_A_PARCEL_STATUS = new Set(['tracking-upload-send-missing', 'label-purchase-reconciled'])

const statusOf = (v: unknown): string | null => {
  const s = v && typeof v === 'object' ? (v as { status?: unknown }).status : null
  return typeof s === 'string' && s ? s : null
}

/**
 * The action in words: a known one by name; any other never as its raw name — the status it moved the parcel to when
 * the row records one ("Packed"), else "Shipment changed" (a parcel row) or "Order changed".
 */
export function actionLabel(action: string, row?: Pick<AuditRow, 'before' | 'after'>, onParcel = true): string {
  if (LABEL[action]) return LABEL[action]
  const before = statusOf(row?.before)
  const after = statusOf(row?.after)
  if (after && after !== before) return statusWord(after)
  return onParcel ? 'Shipment changed' : 'Order changed'
}

/** The row's tone, as the old drawer coloured it: void / cancel / delete danger, hold and "not confirmed" warning, shipped / print / release / restore success. */
export function actionTone(action: string): Tone {
  if (action.includes('unknown') || action.includes('not-recorded')) return 'warning'
  // A check at the carrier records what it found, not a failure.
  if (action === 'void-checked') return 'neutral'
  if (action.includes('void') || action.includes('cancel') || action.includes('delete')) return 'danger'
  if (action.includes('hold')) return 'warning'
  if (action.includes('release') || action.includes('shipped') || action.includes('print') || action === 'restore') return 'success'
  return 'neutral'
}

export function whoWords(row: Pick<AuditRow, 'userId' | 'userName'>): string {
  if (row.userName) return row.userName
  return row.userId ? 'A teammate' : 'Nexus'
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
  /** "Packed → Label printed", "Packed" (a row that only records the new status), or null (no status recorded). */
  detail: string | null
  /** When it happened (ISO), for the day groups. */
  at: string
  /** Who, in words. */
  who: string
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
    // The board's rows: the parcel in the title ("Label bought · parcel 1"), the status change on the detail line.
    let label = actionLabel(row.action, row, !!parcelId)
    let detail: string | null = null
    if (parcelId) {
      const n = nOf(parcelId)
      label = `${label} · ${n ? `parcel ${n}` : 'a cancelled parcel'}`
      const before = NOT_A_PARCEL_STATUS.has(row.action) ? null : statusOf(row.before)
      const after = NOT_A_PARCEL_STATUS.has(row.action) ? null : statusOf(row.after)
      detail = before && after && before !== after ? `${statusWord(before)} → ${statusWord(after)}`
        : after && !before ? statusWord(after) : null
    }
    return { key: row.id, label, tone: actionTone(row.action), byline: `${whenWords(row.createdAt, { now })} · ${whoWords(row)}`, detail, at: row.createdAt, who: whoWords(row) }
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
  /** The author's display name from GET /orders/:id/notes (never an e-mail); null when there is none. */
  authorName?: string | null
  pinned?: boolean
  createdAt: string
}

/**
 * The note's author in words. GET /orders/:id/notes carries only `authorUserId` and `authorEmail` (no display name), and
 * an e-mail is never shown as a person's name: the signed-in user's own note → "You", any other → "A teammate".
 */
/**
 * Who wrote a note: "You" (the signed-in person), else the API's display name, else "A teammate" for a person with no
 * display name, else "Nexus" (no person: a rule or the system). Never the e-mail (privacy ruling 2026-12-11).
 */
export function noteAuthor(n: Pick<OrderNoteRow, 'authorUserId' | 'authorName'>, meId: string | null | undefined): string {
  if (meId && n.authorUserId === meId) return 'You'
  const name = n.authorName?.trim()
  if (name) return name
  return n.authorUserId ? 'A teammate' : 'Nexus'
}

export function noteRows(notes: readonly OrderNoteRow[], now: number, meId?: string | null) {
  return [...notes]
    .sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0))
    .map((n) => ({ key: n.id, who: noteAuthor(n, meId), when: whenWords(n.createdAt, { now }), body: n.body }))
}

export const NOTE_EMPTY = 'Type a note first'
export const NOTE_RELOAD = 'Reload to check first'
export const NOTE_SAVING = 'Saving…'
export const NOTE_WORKING = 'Working…'

/** Why Add note waits; null = it may be pressed. `saving` = this note's save runs; `busy` = another write of the popup. */
export function addNoteHeld(s: { text: string; saving: boolean; busy?: boolean; unsure: boolean }): string | null {
  if (s.saving) return NOTE_SAVING
  if (s.busy) return NOTE_WORKING
  if (s.unsure) return NOTE_RELOAD
  if (!s.text.trim()) return NOTE_EMPTY
  return null
}

/** The note box is read-only while its save runs: the answer then clears the box, so nothing typed meanwhile is lost. */
export function noteBoxLocked(s: { saving: boolean }): boolean {
  return s.saving
}

/**
 * One Add note press-intent: the name of its key slot (`commandKeyFor`). The same text after an unknown answer (`last`
 * kept) → the same slot, whose key the slot kept, so the server replays the first note instead of making a second.
 * Other text, another order, or no `last` (the answer was known, or the read showed the note) → a new slot, a new key.
 */
export interface NoteIntent { orderId: string; body: string; name: string }
export function noteIntent(orderId: string, body: string, last: NoteIntent | null, mint: () => string = () => crypto.randomUUID()): NoteIntent {
  const b = body.trim()
  if (last && last.orderId === orderId && last.body === b) return last
  return { orderId, body: b, name: `order-note-add:${orderId}:${mint()}` }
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

/** One day of the feed (Layout B, board O09Activity): "Today", "Yesterday", "Thu 10 Dec"; repeats folded. */
export interface ActivityDay {
  day: string
  rows: Array<ActivityRow & { time: string; repeated: number }>
}

/**
 * The feed by day, newest first; the same step by the same person on the same parcel, one after the other, is one row
 * with "Repeated n times" (a scan loop or a retried upload must not push the rest off the tab).
 */
export function activityDays(rows: readonly ActivityRow[], now: number): ActivityDay[] {
  const out: ActivityDay[] = []
  for (const r of rows) {
    const w = whenWords(r.at, { now })
    const day = /^(Today|Yesterday) /.test(w) ? w.split(' ')[0] : dayWords(r.at, { now })
    let d = out[out.length - 1]
    if (!d || d.day !== day) { d = { day, rows: [] }; out.push(d) }
    const last = d.rows[d.rows.length - 1]
    if (last && last.label === r.label && last.detail === r.detail && last.who === r.who) { last.repeated += 1; continue }
    d.rows.push({ ...r, time: `${clockWords(r.at)} · ${r.who}`, repeated: 1 })
  }
  return out
}
