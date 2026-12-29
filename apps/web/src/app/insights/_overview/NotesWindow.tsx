'use client'

/** A note on a day, for everybody of the business. The window also lists the notes of the days shown: take one away, with Undo. */
import { useEffect, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { Banner, DateField, Field, Modal } from '@/design-system/components'
import { Button, Input } from '@/design-system/primitives'
import { useCommandKey } from '@/lib/command-key'
import type { DayNote } from '../_lib/answers'
import { send, tabPath } from '../_lib/api'
import { oldNotes, forgetOldNotes, type OldNote } from '../_lib/oldBrowser'
import { dayWords, plural } from '../_lib/words'
import { SteadyWords } from '../../_shared/steady-words/SteadyWords'
import { useInsights, useOffer } from '../_shell/InsightsShell'
import f from '../_parts/insights.module.css'
import s from './overview.module.css'

const MOST = 140

export function NotesWindow({ notes, last, canWrite, onClose, onChanged }: { notes: readonly DayNote[]; last: string; canWrite: boolean; onClose: () => void; onChanged: () => void }) {
  const { narrow } = useInsights()
  const offer = useOffer()
  const key = useCommandKey()
  const [day, setDay] = useState(last)
  const [text, setText] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [old, setOld] = useState<OldNote[]>([])
  useEffect(() => setOld(oldNotes()), [])

  const hide = async (id: string) => (await send('DELETE', tabPath(`/notes/${encodeURIComponent(id)}`))).error
  const show = async (id: string) => (await send('POST', tabPath(`/notes/${encodeURIComponent(id)}/restore`))).error
  const add = async () => {
    setBusy(true)
    const answer = await send<{ note: DayNote }>('POST', tabPath('/notes'), { day, text: text.trim() }, key)
    setBusy(false)
    if (answer.error !== null) { setProblem(answer.error); return }
    const { id } = answer.data.note
    onChanged(); onClose()
    offer('Note added.', async () => { const wrong = await hide(id!); if (!wrong) onChanged(); return wrong })
  }
  const remove = async (note: DayNote) => {
    const wrong = await hide(note.id!)
    if (wrong) { setProblem(wrong); return }
    onChanged()
    offer('Note taken away.', async () => { const bad = await show(note.id!); if (!bad) onChanged(); return bad })
  }
  /** The old notebook kept its notes in this browser only. They come over one by one; what fails stays here. */
  const bring = async () => {
    setBusy(true)
    const left: OldNote[] = []
    for (const n of old) if ((await send('POST', tabPath('/notes'), { day: n.day, text: n.text.slice(0, MOST) })).error) left.push(n)
    setBusy(false)
    forgetOldNotes(left)
    setOld(left)
    onChanged()
    if (left.length) setProblem(`${plural(left.length, 'note')} did not come over. Try again.`)
    else offer('The old notes are here now.')
  }
  const own = notes.filter((n) => n.kind === 'PERSON')
  return (
    <Modal open onClose={onClose} title={canWrite ? 'Add a note to a day' : 'Notes on days'} subtitle="Everybody in this business sees it on the chart." size="sm" sheet
      footer={<><Button onClick={onClose}>{canWrite ? 'Cancel' : 'Close'}</Button>{canWrite && <Button variant="primary" heldReason={busy ? 'Saving…' : !text.trim() ? 'Write some words first' : null} onClick={() => void add()}><SteadyWords now={busy ? 'Saving…' : 'Add note'} all={['Add note', 'Saving…']} /></Button>}</>}>
      <div className={s.form}>
        {problem && <Banner tone="danger" title={problem} />}
        {canWrite && old.length > 0 && <Banner tone="info" title={`${plural(old.length, 'note')} of the old notebook ${old.length === 1 ? 'is' : 'are'} only in this browser`} action={<Button size="sm" heldReason={busy ? 'Saving…' : null} onClick={() => void bring()}>Bring them here</Button>}>Then everybody sees them on the chart.</Banner>}
        {canWrite && <>
          <Field label="Day"><DateField value={day} onChange={setDay} /></Field>
          <Field label="What happened?"><Input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && text.trim() && !busy) void add() }} placeholder="Price of the boots changed" maxLength={MOST} data-autofocus /></Field>
        </>}
        {own.length > 0 ? (
          <ul className={s.noteList} aria-label="Notes in these days">
            {own.map((n) => (
              <li key={n.id}><b className={f.num}>{dayWords(n.day)}</b><span>{n.text}{n.by && <span className={f.small}> · {n.by}</span>}</span>
                {canWrite && <Button size="sm" touch={narrow} variant="quiet" aria-label={`Take away the note of ${dayWords(n.day)}: ${n.text}`} title="Take away" onClick={() => void remove(n)}><Trash2 size={14} aria-hidden /></Button>}</li>
            ))}
          </ul>
        ) : !canWrite && <p className={f.quiet}>No note in these days.</p>}
      </div>
    </Modal>
  )
}
