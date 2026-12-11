/**
 * Outbound v2 ov2/order-customs-activity — the Activity tab's words (board O09Activity): labels, tones, who, the merge
 * order, the 50-row cap, the empty words, the notes and why Add note waits.
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  actionLabel, actionTone, activityFeed, addNoteHeld, AUDIT_CAP, CLOCK_SLACK_MS, NOTE_EMPTY, NOTE_RELOAD, NOTE_SAVING, NOTE_WORKING,
  noteAuthor, noteBoxLocked, noteIntent, noteRows, savedSince, statusWord, whoWords, type AuditRow,
} from './activityModel'
import { ActivityTab } from './ActivityTab'

const NOW = new Date(2026, 11, 10, 15, 0).getTime()
const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).toISOString()
const row = (over: Partial<AuditRow> & { id: string }): AuditRow => ({ entityId: 's1', action: 'hold', userId: null, createdAt: at(10, 9), ...over })

describe('labels, tones, who, when', () => {
  it('every named action and the fallback', () => {
    expect(['print-label', 'void-label', 'void-label-failed', 'mark-shipped', 'hold', 'release', 'auto-cancel-from-order', 'manual-cancel', 'ship-to-edit', 'ship-to-revert'].map(actionLabel))
      .toEqual(['Label bought', 'Label voided', 'Void failed', 'Marked shipped', 'Put on hold', 'Released', 'Cancelled with the order', 'Cancelled',
        'Ship-to address edited', 'Channel address restored'])
    expect(actionLabel('split-parcel')).toBe('Split parcel')
    expect(actionLabel('bulk_reassign-carrier')).toBe('Bulk reassign carrier')
  })
  it('tones as the old drawer coloured them', () => {
    expect(actionTone('void-label')).toBe('danger')
    expect(actionTone('void-label-failed')).toBe('danger')
    expect(actionTone('manual-cancel')).toBe('danger')
    expect(actionTone('hold')).toBe('warning')
    expect(actionTone('release')).toBe('success')
    expect(actionTone('mark-shipped')).toBe('success')
    expect(actionTone('print-label')).toBe('success')
    expect(actionTone('ship-to-edit')).toBe('neutral')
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
  it('merges parcels and the order rows, newest first; parcel numbers as the Parcels tab; before → after', () => {
    const f = activityFeed({
      shipments: [
        ship('s0', 'CANCELLED', [row({ id: 'a0', entityId: 's0', action: 'manual-cancel', createdAt: at(8, 9), before: { status: 'PACKED' }, after: { status: 'CANCELLED' } })]),
        ship('s1', 'LABEL_PRINTED', [row({ id: 'a1', action: 'print-label', userId: 'u1', createdAt: at(10, 10, 12), before: { status: 'PACKED' }, after: { status: 'LABEL_PRINTED' } })]),
        ship('s2', 'ON_HOLD', [row({ id: 'a2', entityId: 's2', action: 'hold', createdAt: at(9, 8), before: { status: 'PACKED' }, after: { status: 'ON_HOLD', heldReason: 'x' } })]),
      ],
      orderActivity: [row({ id: 'o1', entityId: 'ord', action: 'ship-to-edit', userId: 'u2', createdAt: at(10, 11) })],
    }, NOW)
    expect(f.rows.map((r) => r.key)).toEqual(['o1', 'a1', 'a2', 'a0'])
    expect(f.rows[0]).toEqual({ key: 'o1', label: 'Ship-to address edited', tone: 'neutral', byline: 'Today 11:00 · A teammate', detail: null })
    expect(f.rows[1]).toMatchObject({ label: 'Label bought', tone: 'success', byline: 'Today 10:12 · A teammate', detail: 'Parcel 1 · Packed → Label printed' })
    expect(f.rows[2]).toMatchObject({ label: 'Put on hold', tone: 'warning', byline: 'Yesterday 08:00 · Nexus', detail: 'Parcel 2 · Packed → On hold' })
    expect(f.rows[3].detail).toBe('A cancelled parcel · Packed → Cancelled')
    expect(f.empty).toBeNull()
    expect(f.capped).toBeNull()
  })
  it('a row without a status change names the parcel only', () => {
    const f = activityFeed({ shipments: [ship('s1', 'PACKED', [row({ id: 'a', action: 'void-label-failed', before: { status: 'LABEL_PRINTED' }, after: { status: 'LABEL_PRINTED' } })])] }, NOW)
    expect(f.rows[0]).toMatchObject({ label: 'Void failed', tone: 'danger', detail: 'Parcel 1' })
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
  it('the board\'s cards: activity, notes (reading), the field, Add note held, Whole-order feed coming later', () => {
    const html = renderToStaticMarkup(createElement(ActivityTab, { order: { id: 'o1', shipments: [] }, channel: 'eBay', run: async () => undefined, busy: false }))
    const text = html.replace(/<[^>]*>/g, ' ')
    expect(text).toContain('Shipment activity')
    expect(text).toContain('No parcel yet, so nothing has happened here.')
    expect(text).toContain('Reading the notes…')
    expect(html).toMatch(/<label[^>]*for="ac-new"[^>]*>[^<]*Add a note/)
    expect(html).toContain('placeholder="Only your team sees notes"')
    expect(html).toMatch(/aria-description="Type a note first"[^>]*>[\s\S]*?Add note/)
    expect(text).toContain('Whole-order feed')
    expect(text).toContain('Coming later')
  })
})
