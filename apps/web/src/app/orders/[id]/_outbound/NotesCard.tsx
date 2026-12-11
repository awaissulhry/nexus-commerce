'use client'

/**
 * Outbound v2 (U18) — the order page's Seller notes card (board O35OrderDetail): the order's notes, newest first, each
 * with its author ("You", the display name, "A teammate", never an e-mail) and when; "Note for the team" and Save note.
 * Save is keyed per press-intent (POST /api/orders/:id/notes through sendCommand, scope 'order-note-add'): an unknown
 * answer keeps the text and its key, reads the notes again, and Save holds until that read shows whether it landed.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Card, Field } from '@/design-system/components'
import { Button, Textarea } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, sendCommand } from '@/lib/command-key'
import { addNoteHeld, noteBoxLocked, noteIntent, noteRows, savedSince, type NoteIntent, type OrderNoteRow } from '../../../fulfillment/outbound/_order/activityModel'
import styles from './orderDetail.module.css'

type Read = { state: 'reading' } | { state: 'read'; notes: OrderNoteRow[] } | { state: 'failed' }

export function NotesCard({ orderId, onAnswer }: { orderId: string; onAnswer: (flash: { tone: 'success' | 'warning' | 'danger'; title: string; desc?: string }) => void }) {
  const [read, setRead] = useState<Read>({ state: 'reading' })
  const [text, setText] = useState('')
  const [saving, setSaving] = useState(false)
  const [unsure, setUnsure] = useState<{ body: string; at: number } | null>(null)
  const last = useRef<NoteIntent | null>(null)
  const url = `${getBackendUrl()}/api/orders/${encodeURIComponent(orderId)}/notes`

  const load = useCallback(async (): Promise<OrderNoteRow[] | null> => {
    try {
      const res = await fetch(url, { cache: 'no-store' })
      const body = await res.json().catch(() => null)
      if (!res.ok || !Array.isArray(body?.notes)) { setRead({ state: 'failed' }); return null }
      setRead({ state: 'read', notes: body.notes })
      return body.notes as OrderNoteRow[]
    } catch {
      setRead({ state: 'failed' })
      return null
    }
  }, [url])
  useEffect(() => { void load() }, [load])

  const save = async () => {
    if (addNoteHeld({ text, saving, unsure: !!unsure })) return
    const intent = noteIntent(orderId, text, last.current)
    last.current = intent
    const slot = commandKeyFor(intent.name)
    const pressedAt = Date.now()
    setSaving(true)
    try {
      const { response, body } = await sendCommand<{ error?: string }>(slot, url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ body: intent.body }),
      })
      if (slot.pending !== null) throw new Error('unknown')
      last.current = null
      if (!response.ok) { onAnswer({ tone: 'danger', title: 'The note was not saved', desc: body?.error ?? `The server said ${response.status}. Nothing was saved.` }); return }
      setText('')
      onAnswer({ tone: 'success', title: 'Note saved', desc: 'Shown on the order in Outbound too.' })
      void load()
    } catch {
      setUnsure({ body: intent.body, at: pressedAt })
      onAnswer({ tone: 'warning', title: 'Not sure if the note was saved', desc: 'Nexus reads the notes again; Save waits until that read says.' })
      const notes = await load()
      if (notes) {
        setUnsure(null)
        if (savedSince(notes, intent.body, pressedAt)) { last.current = null; setText('') }
      }
    } finally {
      setSaving(false)
    }
  }

  const rows = read.state === 'read' ? noteRows(read.notes, Date.now()) : []
  const held = addNoteHeld({ text, saving, unsure: !!unsure })
  return (
    <Card header="Seller notes" headingLevel={3}>
      {read.state === 'failed' && <p className={`${styles.note} ${styles.notes}`}>The notes could not be read. Reload the page to try again.</p>}
      {rows.length > 0 && (
        <div className={styles.notes}>
          {rows.map((n) => (
            <div key={n.key}>
              <span className={styles.muted}>{n.who} · {n.when}</span>
              <p className={styles.noteBody}>{n.body}</p>
            </div>
          ))}
        </div>
      )}
      <Field label="Note for the team" hint={read.state === 'read' && rows.length === 0 ? 'No notes yet. Notes stay in Nexus; the buyer never sees them.' : 'Notes stay in Nexus; the buyer never sees them.'}>
        <Textarea rows={3} honourRows value={text} readOnly={noteBoxLocked({ saving })} onChange={(e) => setText(e.target.value)} />
      </Field>
      {(text.trim() || saving || unsure) && (
        <div className={`${styles.row} ${styles.end}`}>
          <Button variant="primary" size="sm" heldReason={held} onClick={() => void save()}>Save note</Button>
        </div>
      )}
    </Card>
  )
}
