'use client'

/**
 * Outbound v2 (U18) — the order page's Seller notes card (board O35OrderDetail): the order's notes, newest first, each
 * with its author ("You", the display name, "A teammate", never an e-mail) and when; "Note for the team" and Save note.
 * Save is keyed per press-intent (POST /api/orders/:id/notes through sendCommand, scope 'order-note-add'): an unknown
 * answer keeps the text and its key, reads the notes again, and Save holds until that read shows whether it landed.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Card, Field, useNarrow } from '@/design-system/components'
import { Pin, PinOff, Trash2 } from 'lucide-react'
import { Button, Tag, Textarea } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, forgetCommandKeys, sendCommand } from '@/lib/command-key'
import { addNoteHeld, noteBoxLocked, noteIntent, noteRows, savedSince, type NoteIntent, type OrderNoteRow } from '../../../fulfillment/outbound/_order/activityModel'
import styles from './orderDetail.module.css'

type Read = { state: 'reading' } | { state: 'read'; notes: OrderNoteRow[] } | { state: 'failed' }

/**
 * Pin / Unpin / Delete one note through sendCommand, one key slot per verb and note. `unknown` = the outcome is open (the
 * key is kept for the retry). Pin ok forgets a kept Unpin key of the note and back, so the next opposite press is a new
 * command, not a replay of an older "done" (forgetCommandKeys). Throws when no answer arrived.
 */
export async function sendNoteChange(orderId: string, noteId: string, verb: 'pin' | 'unpin' | 'delete') {
  const slot = commandKeyFor(`order-note-${verb}:${orderId}:${noteId}`)
  const url = `${getBackendUrl()}/api/orders/${encodeURIComponent(orderId)}/notes/${encodeURIComponent(noteId)}`
  const { response, body } = await sendCommand<{ error?: string }>(slot, url, verb === 'delete'
    ? { method: 'DELETE' }
    : { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pinned: verb === 'pin' }) })
  if (response.ok && verb !== 'delete') forgetCommandKeys(`order-note-${verb === 'pin' ? 'unpin' : 'pin'}:${orderId}:${noteId}`)
  return { response, body, unknown: slot.pending !== null }
}

export function NotesCard({ orderId, onAnswer }: { orderId: string; onAnswer: (flash: { tone: 'success' | 'warning' | 'danger'; title: string; desc?: string }) => void }) {
  const [read, setRead] = useState<Read>({ state: 'reading' })
  // R9: 44 px controls on a phone (DS touch).
  const touch = useNarrow()
  const [text, setText] = useState('')
  const [saving, setSaving] = useState(false)
  const [unsure, setUnsure] = useState<{ body: string; at: number } | null>(null)
  const [changing, setChanging] = useState<string | null>(null)
  const last = useRef<NoteIntent | null>(null)
  const url = `${getBackendUrl()}/api/orders/${encodeURIComponent(orderId)}/notes`

  const seq = useRef(0)
  /** Reads the notes; the latest read wins (an older answer arriving late is dropped). */
  const load = useCallback(async (): Promise<OrderNoteRow[] | null> => {
    const mine = ++seq.current
    try {
      const res = await fetch(url, { cache: 'no-store' })
      const body = await res.json().catch(() => null)
      if (mine !== seq.current) return null
      if (!res.ok || !Array.isArray(body?.notes)) { setRead({ state: 'failed' }); return null }
      setRead({ state: 'read', notes: body.notes })
      return body.notes as OrderNoteRow[]
    } catch {
      if (mine === seq.current) setRead({ state: 'failed' })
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

  /** Pin / Unpin / Delete one note (kept from the old card), keyed per press-intent. */
  const change = async (n: OrderNoteRow, verb: 'pin' | 'unpin' | 'delete') => {
    if (changing) return
    setChanging(n.id)
    try {
      const { response, body, unknown } = await sendNoteChange(orderId, n.id, verb)
      if (unknown) onAnswer({ tone: 'warning', title: 'Not sure if the note changed', desc: 'Nexus reads the notes again: check them before you press again.' })
      else if (!response.ok) onAnswer({ tone: 'danger', title: 'The note was not changed', desc: body?.error ?? `The server said ${response.status}.` })
    } catch {
      onAnswer({ tone: 'warning', title: 'Not sure if the note changed', desc: 'Nexus reads the notes again: check them before you press again.' })
    } finally {
      setChanging(null)
      void load()
    }
  }

  const byId = new Map(read.state === 'read' ? read.notes.map((n) => [n.id, n]) : [])
  const rows = read.state === 'read'
    ? noteRows(read.notes, Date.now()).sort((a, b) => Number(!!byId.get(b.key)?.pinned) - Number(!!byId.get(a.key)?.pinned))
    : []
  const held = addNoteHeld({ text, saving, unsure: !!unsure })
  return (
    <Card header="Seller notes" headingLevel={3}>
      {read.state === 'failed' && <p className={`${styles.note} ${styles.notes}`}>The notes could not be read. Reload the page to try again.</p>}
      {rows.length > 0 && (
        <div className={styles.notes}>
          {rows.map((n) => (
            <div key={n.key}>
              <div className={styles.row}>
                <span className={`${styles.muted} ${styles.grow}`}>{byId.get(n.key)?.pinned && <Tag tone="warning">Pinned</Tag>} {n.who} · {n.when}</span>
                <Button size="xs" variant="ghost" touch={touch} heldReason={changing ? 'Working…' : null} onClick={() => void change(byId.get(n.key)!, byId.get(n.key)?.pinned ? 'unpin' : 'pin')}>
                  {byId.get(n.key)?.pinned ? <PinOff size={12} aria-hidden /> : <Pin size={12} aria-hidden />} {byId.get(n.key)?.pinned ? 'Unpin' : 'Pin'}
                </Button>
                <Button size="xs" variant="ghost" tone="danger" touch={touch} heldReason={changing ? 'Working…' : null} onClick={() => void change(byId.get(n.key)!, 'delete')}>
                  <Trash2 size={12} aria-hidden /> Delete
                </Button>
              </div>
              <p className={styles.noteBody}>{n.body}</p>
            </div>
          ))}
        </div>
      )}
      <Field label="Note for the team" hint={read.state === 'read' && rows.length === 0 ? 'No notes yet. Notes stay in Nexus; the buyer never sees them.' : 'Notes stay in Nexus; the buyer never sees them.'}>
        <Textarea rows={3} honourRows value={text} readOnly={noteBoxLocked({ saving })} onChange={(e) => setText(e.target.value)} />
      </Field>
      {/* Always rendered (held while empty), so focus stays on it after a save clears the box. */}
      <div className={`${styles.row} ${styles.end}`}>
        <Button variant="primary" size="sm" touch={touch} heldReason={held} onClick={() => void save()}>Save note</Button>
      </div>
    </Card>
  )
}
