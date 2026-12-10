'use client'

/**
 * Outbound v2 (U3, ov2/order-customs-activity) — the order popup's Activity tab, board O09Activity.
 *
 *   left   Shipment activity: every parcel's audit rows and the order's ship-to edits, newest first ("Label bought",
 *          "<when> · <who>", "Parcel 2 · Packed → Label printed"); "Newest 50 shown" when the read hit its cap
 *   right  Notes (count): the order's notes, newest first; Add a note → POST /orders/:id/notes. An unknown answer keeps
 *          the text, reads the notes again and holds Add note ("Reload to check first") until that read is back; the
 *          text is cleared only when the read shows the note. One press never makes two notes.
 *          Whole-order feed: "Coming later" (needs a backend change: merged order activity)
 * Words: activityModel.ts. The note write goes through the popup's `run` (banner + read the order again).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { RotateCw } from 'lucide-react'
import { getBackendUrl } from '@/lib/backend-url'
import { Card, Field, Timeline } from '@/design-system/components'
import { Button, Tag, Textarea } from '@/design-system/primitives'
import { activityFeed, addNoteHeld, noteRows, savedSince, type ActivityOrder, type OrderNoteRow } from './activityModel'
import { refusalBanner, unknownOutcome } from './refusals'
import { send, type Flash } from './ParcelsTab'
import styles from './orderModal.module.css'

type NotesRead = { state: 'reading' } | { state: 'read'; notes: OrderNoteRow[] } | { state: 'failed' }

const api = (path: string) => `${getBackendUrl()}/api${path}`

export interface ActivityTabProps {
  order: ActivityOrder & { id: string }
  channel: string
  run: (step: () => Promise<Flash | null>) => Promise<void>
  /** Another write of the popup runs: Add note waits for it ("Working…"). */
  busy: boolean
}

export function ActivityTab({ order, channel, run, busy }: ActivityTabProps) {
  const now = Date.now()
  const feed = activityFeed(order, now)
  const [notes, setNotes] = useState<NotesRead>({ state: 'reading' })
  const [text, setText] = useState('')
  const [saving, setSaving] = useState(false)
  const [unsure, setUnsure] = useState(false)
  // A press while the last one runs is dropped before React draws the held button (one press = one note at most).
  const pressing = useRef(false)
  // The press whose answer was unknown: Add holds until a notes read comes back (a failed read keeps it held).
  const pending = useRef<{ body: string; at: number } | null>(null)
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
    void readNotes()
  }, [readNotes])

  // A notes read after an unknown answer: back → the hold ends (the note in it → the text is cleared); failed → still held.
  const settle = (list: OrderNoteRow[] | null) => {
    const p = pending.current
    if (!p || !list) return
    if (savedSince(list, p.body, p.at)) setText((t) => (t.trim() === p.body ? '' : t))
    pending.current = null
    setUnsure(false)
  }

  const held = addNoteHeld({ text, saving: saving || busy, unsure })
  const add = () => {
    if (pressing.current || held) return
    pressing.current = true
    setSaving(true)
    const body = text.trim()
    const pressedAt = Date.now()
    void run(async () => {
      try {
        const r = await send('POST', notesPath, { body })
        if (r.ok) {
          setText('')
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

  const list = notes.state === 'read' ? noteRows(notes.notes, now) : []

  return (
    <div className={styles.grid}>
      <Card header="Shipment activity" description="Every change to this order's parcels, newest first" headingLevel={3}>
        {feed.empty && <p className={styles.note}>{feed.empty}</p>}
        {feed.rows.length > 0 && (
          <Timeline label="Shipment activity" steps={feed.rows.map((row) => ({
            key: row.key,
            label: row.label,
            tone: row.tone,
            detail: <><span className={styles.block}>{row.byline}</span>{row.detail && <span className={styles.block}>{row.detail}</span>}</>,
          }))} />
        )}
        {feed.capped && <p className={`${styles.note} ${styles.noteGap}`}>{feed.capped}</p>}
      </Card>

      <div className={styles.col}>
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
                onChange={(e) => setText(e.target.value)} />
            </Field>
            <div className={styles.row}>
              <Button size="sm" heldReason={held} onClick={add}>Add note</Button>
            </div>
          </div>
        </Card>

        <Card header="Whole-order feed" headingLevel={3} headerAction={<Tag tone="neutral">Coming later</Tag>}>
          <p className={styles.note}>One feed with order changes, tracking uploads to the channel and the routing decision. Needs a backend change (merged order activity).</p>
        </Card>
      </div>
    </div>
  )
}
