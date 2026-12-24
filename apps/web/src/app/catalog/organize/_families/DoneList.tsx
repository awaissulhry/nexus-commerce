'use client'

/** Families › Last changes: what was done, by whom, and Undo for 48 hours, all together or one by one. */
import { useCallback, useEffect, useState } from 'react'
import { Undo2 } from 'lucide-react'
import { EmptyState, useNarrow } from '@/design-system/components'
import { Button, Skeleton } from '@/design-system/primitives'
import { read } from '../../../products/_tabs/api'
import { useSay } from '../../../products/_tabs/useUndoBar'
import { leftWords, whenWords, type DoneSession } from './model'
import s from './families.module.css'

export function DoneList({ tick, held, onUndo }: { tick: number; held: string | null; onUndo: (sessionId: string, changeId?: string) => Promise<string | null> }) {
  const narrow = useNarrow(), say = useSay()
  const [list, setList] = useState<DoneSession[] | null>(null), [problem, setProblem] = useState<string | null>(null), [open, setOpen] = useState<string | null>(null), [busy, setBusy] = useState<string | null>(null), [now, setNow] = useState(() => Date.now())
  const load = useCallback(async () => { const a = await read<{ sessions: DoneSession[] }>('/catalog/families/done'); if (a.data) { setList(a.data.sessions); setProblem(null); setNow(Date.now()) } else setProblem(a.error) }, [])
  useEffect(() => { void load() }, [load, tick])
  const undo = async (id: string, words: string, changeId?: string) => { setBusy(changeId ?? id); const wrong = await onUndo(id, changeId); setBusy(null); if (wrong) say.failed(wrong); else say.done(`Taken back: ${words}`); void load() }
  if (!list) return problem ? <EmptyState title="Nexus could not read the last changes" description={problem} action={<Button size="sm" onClick={() => void load()}>Try again</Button>} /> : <div className={s.wait} aria-busy="true">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} height={44} />)}</div>
  if (!list.length) return <EmptyState title="Nothing was changed yet" description="Every “Do it” stands here, with Undo for 48 hours." />
  const size = narrow ? 'md' as const : 'sm' as const
  return (
    <div className={`${s.side} ${s.scroll}`}>
      {list.map((d) => (
        <div key={d.id} className={s.doneItem} data-back={d.back || undefined}>
          <div className={s.done}>
            <span className={s.fits}>{whenWords(d.at, now)}</span><b>{d.mine ? 'You' : d.who ?? 'Not known'}</b>
            <span><button type="button" className={s.doneWords} aria-expanded={open === d.id} title={open === d.id ? 'Show less' : 'Show each product'} onClick={() => setOpen(open === d.id ? null : d.id)}>{d.back ? 'Taken back: ' : ''}{d.words}</button></span>
            <span className={s.fits}>{d.back ? '' : d.open ? leftWords(d.undoUntil, now) : 'time is over'}</span>
            <Button size={size} touch={narrow} heldReason={busy === d.id ? 'Putting it back…' : d.back ? 'It is taken back.' : !d.open ? 'The 48 hours are over. Open the family in the studio.' : held} onClick={() => void undo(d.id, d.words)}><Undo2 size={13} aria-hidden /> Undo</Button>
          </div>
          {open === d.id && (
            <ul className={s.doneList}>
              {d.changes.map((c) => (
                <li key={c.id}><span><span className={s.sku}>{c.sku}</span> {c.back ? 'is back where it was' : c.kind === 'OUT' ? `taken out of ${c.from ?? 'its family'}` : `put under ${c.to ?? 'a family'}${c.from ? `, was under ${c.from}` : ''}`}</span>
                  {d.open && !c.back && d.changes.length > 1 && <Button size={size} touch={narrow} heldReason={busy === c.id ? 'Putting it back…' : held} aria-label={`Undo only ${c.sku}`} onClick={() => void undo(d.id, c.sku, c.id)}>Undo this one</Button>}</li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </div>
  )
}
