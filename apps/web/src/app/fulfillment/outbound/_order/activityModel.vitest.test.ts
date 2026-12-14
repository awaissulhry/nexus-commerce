/**
 * Outbound v2 ov2/order-customs-activity — the Activity tab's words (board O09Activity): labels, tones, who, the merge
 * order, the 50-row cap, the empty words, the notes and why Add note waits.
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  actionLabel, actionTone, activityDays, activityFeed, addNoteHeld, AUDIT_CAP, CLOCK_SLACK_MS, NOTE_EMPTY, NOTE_RELOAD, NOTE_SAVING, NOTE_WORKING,
  noteAuthor, noteBoxLocked, noteIntent, noteRows, savedSince, statusWord, whoWords, type AuditRow,
} from './activityModel'
import { ActivityTab } from './ActivityTab'

const NOW = new Date(2026, 11, 10, 15, 0).getTime()
const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).toISOString()
const row = (over: Partial<AuditRow> & { id: string }): AuditRow => ({ entityId: 's1', action: 'hold', userId: null, createdAt: at(10, 9), ...over })

describe('labels, tones, who, when', () => {
  it('every named action in operator words', () => {
    expect(['print-label', 'void-label', 'void-label-failed', 'mark-shipped', 'hold', 'release', 'auto-cancel-from-order', 'manual-cancel', 'ship-to-edit', 'ship-to-revert'].map((a) => actionLabel(a)))
      .toEqual(['Label bought', 'Label voided', 'Void failed', 'Marked shipped', 'Put on hold', 'Released', 'Cancelled with the order', 'Cancelled',
        'Ship-to address edited', 'Channel address restored'])
    expect(['soft-delete', 'restore', 'hard-delete', 'void-label-unknown', 'void-checked', 'label-purchase-unknown', 'tracking-upload-send-missing'].map((a) => actionLabel(a)))
      .toEqual(['Shipment deleted', 'Shipment restored', 'Shipment deleted for good', 'Void not confirmed', 'Void checked at the carrier',
        'Label purchase not confirmed', 'Tracking upload queued'])
  })
  it('an unknown action never shows its raw name: the status it moved to, else "Shipment changed" / "Order changed"', () => {
    expect(actionLabel('split-parcel')).toBe('Shipment changed')
    expect(actionLabel('bulk_reassign-carrier', { before: { status: 'PICKED' }, after: { status: 'PACKED' } })).toBe('Packed')
    expect(actionLabel('update', { before: { status: 'PACKED' }, after: { status: 'PACKED' } })).toBe('Shipment changed')
    expect(actionLabel('something-else', undefined, false)).toBe('Order changed')
  })
  it('tones as the old drawer coloured them', () => {
    expect(actionTone('void-label')).toBe('danger')
    expect(actionTone('void-label-failed')).toBe('danger')
    expect(actionTone('void-checked')).toBe('neutral')
    expect(actionTone('manual-cancel')).toBe('danger')
    expect(actionTone('hold')).toBe('warning')
    expect(actionTone('release')).toBe('success')
    expect(actionTone('mark-shipped')).toBe('success')
    expect(actionTone('print-label')).toBe('success')
    expect(actionTone('ship-to-edit')).toBe('neutral')
    expect(actionTone('soft-delete')).toBe('danger')
    expect(actionTone('restore')).toBe('success')
    expect(actionTone('void-label-unknown')).toBe('warning')
  })
  it('who: a name when the row has one, else "A teammate" for a person, "Nexus" for the system', () => {
    expect(whoWords({ userId: 'u1', userName: 'Sara M.' })).toBe('Sara M.')
    expect(whoWords({ userId: 'u1' })).toBe('A teammate')
    expect(whoWords({ userId: null })).toBe('Nexus')
  })
  it('when (R5, the one whenWords): today, yesterday, older with the weekday and no comma, unknown "—"', () => {
    const when = (createdAt: string) => noteRows([{ id: 'n', createdAt, body: 'x', authorUserId: null, authorName: 'Sara' }], NOW)[0].when
    expect(when(at(10, 10, 12))).toBe('Today 10:12')
    expect(when(at(9, 18, 40))).toBe('Yesterday 18:40')
    expect(when(at(7, 21, 2))).toBe('Mon 7 Dec 21:02')
    expect(when('nope')).toBe('—')
  })
  it('status words from the Parcels tab, others in plain words', () => {
    expect(statusWord('LABEL_PRINTED')).toBe('Label printed')
    expect(statusWord('CANCELLED')).toBe('Cancelled')
  })
})

describe('activityFeed', () => {
  const ship = (id: string, status: string, activity: AuditRow[] = []) => ({ id, status, activity })
  it('merges parcels and the order rows, newest first; the parcel in the title as the Parcels tab numbers it; before → after', () => {
    const f = activityFeed({
      shipments: [
        ship('s0', 'CANCELLED', [row({ id: 'a0', entityId: 's0', action: 'manual-cancel', createdAt: at(8, 9), before: { status: 'PACKED' }, after: { status: 'CANCELLED' } })]),
        ship('s1', 'LABEL_PRINTED', [row({ id: 'a1', action: 'print-label', userId: 'u1', createdAt: at(10, 10, 12), before: { status: 'PACKED' }, after: { status: 'LABEL_PRINTED' } })]),
        ship('s2', 'ON_HOLD', [row({ id: 'a2', entityId: 's2', action: 'hold', createdAt: at(9, 8), before: { status: 'PACKED' }, after: { status: 'ON_HOLD', heldReason: 'x' } })]),
      ],
      orderActivity: [row({ id: 'o1', entityId: 'ord', action: 'ship-to-edit', userId: 'u2', createdAt: at(10, 11) })],
    }, NOW)
    expect(f.rows.map((r) => r.key)).toEqual(['o1', 'a1', 'a2', 'a0'])
    expect(f.rows[0]).toMatchObject({ key: 'o1', label: 'Ship-to address edited', tone: 'neutral', byline: 'Today 11:00 · A teammate', detail: null })
    expect(f.rows[1]).toMatchObject({ label: 'Label bought · parcel 1', tone: 'success', byline: 'Today 10:12 · A teammate', detail: 'Packed → Label printed' })
    expect(f.rows[2]).toMatchObject({ label: 'Put on hold · parcel 2', tone: 'warning', byline: 'Yesterday 08:00 · Nexus', detail: 'Packed → On hold' })
    expect(f.rows[3]).toMatchObject({ label: 'Cancelled · a cancelled parcel', detail: 'Packed → Cancelled' })
    expect(f.empty).toBeNull()
    expect(f.capped).toBeNull()
  })
  it('a row without a status change: the parcel in the title, no detail line', () => {
    const f = activityFeed({ shipments: [ship('s1', 'PACKED', [row({ id: 'a', action: 'void-label-failed', before: { status: 'LABEL_PRINTED' }, after: { status: 'LABEL_PRINTED' } })])] }, NOW)
    expect(f.rows[0]).toMatchObject({ label: 'Void failed · parcel 1', tone: 'danger', detail: null })
  })
  it('the audit names of the old screen never reach the title (board O09Activity: "Shipment deleted", "Packed · parcel 1")', () => {
    const f = activityFeed({ shipments: [ship('s1', 'PACKED', [
      row({ id: 'd', action: 'soft-delete', createdAt: at(10, 12) }),
      row({ id: 'r', action: 'restore', createdAt: at(10, 11) }),
      row({ id: 'h', action: 'hard-delete', createdAt: at(10, 10) }),
      row({ id: 'p', action: 'update', userName: 'Sara M.', createdAt: at(10, 9, 51), before: { status: 'PICKED' }, after: { status: 'PACKED' } }),
      row({ id: 't', action: 'tracking-upload-send-missing', createdAt: at(10, 9), after: { status: 'PENDING' } }),
    ])] }, NOW)
    expect(f.rows.map((r) => r.label)).toEqual(['Shipment deleted · parcel 1', 'Shipment restored · parcel 1', 'Shipment deleted for good · parcel 1',
      'Packed · parcel 1', 'Tracking upload queued · parcel 1'])
    expect(f.rows.map((r) => r.label).join(' ')).not.toMatch(/Hard delete|Soft delete|Restore\b/)
    expect(f.rows[3]).toMatchObject({ detail: 'Picked → Packed', byline: 'Today 09:51 · Sara M.' })
    expect(f.rows[4].detail).toBeNull()
  })
  it('empty words: no parcel vs nothing happened', () => {
    expect(activityFeed({ shipments: [] }, NOW).empty).toBe('No parcel yet, so nothing has happened here.')
    expect(activityFeed({ shipments: [ship('s1', 'PACKED')] }, NOW).empty).toBe('Nothing has happened to the parcels yet.')
  })
  it('the read keeps 50 rows: say so when 50 came', () => {
    const many = Array.from({ length: AUDIT_CAP - 1 }, (_, i) => row({ id: `r${i}`, createdAt: at(10, 9, i) }))
    expect(activityFeed({ shipments: [ship('s1', 'PACKED', many)], orderActivity: [] }, NOW).capped).toBeNull()
    const f = activityFeed({ shipments: [ship('s1', 'PACKED', many)], orderActivity: [row({ id: 'o', entityId: 'ord', action: 'ship-to-revert' })] }, NOW)
    expect(f.capped).toBe('Newest 50 shown')
  })
})

describe('notes', () => {
  it('newest first; "You" for the signed-in user\'s own note, else "A teammate" — never the e-mail', () => {
    const n = noteRows([
      { id: 'n1', body: 'Old', authorEmail: 'sara@example.test', authorUserId: 'u-sara', createdAt: at(9, 10), pinned: true },
      { id: 'n2', body: 'New', authorEmail: 'me@example.test', authorUserId: 'u-me', createdAt: at(10, 14, 30) },
    ], NOW, 'u-me')
    expect(n).toEqual([
      { key: 'n2', who: 'You', when: 'Today 14:30', body: 'New' },
      { key: 'n1', who: 'A teammate', when: 'Yesterday 10:00', body: 'Old' },
    ])
    expect(JSON.stringify(n)).not.toContain('@')
  })
  it('noteAuthor: nobody signed in, or no author id, is never "You"', () => {
    expect(noteAuthor({ authorUserId: 'u1' }, 'u1')).toBe('You')
    expect(noteAuthor({ authorUserId: 'u1' }, 'u2')).toBe('A teammate')
    expect(noteAuthor({ authorUserId: null }, null)).toBe('Nexus')
    expect(noteAuthor({ authorUserId: undefined }, undefined)).toBe('Nexus')
  })

  it('noteAuthor: the API display name, else "A teammate"; empty author → "Nexus"; never an e-mail', () => {
    expect(noteAuthor({ authorUserId: 'u1', authorName: 'Sara Conti' }, 'u2')).toBe('Sara Conti')
    expect(noteAuthor({ authorUserId: 'u1', authorName: 'Sara Conti' }, 'u1')).toBe('You')
    expect(noteAuthor({ authorUserId: 'u1', authorName: '  ' }, null)).toBe('A teammate')
    expect(noteAuthor({ authorUserId: null, authorName: null }, null)).toBe('Nexus')
    const row = { id: 'n1', body: 'x', createdAt: '2026-12-10T10:00:00Z', authorUserId: 'u1', authorEmail: 'sara@example.com', authorName: null }
    expect(noteRows([row], Date.parse('2026-12-10T11:00:00Z'), 'u9')[0].who).toBe('A teammate')
  })
  it('Add note waits: saving, another write, then an unknown outcome, then an empty box', () => {
    expect(addNoteHeld({ text: '', saving: false, unsure: false })).toBe(NOTE_EMPTY)
    expect(addNoteHeld({ text: '   ', saving: false, unsure: false })).toBe(NOTE_EMPTY)
    expect(addNoteHeld({ text: 'x', saving: true, busy: true, unsure: true })).toBe(NOTE_SAVING)
    expect(NOTE_SAVING).toBe('Saving…')
    expect(addNoteHeld({ text: 'x', saving: false, busy: true, unsure: true })).toBe(NOTE_WORKING)
    expect(addNoteHeld({ text: 'x', saving: false, unsure: true })).toBe(NOTE_RELOAD)
    expect(addNoteHeld({ text: 'x', saving: false, unsure: false })).toBeNull()
  })
  it('the note box is read-only while its save runs, and only then', () => {
    expect(noteBoxLocked({ saving: true })).toBe(true)
    expect(noteBoxLocked({ saving: false })).toBe(false)
  })
  it('noteIntent: the same text after an unknown answer → the same slot; other text, order or a cleared last → a new one', () => {
    let n = 0
    const mint = () => `k${++n}`
    const first = noteIntent('o1', '  Called the buyer ', null, mint)
    expect(first).toEqual({ orderId: 'o1', body: 'Called the buyer', name: 'order-note-add:o1:k1' })
    expect(noteIntent('o1', 'Called the buyer', first, mint)).toBe(first)
    expect(noteIntent('o1', 'Called the buyer twice', first, mint).name).toBe('order-note-add:o1:k2')
    expect(noteIntent('o2', 'Called the buyer', first, mint).name).toBe('order-note-add:o2:k3')
    // A known answer (or the read showing the note) clears `last`: the same text is then a new note with a new key.
    expect(noteIntent('o1', 'Called the buyer', null, mint).name).toBe('order-note-add:o1:k4')
  })
  it('savedSince: the same body made at or after the press (a minute of clock slack), not an older one', () => {
    const press = new Date(at(10, 14)).getTime()
    const notes = [{ id: 'a', body: 'Called the buyer', createdAt: new Date(press + 500).toISOString() }]
    expect(savedSince(notes, '  Called the buyer ', press)).toBe(true)
    expect(savedSince(notes, 'Other', press)).toBe(false)
    expect(savedSince([{ id: 'b', body: 'Called the buyer', createdAt: new Date(press - CLOCK_SLACK_MS - 1).toISOString() }], 'Called the buyer', press)).toBe(false)
  })
})

describe('ActivityTab markup', () => {
  it('the board\'s cards: What happened by day, notes (reading), the field, Add note held; no "Whole-order feed" card', () => {
    const html = renderToStaticMarkup(createElement(ActivityTab, { order: { id: 'o1', shipments: [] }, channel: 'eBay', run: async () => undefined, busy: false }))
    const text = html.replace(/<[^>]*>/g, ' ')
    expect(text).toContain('What happened')
    expect(text).toContain('Newest first, by day')
    expect(text).toContain('No parcel yet, so nothing has happened here.')
    expect(text).toContain('Reading the notes…')
    expect(html).toMatch(/<label[^>]*for="ac-new"[^>]*>[^<]*Add a note/)
    expect(html).toContain('placeholder="Only your team sees notes"')
    expect(html).toMatch(/aria-description="Type a note first"[^>]*>[\s\S]*?Add note/)
    expect(text).not.toContain('Whole-order feed')
  })
})

describe('activityDays (Layout B, board O09Activity)', () => {
  const row = (key: string, at: Date, label = 'Label bought · parcel 1', who = 'You') =>
    ({ key, label, tone: 'neutral' as const, byline: '', detail: null, at: at.toISOString(), who })
  it('groups by day, newest first: Today, Yesterday, then the date; the time and who on each row', () => {
    const days = activityDays([
      row('a', new Date(2026, 11, 10, 14, 5)),
      row('b', new Date(2026, 11, 9, 9, 12), 'Packed · parcel 1'),
      row('c', new Date(2026, 11, 7, 18, 0), 'Shipment created'),
    ], NOW)
    expect(days.map((d) => d.day)).toEqual(['Today', 'Yesterday', 'Mon 7 Dec'])
    expect(days[0].rows[0].time).toBe('14:05 · You')
  })
  it('folds the same step by the same person, one after the other, into "Repeated n times"', () => {
    const days = activityDays([
      row('a', new Date(2026, 11, 10, 14, 5), 'Tracking upload failed · parcel 1', 'Nexus'),
      row('b', new Date(2026, 11, 10, 13, 5), 'Tracking upload failed · parcel 1', 'Nexus'),
      row('c', new Date(2026, 11, 10, 12, 5), 'Tracking upload failed · parcel 1', 'Nexus'),
      row('d', new Date(2026, 11, 10, 11, 5), 'Label bought · parcel 1', 'Nexus'),
    ], NOW)
    expect(days[0].rows.map((r) => [r.key, r.repeated])).toEqual([['a', 3], ['d', 1]])
  })
})
