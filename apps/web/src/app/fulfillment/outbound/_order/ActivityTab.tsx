'use client'

/**
 * Outbound v2 (U3, ov2/order-customs-activity) — the order popup's Activity tab, board O09Activity.
 *
 *   left   What happened: every parcel's audit rows and the order's ship-to edits, newest first, grouped by day (Today,
 *          Yesterday, "Thu 10 Dec"); the same step by the same person one after the other folds into "Repeated n times"
 *   right  Tracking to <channel>: per parcel Never sent · Queued · Sent · Failed · Not sent yet (windowModel uploadRows)
 *          Notes (count): the order's notes, newest first, each with its author ("You" · "A teammate", never an e-mail);
 *          Add a note → POST /orders/:id/notes, keyed (sendKeyed, scope 'order-note-add'): while it runs the box is
 *          read-only and Add holds "Saving…". An unknown answer keeps the text and its key, reads the notes again and holds
 *          Add note ("Reload to check first") until that read is back; the text is cleared only when the read shows the
 *          note. A press of the same text after that reuses the key, so the server replays instead of adding a second.
 * Words: activityModel.ts. The note write goes through the popup's `run` (banner + read the order again).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { RotateCw } from 'lucide-react'
import { getBackendUrl } from '@/lib/backend-url'
import { Card, Field, KeyValue, Timeline } from '@/design-system/components'
import { Button, Tag, Textarea } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { commandKeyFor } from '@/lib/command-key'
import { activityDays, activityFeed, addNoteHeld, noteBoxLocked, noteIntent, noteRows, savedSince, type ActivityOrder, type NoteIntent, type OrderNoteRow } from './activityModel'
import { refusalBanner, unknownOutcome } from './refusals'
import { sendKeyed, type Flash } from './ParcelsTab'
import { uploadRows, type WindowOrder } from './windowModel'
import styles from './orderModal.module.css'
import { TIMELINE_NOT_YET } from '../../_lib/whenWords'

type NotesRead = { state: 'reading' } | { state: 'read'; notes: OrderNoteRow[] } | { state: 'failed' }

const api = (path: string) => `${getBackendUrl()}/api${path}`

export interface ActivityTabProps {
  order: ActivityOrder & { id: string }
  /** The same read with the window's facts: the "Tracking to <channel>" card. */
  window?: WindowOrder
  channel: string
  run: (step: () => Promise<Flash | null>) => Promise<void>
  /** Another write of the popup runs: Add note waits for it ("Working…"). */
  busy: boolean
}

export function ActivityTab({ order, window: w, channel, run, busy }: ActivityTabProps) {
  const now = Date.now()
  const feed = activityFeed(order, now)
  const days = activityDays(feed.rows, now)
  const uploads = w ? uploadRows(w, now, channel) : []
  const [notes, setNotes] = useState<NotesRead>({ state: 'reading' })
  const [text, setText] = useState('')
  const [saving, setSaving] = useState(false)
  const [unsure, setUnsure] = useState(false)
  // A press while the last one runs is dropped before React draws the held button (one press = one note at most).
  const pressing = useRef(false)
  // The press whose answer was unknown: Add holds until a notes read comes back (a failed read keeps it held).
  const pending = useRef<{ body: string; at: number } | null>(null)
  // The key slot of the last press whose answer was unknown: the same text pressed again reuses its key (noteIntent).
  const intent = useRef<NoteIntent | null>(null)
  const { user } = useAuth()
  const notesPath = `/orders/${encodeURIComponent(order.id)}/notes`

  const readNotes = useCallback(async (): Promise<OrderNoteRow[] | null> => {
    try {
      const res = await fetch(api(notesPath), { cache: 'no-store' })
      const body = await res.json().catch(() => null)
      if (!res.ok || !Array.isArray(body?.notes)) { setNotes({ state: 'failed' }); return null }
      setNotes({ state: 'read', notes: body.notes as OrderNoteRow[] })
      return body.notes as OrderNoteRow[]
    } catch {
      setNotes({ state: 'failed' })
      return null
    }
  }, [notesPath])

  useEffect(() => {
    setNotes({ state: 'reading' })
    setText('')
    setUnsure(false)
    pending.current = null
    intent.current = null
    void readNotes()
  }, [readNotes])

  // A notes read after an unknown answer: back → the hold ends (the note in it → the text is cleared); failed → still held.
  const settle = (list: OrderNoteRow[] | null) => {
    const p = pending.current
    if (!p || !list) return
    if (savedSince(list, p.body, p.at)) {
      setText((t) => (t.trim() === p.body ? '' : t))
      // Saved: the same text typed again later is a new note, with a new key.
      if (intent.current?.body === p.body) intent.current = null
    }
    pending.current = null
    setUnsure(false)
  }

  const held = addNoteHeld({ text, saving, busy, unsure })
  const locked = noteBoxLocked({ saving })
  const add = () => {
    if (pressing.current || held) return
    pressing.current = true
    setSaving(true)
    const body = text.trim()
    const pressedAt = Date.now()
    const press = noteIntent(order.id, body, intent.current)
    intent.current = press
    void run(async () => {
      try {
        const r = await sendKeyed(press.name, 'POST', notesPath, { body })
        // A known answer drops the slot's key: the next press is a new note. An unknown one keeps it for the retry.
        if (commandKeyFor(press.name).pending === null && intent.current === press) intent.current = null
        if (r.ok) {
          // The box was read-only during the save, so it still holds this note: clear only that.
          setText((t) => (t.trim() === body ? '' : t))
          await readNotes()
          return { tone: 'success', title: 'Note added', desc: 'Only your team sees it.' }
        }
        if (unknownOutcome(r.status, r.body)) {
          // Keep the text; Add note holds until the fresh read is back. If it shows the note, it was saved: clear the text.
          setUnsure(true)
          pending.current = { body, at: pressedAt }
          void readNotes().then(settle)
          return { tone: 'warning', title: 'Not sure if the note was saved', desc: 'The server did not say. Nexus reads the notes again: if it shows in Notes, it was saved.' }
        }
        return refusalBanner(r.status ?? 0, r.body, { channel })
      } finally {
        pressing.current = false
        setSaving(false)
      }
    })
  }

  const list = notes.state === 'read' ? noteRows(notes.notes, now, user?.id) : []

  return (
    <div className={styles.grid}>
      <Card header="What happened" description="Newest first, by day" headingLevel={3}>
        {feed.empty && <p className={styles.note}>{feed.empty}</p>}
        {days.map((d) => (
          <section key={d.day} aria-label={d.day}>
            <h4 className={styles.day}>{d.day}</h4>
            <Timeline labels={TIMELINE_NOT_YET} label={`What happened, ${d.day}`} steps={d.rows.map((row) => ({
              key: row.key,
              label: row.label,
              tone: row.tone,
              detail: <><span className={styles.block}>{row.time}</span>{row.detail && <span className={styles.block}>{row.detail}</span>}{row.repeated > 1 && <span className={styles.block}>Repeated {row.repeated} times</span>}</>,
            }))} />
          </section>
        ))}
        {feed.capped && <p className={`${styles.note} ${styles.noteGap}`}>{feed.capped}</p>}
      </Card>

      <div className={styles.col}>
        {uploads.length > 0 && (
          <Card header={`Tracking to ${channel}`} headingLevel={3}>
            <KeyValue labelCase="sentence" items={uploads.map((u) => ({ label: u.parcel, value: <Tag tone={u.tone}>{u.word}</Tag>, hint: u.hint }))} />
          </Card>
        )}
        <Card header="Notes" headingLevel={3} headerAction={notes.state === 'read' ? <Tag tone="neutral">{String(list.length)}</Tag> : undefined}>
          <div className={styles.notes}>
            {notes.state === 'reading' && <p className={styles.note} role="status">Reading the notes…</p>}
            {notes.state === 'failed' && (
              <div className={styles.row}>
                <span className={styles.note}>Could not read the notes.</span>
                <Button size="xs" onClick={() => { setNotes({ state: 'reading' }); void readNotes().then(settle) }}><RotateCw size={12} aria-hidden /> Try again</Button>
              </div>
            )}
            {list.map((n) => (
              <div key={n.key}>
                <div className={styles.row}><span className="nds-cell-strong">{n.who}</span><span className={styles.note}>{n.when}</span></div>
                <p className={styles.noteBody}>{n.body}</p>
              </div>
            ))}
            <Field label="Add a note" htmlFor="ac-new">
              <Textarea id="ac-new" rows={2} honourRows style={{ minHeight: 72 }} placeholder="Only your team sees notes" value={text}
                readOnly={locked} aria-busy={locked || undefined} onChange={(e) => { if (!locked) setText(e.target.value) }} />
            </Field>
            <div className={styles.row}>
              <Button size="sm" heldReason={held} onClick={add}>Add note</Button>
            </div>
          </div>
        </Card>

      </div>
    </div>
  )
}
