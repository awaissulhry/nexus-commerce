'use client'

/** The team's notes on an order or a buyer: write, pin, take away. Shown at once; the buyer never sees them. */
import { useRef, useState } from 'react'
import { Pin, PinOff, Trash2 } from 'lucide-react'
import type { WindowNote } from '@nexus/shared/orders'
import { Card, useNarrow } from '@/design-system/components'
import { Button, Input } from '@/design-system/primitives'
import { momentWords } from '../../messages/_lib/timeWords'
import { addNote, changeNote } from './acts'
import type { OrderActs } from './useOrderActs'
import { changedOrder } from './useOrder'
import s from './orderWindow.module.css'

/** Where the notes live. */
export interface NoteStore { add: (words: string) => Promise<string | null>; change: (noteId: string, what: 'pin' | 'unpin' | 'delete') => Promise<string | null>; changed: () => void }
export const orderNotes = (orderId: string): NoteStore => ({ add: (words) => addNote(orderId, words), change: (noteId, what) => changeNote(orderId, noteId, what), changed: () => changedOrder(orderId) })

export function Notes({ store, notes, acts, held = null }: { store: NoteStore; notes: readonly WindowNote[]; acts: Pick<OrderActs, 'offer' | 'fail'>; /** Why this person cannot change a note; they still read them. */ held?: string | null }) {
  const narrow = useNarrow()
  const [text, setText] = useState('')
  const [saving, setSaving] = useState<string | null>(null)
  const [away, setAway] = useState<string[]>([])
  const field = useRef<HTMLInputElement>(null)
  const now = new Date()
  const add = async (words = text.trim()) => {
    if (!words || saving || held) return
    setSaving(words); setText('')
    const problem = await store.add(words)
    if (problem) { setText(words); acts.fail(`The note was not saved. ${problem}`) }
    store.changed()
    // It stands as "You, now" until the order was read again.
    window.setTimeout(() => setSaving(null), problem ? 0 : 900)
    field.current?.focus({ preventScroll: true })
  }
  const pin = async (note: WindowNote) => { const problem = await store.change(note.id, note.pinned ? 'unpin' : 'pin'); if (problem) acts.fail(problem); store.changed() }
  const remove = async (note: WindowNote) => {
    setAway((ids) => [...ids, note.id])
    const problem = await store.change(note.id, 'delete')
    if (problem) { setAway((ids) => ids.filter((id) => id !== note.id)); acts.fail(problem) }
    else acts.offer('The note is gone.', async () => { const back = await store.add(note.text); store.changed(); return back })
    store.changed()
  }
  const shown = notes.filter((note) => !away.includes(note.id))
  return (
    <Card header="Notes for the team" headingLevel={3}>
      {shown.length === 0 && !saving && <p className={s.note}>No note yet. The buyer never sees one.</p>}
      {(shown.length > 0 || saving) && (
        <ul className={s.notes}>
          {saving && !shown.some((note) => note.text === saving) && <li data-waiting=""><span className={s.noteWords}><b>You, now</b> · {saving}</span></li>}
          {shown.map((note) => (
            <li key={note.id}>
              <span className={s.noteWords}><b>{note.by ?? 'Nexus'}, {momentWords(note.at, now)}</b>{note.pinned && ' · pinned'} · {note.text}</span>
              <Button size="sm" variant="quiet" className="icon" touch={narrow} aria-label={note.pinned ? 'Unpin the note' : 'Pin the note on top'} title={note.pinned ? 'Unpin' : 'Pin on top'} heldReason={held} onClick={() => void pin(note)}>{note.pinned ? <PinOff size={13} aria-hidden /> : <Pin size={13} aria-hidden />}</Button>
              <Button size="sm" variant="quiet" className="icon" touch={narrow} aria-label="Take the note away" title="Take it away" heldReason={held} onClick={() => void remove(note)}><Trash2 size={13} aria-hidden /></Button>
            </li>
          ))}
        </ul>
      )}
      <div className={`${s.noteRow} ${shown.length || saving ? '' : s.gap}`}>
        <Input ref={field} size={narrow ? 'md' : 'sm'} value={text} maxLength={2_000} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) void add() }} placeholder={narrow ? 'Write a note' : 'Write a note. The buyer never sees it'} aria-label="Write a note" disabled={!!held} />
        <Button size={narrow ? 'md' : 'sm'} touch={narrow} heldReason={held ?? (text.trim() ? null : 'Write the note first.')} onClick={() => void add()}>Add</Button>
      </div>
    </Card>
  )
}
