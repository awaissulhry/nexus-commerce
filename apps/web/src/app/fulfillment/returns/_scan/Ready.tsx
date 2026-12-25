'use client'

/** Nothing on the table: what waits, what was done today, and what the last "Done" did, line by line. */
import { useState } from 'react'
import { CheckCircle2, CircleAlert, ExternalLink, Undo2 } from 'lucide-react'
import type { CheckDone, ReturnRow, StationToday } from '@nexus/shared/returns'
import { PressableRow, Thumbnail } from '@/design-system/components'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { SteadyWords } from '../../../_shared/steady-words/SteadyWords'
import { clock } from '../../../channels/_lib/words'
import { copyWords } from '../../../messages/_lib/clipboard'
import { pieceName } from '../_lib/words'
import { DueWords } from '../_parts/cells'
import s from './scan.module.css'

export interface LastDone { done: CheckDone; name: string; size: string | null; number: string }
export function LastOne({ last, touch, onUndo, onOpen }: { last: LastDone | null; touch: boolean; onUndo: (done: CheckDone) => Promise<string | null>; onOpen: (id: string) => void }) {
  const [state, setState] = useState<{ id: string; words: string | null; busy: boolean } | null>(null)
  const [copied, setCopied] = useState(false)
  if (!last) return null
  const { done } = last
  const mine = state?.id === done.checkId ? state : null
  const undo = async () => { setState({ id: done.checkId, words: null, busy: true }); const wrong = await onUndo(done); setState({ id: done.checkId, words: wrong, busy: false }) }
  return (
    <section className={s.last} aria-label="What the last Done did">
      <div className={s.lastHead}><b>{[last.name.split(',')[0], last.size].filter(Boolean).join(' ')}</b><span className={s.sub}>{last.number}</span>
        <span className={s.lastBtns}>
          {done.copy && <Button size="sm" touch={touch} onClick={() => void copyWords(done.copy!).then(setCopied)}><SteadyWords now={copied ? 'Copied' : 'Copy the facts'} all={['Copy the facts', 'Copied']} /></Button>}
          {done.there && <Button size="sm" touch={touch} variant="primary" asChild><a href={done.there.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={13} aria-hidden /> {done.there.words}</a></Button>}
          <Button size="sm" touch={touch} onClick={() => onOpen(done.returnId)}>Open the return</Button>
          <Button size="sm" touch={touch} heldReason={mine?.busy ? 'Putting it back…' : null} onClick={() => void undo()}><Undo2 size={13} aria-hidden /> Undo grade and stock</Button>
        </span>
      </div>
      {mine?.words && <p role="alert" className={s.wrong}>Could not undo: {mine.words}</p>}
      <ul className={s.doneLines}>{done.done.map((line) => <li key={line.part + line.words} data-bad={line.ok ? undefined : ''}>{line.ok ? <CheckCircle2 size={16} role="img" aria-label="Done" /> : <CircleAlert size={16} role="img" aria-label="Not done" />}<span>{line.words}</span></li>)}</ul>
    </section>
  )
}

const RowOf = ({ row, onOpen }: { row: ReturnRow; onOpen: (id: string) => void }) => {
  const piece = row.pieces[0]
  return <PressableRow className={s.nextItem} leading={<Thumbnail src={piece?.image ?? null} alt="" hoverPreview={false} />} label={<span className={s.nextWords}><span className={s.nameLine}><span className={s.cut}>{piece ? pieceName(piece) : 'Not known yet'}</span>{piece?.size && <span>· <b>{piece.size}</b></span>}</span><span className={s.sub}><DueWords row={row} /></span></span>} onClick={() => onOpen(row.id)} />
}
export function Ready({ today, touch, onOpen }: { today: StationToday | null; touch: boolean; onOpen: (id: string) => void }) {
  if (!today) return <div className={s.two}><Skeleton height={320} radius={14} /><Skeleton height={320} radius={14} /></div>
  if (!today.waiting && !today.done.length) return null
  return (
    <div className={s.two}>
      <section className={s.col} aria-label="Here, not checked"><div className={s.head}>Here, not checked<Tag tone="warning">{today.waiting}</Tag></div>
        <div className={s.body}>{today.next.length === 0 ? <span className={s.sub}>Nothing waits.</span> : today.next.map((row) => <RowOf key={row.id} row={row} onOpen={onOpen} />)}{today.waiting > today.next.length && <span className={s.sub}>and {today.waiting - today.next.length} more</span>}</div>
      </section>
      <section className={s.col} aria-label="Done today"><div className={s.head}>Done today<Tag tone="success">{today.checked}</Tag></div>
        <div className={s.body}>{today.done.length === 0 ? <span className={s.sub}>{touch ? 'Scan a parcel to start.' : 'Scan a parcel to start: then press 1 to 5 and Enter.'}</span> : today.done.map((one) => <div key={one.id} className={s.doneOne}><span><b>{[one.name.split(',')[0], one.size].filter(Boolean).join(' ')}</b><span className={s.sub}>{one.words}</span></span><span className={s.sub}>{clock(new Date(one.at))}</span></div>)}</div>
      </section>
    </div>
  )
}
export function Next({ rows, onOpen }: { rows: readonly ReturnRow[]; onOpen: (id: string) => void }) {
  return (
    <div className={s.next} aria-label="Next">
      <span className={s.sub}><b>Next</b></span>
      <div className={s.nextList}>{rows.slice(0, 5).map((row) => <RowOf key={row.id} row={row} onOpen={onOpen} />)}</div>
      <span className={s.sub}>{rows.length > 5 ? `+ ${rows.length - 5} more` : ''}</span>
    </div>
  )
}
