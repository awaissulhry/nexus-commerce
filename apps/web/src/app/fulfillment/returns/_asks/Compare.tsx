'use client'

/** An answer that never came: our request beside the channel's own list. "Pay again" stays grey while the channel may have paid. */
import { useState } from 'react'
import { Check, RotateCw } from 'lucide-react'
import type { CompareView } from '@nexus/shared/returns'
import { Banner } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { useCommandKey } from '@/lib/command-key'
import { clock } from '../../../channels/_lib/words'
import { deskOf, press, read } from '../_lib/api'
import { useTold } from '../_lib/useTold'
import { cash, firstName } from '../_lib/words'
import { FootWords, partStyles as s, PiecesBox, Reading } from '../_parts/parts'
import { changedReturn } from '../_window/useReturn'
import { AboutLine, AskWindow, usePress, useQuestion, WAIT, type AskProps } from './ask'

const TONE = { PAID: 'success', NOT_PAID: 'danger', TOO_SOON: 'warning', NOT_READ: 'warning' } as const
export function Compare({ row, onClose }: AskProps) {
  const told = useTold()
  const key = useCommandKey()
  const { busy, run } = usePress()
  const [problem, setProblem] = useState<string | null>(null)
  const { data, error, reading, again } = useQuestion<CompareView>(row.id, () => read<CompareView>(deskOf(row.id, '/compare')))
  if (!data) return <AskWindow title={`Did ${row.channelName} pay?`} about={<AboutLine row={row} />} busy={false} onClose={onClose}><Reading error={error} again={again} /></AskWindow>
  const act = (what: 'close' | 'again') => run(async () => {
    setProblem(null)
    const answer = await press<{ channelOutcome?: string }>(deskOf(row.id, `/compare/${what}`), {}, what === 'again' ? key : undefined)
    changedReturn(row.id, row.order?.id)
    if (answer.error) { setProblem(answer.error); again(); return }
    if (answer.data?.channelOutcome === 'DRY_RUN') told.done('Test only: no money left. Refunds are switched off here.', undefined, 'warning')
    else told.done(what === 'close' ? `Closed: ${row.channelName} paid it.` : `${row.channelName} said yes: ${cash(data.amount)} goes to ${firstName(row)}.`)
    onClose()
  })
  return (
    <AskWindow
      title={data.title} about={<AboutLine row={row} />} busy={busy} onClose={onClose} no="Later" foot={<FootWords>Read from {data.channelName} at {clock(new Date(data.readAt))}</FootWords>}
      main={<><Button heldReason={busy ? WAIT : data.again.held} onClick={() => void act('again')}>{data.again.label}</Button><Button variant="primary" heldReason={busy ? WAIT : data.close.held} onClick={() => void act('close')}><Check size={14} aria-hidden /> {data.close.label}</Button></>}
    >
      <div className={s.ask}>
        {problem && <Banner tone="danger" title="Nothing was changed">{problem}</Banner>}
        <PiecesBox row={row} />
        <div className={s.two}>
          <div className={s.side} data-tone="danger"><span className={s.name}>Nexus</span>{data.ours.map((line) => <span key={line.words} className={s.sub}>{line.words}</span>)}</div>
          <div className={s.side} data-tone={data.verdict === 'PAID' ? 'success' : undefined}><span className={s.name}>{data.channelName}</span>{data.theirs.map((line) => <span key={line.words} className={s.sub}>{line.words}</span>)}</div>
        </div>
        <Banner tone={TONE[data.verdict]} title={data.verdict === 'PAID' ? `${data.channelName} did pay` : data.verdict === 'NOT_PAID' ? `${data.channelName} did not pay` : data.verdict === 'TOO_SOON' ? 'Too early to know' : `${data.channelName} could not be read`} action={<Button size="sm" heldReason={reading ? 'Reading…' : null} onClick={again}><RotateCw size={13} aria-hidden /> Read again</Button>}>{data.words}</Banner>
      </div>
    </AskWindow>
  )
}
