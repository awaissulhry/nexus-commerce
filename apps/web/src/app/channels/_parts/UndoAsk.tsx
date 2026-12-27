'use client'

/**
 * Undo of a change — beside a channel ("Who changed what") and in Settings › Change history. A change that only we see goes back
 * at once; one that buyers see, or that somebody changed again since, asks first with the value that comes back and the place.
 * A no of the server stands in the question that is open: a small message is gone before a person has read why.
 * The server decides which (`GET /change-history/:id/undo`) and checks it again at the press.
 */
import { useCallback, useState } from 'react'
import { Package, Undo2 } from 'lucide-react'
import { Banner, Modal, Thumbnail } from '@/design-system/components'
import { ChangeValue, GridDensityProvider } from '@/design-system/grid'
import { Button } from '@/design-system/primitives'
import { get, seg, send } from '../_lib/api'
import type { UndoQuestion } from '../_lib/types'
import { changeLine } from '../_lib/words'
import s from './undoAsk.module.css'

export interface UndoTurn {
  /** Press on a row's Undo. */
  undo: (id: string) => Promise<void>
  /** The row that is on its way back. */
  busy: string | null
  window: React.ReactNode
}
export function useUndoChange({ onDone, onFailed }: { onDone: (id: string, words: string) => void; /** Words for the small message; null = the no stood in the question already, only read again. */ onFailed: (words: string | null) => void }): UndoTurn {
  const [busy, setBusy] = useState<string | null>(null)
  const [ask, setAsk] = useState<{ id: string; question: UndoQuestion } | null>(null)
  const [no, setNo] = useState<string | null>(null)
  const run = useCallback(async (id: string, yes: boolean) => {
    setBusy(id); setNo(null)
    const { data, error, body } = await send<{ words: string }>('POST', `/change-history/${seg(id)}/undo`, yes ? { yes: true } : {}, crypto.randomUUID())
    setBusy(null)
    if (data) { setAsk(null); onDone(id, data.words); return }
    const question = (body as { question?: UndoQuestion } | null)?.question
    if (question) setAsk({ id, question })
    else if (yes) setNo(error)
    else onFailed(error)
  }, [onDone, onFailed])
  const undo = useCallback(async (id: string) => {
    setBusy(id); setNo(null)
    const look = await get<{ asks: boolean; question?: UndoQuestion }>(`/change-history/${seg(id)}/undo`)
    setBusy(null)
    if (!look.data) { onFailed(look.error); return }
    if (look.data.question) setAsk({ id, question: look.data.question })
    else await run(id, false)
  }, [onFailed, run])

  const q = ask?.question
  // After a no the row can be another one now: the page reads it again when the question closes.
  const close = () => { setAsk(null); if (no) onFailed(null) }
  const window = (
    <Modal open={!!q} onClose={close} size="md" title={q?.title} subtitle={q?.sub} busy={!!busy}
      footer={<>
        <Button onClick={close}>{no ? 'Close' : 'Cancel'}</Button>
        <Button variant="primary" heldReason={busy ? 'Putting it back…' : null} onClick={() => void run(ask!.id, true)}><Undo2 size={14} aria-hidden /> {q?.yes}</Button>
      </>}>
      {q && (
        <GridDensityProvider value="compact">
          <div className={s.ask}>
            {no && <Banner tone="danger" title="This did not work">{no}</Banner>}
            {q.line && (
              <div className={s.item}>
                {q.line.photo ? <Thumbnail src={q.line.photo} alt="" /> : <span className={s.box}><Package size={15} aria-hidden /></span>}
                <span className={s.words}><b>{q.line.name}</b><small>{q.line.detail}</small></span>
                <ChangeValue changes={[{ ...changeLine(q.line), to: changeLine(q.line).to ?? 'empty' }]} />
              </div>
            )}
            {q.changed ? <Banner tone="warning" title="Something changed since then">{q.notes[0]}</Banner> : <p>{q.notes[0]}</p>}
            {q.notes.slice(1).map((n) => <p key={n} className={s.quiet}>{n}</p>)}
          </div>
        </GridDensityProvider>
      )}
    </Modal>
  )
  return { undo, busy, window }
}
