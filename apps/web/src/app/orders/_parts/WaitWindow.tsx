'use client'

/**
 * Before a button for many: the orders, or the chats, that wait for a person, each with its reason. "Leave them out" is the main button
 * when others are left to work on; nothing is refused for good. Orders and Messages ask with the same window; the questions of Outbound
 * (`CountConfirm`) name the orders with the same list.
 */
import type { ReactNode } from 'react'
import { Modal } from '@/design-system/components'
import { Button, Checkbox } from '@/design-system/primitives'
import { SteadyWords } from '../../_shared/steady-words/SteadyWords'
import { Foot } from '../_window/Foot'
import type { WaitLine } from './waits'
import s from './waits.module.css'

export const WAIT = 'One moment…'

/** `along`: every line has a tick, and starts without it. A line that the press cannot do keeps its reason and a grey tick. */
export function WaitList({ lines, along, onAlong, busy }: { lines: readonly WaitLine[]; along?: ReadonlySet<string>; onAlong?: (id: string) => void; busy?: boolean }) {
  return (
    <ul className={s.list}>
      {lines.map((line) => (
        <li key={`${line.id} ${line.why}`} data-tick={along ? '' : undefined}>
          <span className={s.who}>{along ? <Checkbox label={line.number ?? line.name} checked={along.has(line.id)} disabled={busy || line.can === false} onChange={() => onAlong?.(line.id)} /> : line.number ?? line.name}</span>
          <span className={s.why}>{[line.buyer, line.why].filter(Boolean).join(' · ')}</span>
        </li>
      ))}
    </ul>
  )
}
export const WaitBody = ({ notes, children }: { notes: readonly string[]; children?: ReactNode }) => <div className={s.body}>{notes.map((words) => <p key={words} className={s.note}>{words}</p>)}{children}</div>

export function WaitWindow({ title, note, lines, yes, no = 'Not now', busy = false, problem, returnFocusTo, onYes, onLeave, onClose }: {
  title: string; note: string; lines: readonly WaitLine[]
  /** The button that takes them along. */
  yes: string
  no?: string; busy?: boolean; problem?: string | null
  /** Where the focus goes at the end, when the button that asked was drawn new meanwhile. */
  returnFocusTo?: () => HTMLElement | null
  onYes: () => void
  /** The others without these; null = there is no other one. */
  onLeave: (() => void) | null
  onClose: () => void
}) {
  const held = busy ? WAIT : null
  return (
    <Modal
      open onClose={() => { if (!busy) onClose() }} returnFocusTo={returnFocusTo} size="md" sheet title={title}
      footer={<Foot problem={problem}>{onLeave
        ? <><Button heldReason={held} onClick={onYes}>{yes}</Button><Button variant="primary" data-autofocus heldReason={held} onClick={onLeave}>{lines.length === 1 ? 'Leave it out' : 'Leave them out'}</Button></>
        : <><Button data-autofocus heldReason={held} onClick={onClose}>{no}</Button><Button variant="primary" heldReason={held} onClick={onYes}><SteadyWords now={busy ? WAIT : yes} all={[yes, WAIT]} /></Button></>}</Foot>}
    >
      <WaitBody notes={[note]}><WaitList lines={lines} /></WaitBody>
    </Modal>
  )
}
