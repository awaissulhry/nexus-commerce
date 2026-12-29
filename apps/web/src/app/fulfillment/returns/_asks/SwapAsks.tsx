'use client'

/** Money went back on the order of a swap, and nobody says for what. Two answers, and the new size stays here until a person gives one. */
import { useState } from 'react'
import { Repeat2 } from 'lucide-react'
import type { ReturnRow } from '@nexus/shared/returns'
import { Button } from '@/design-system/primitives'
import { deskOf, press } from '../_lib/api'
import { useTold } from '../_lib/useTold'
import { FootWords, partStyles as s, PiecesBox, Reading } from '../_parts/parts'
import { changedReturn, useReturn } from '../_window/useReturn'
import { AboutLine, AskWindow, Problem, usePress, WAIT, type AskProps } from './ask'

/** Both answers, for this window and for the card "The new size". `goOn` says yes to the sum that stands on the screen, and to no other. */
export function useSwapAnswer(row: ReturnRow, fail: (words: string | null) => void, after?: () => void) {
  const told = useTold()
  const { busy, run } = usePress()
  const say = (path: string, body?: object) => run(async () => {
    const answer = await press<{ words: string }>(deskOf(row.id, path), body)
    changedReturn(row.id, row.order?.id)
    if (!answer.data) { fail(answer.error); return }
    told.done(answer.data.words)
    after?.()
  })
  return { busy, goOn: (cents: number) => say('/swap/go-on', { cents }), stop: () => say('/swap/stop') }
}

export function SwapAsks({ row, onClose }: AskProps) {
  const [problem, setProblem] = useState<string | null>(null)
  const { data, error, refresh } = useReturn(row.id)
  const { busy, goOn, stop } = useSwapAnswer(row, setProblem, onClose)
  const title = 'Does the new size still go out?', about = <AboutLine row={row} />
  if (!data) return <AskWindow title={title} about={about} size="md" busy={false} onClose={onClose}><Reading error={error} again={() => void refresh()} /></AskWindow>
  const asks = data.swap?.asks
  if (!asks) return <AskWindow title={title} about={about} size="md" busy={false} no="Close" onClose={onClose}><p className={s.note}>Nothing waits for an answer here any more.</p></AskWindow>
  const held = busy ? WAIT : data.swap!.canStop
  return (
    <AskWindow
      title={title} about={about} size="md" busy={busy} onClose={onClose} foot={<FootWords>No money moves with either answer</FootWords>}
      main={<><Button variant="danger-outline" heldReason={held} onClick={() => { setProblem(null); void stop() }}>No, stop the swap</Button><Button variant="primary" heldReason={held} onClick={() => { setProblem(null); void goOn(asks.cents) }}><Repeat2 size={14} aria-hidden /> Yes, send it</Button></>}
    >
      <div className={s.ask}>
        {problem && <Problem title="The answer was not noted">{problem}</Problem>}
        <PiecesBox row={row} />
        <p>{asks.words}</p>
        <dl className={s.facts}>
          <dt>Yes</dt><dd>The money was for something else, for example the shipping. The swap goes on.</dd>
          <dt>No</dt><dd>The buyer got the money in place of the new size. The piece can be sold again.</dd>
        </dl>
      </div>
    </AskWindow>
  )
}
