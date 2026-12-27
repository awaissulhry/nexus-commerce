'use client'

/**
 * "Mark shipped" for ticked orders. An order that waits for a person, or whose goods are not here, stands in the window with its reason and
 * without its tick: a person can take it along. After the press the window stays while something is left to know: which orders were not
 * marked and why, and which left without their pieces going out of the stock.
 */
import { useState } from 'react'
import { Modal } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { SteadyWords } from '../../_shared/steady-words/SteadyWords'
import { plural } from '../_lib/words'
import { useTold } from '../_parts/useTold'
import { afterShipped, shippedNotes, shippedTitle, tickableFirst, type WaitLine } from '../_parts/waits'
import { WAIT, WaitBody, WaitList } from '../_parts/WaitWindow'
import * as act from './acts'
import { Foot } from './Foot'
import { changedOrder } from './useOrder'

const REALLY = 'Only for parcels that have really left. The channel hears it when the parcel has a tracking number. Without one it hears nothing: type the number in the order, now or later.'
const YES = 'They have left'

export function ShippedWindow({ asks, rows, returnFocusTo, onClose, onDone }: { asks: act.AskAnswer; /** The ticked rows, for the names. */ rows: ReadonlyArray<{ id: string; number: string; buyer: string | null }>; returnFocusTo?: () => HTMLElement | null; onClose: () => void; onDone: () => void }) {
  const { done } = useTold()
  const [along, setAlong] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [wrong, setWrong] = useState<string | null>(null)
  const [after, setAfter] = useState<{ updated: number; lines: WaitLine[] } | null>(null)
  const list = [...asks.go, ...along]
  const nameOf = (id: string) => { const row = rows.find((one) => one.id === id) ?? asks.lines.find((one) => one.id === id); return { number: row?.number ?? id, buyer: row?.buyer ?? null } }
  const toggle = (id: string) => setAlong((old) => { const next = new Set(old); if (next.has(id)) next.delete(id); else next.add(id); return next })
  const press = async () => {
    if (busy) return
    setBusy(true); setWrong(null)
    const answer = await act.markShipped(list)
    setBusy(false)
    changedOrder(null)
    if (answer.error !== null) { setWrong(answer.status === 0 ? `${answer.error} Some may be marked: look at the list before you press again.` : answer.error); return }
    const lines = afterShipped(answer.data, nameOf)
    if (lines.length) { setAfter({ updated: answer.data.updated, lines }); return }
    done(`${plural(answer.data.updated, 'order')} marked shipped.`)
    onDone()
  }
  const size = asks.lines.length ? 'md' as const : 'sm' as const
  if (after) {
    return (
      <Modal open onClose={onDone} size={size} sheet title={`${after.updated ? plural(after.updated, 'order') : 'No order'} marked shipped`} footer={<Button key="close" variant="primary" autoFocus onClick={onDone}>Close</Button>}>
        <WaitBody notes={['Look at these.']}><WaitList lines={after.lines} /></WaitBody>
      </Modal>
    )
  }
  const held = busy ? WAIT : list.length ? null : asks.lines.some((line) => line.can) ? 'Tick an order first' : 'None of them can be marked now'
  return (
    <Modal
      open onClose={() => { if (!busy) onClose() }} returnFocusTo={returnFocusTo} size={size} sheet title={shippedTitle(list.length)}
      footer={<Foot problem={wrong}><Button data-autofocus heldReason={busy ? WAIT : null} onClick={onClose}>No</Button><Button variant="primary" heldReason={held} onClick={() => void press()}><SteadyWords now={busy ? WAIT : YES} all={[YES, WAIT]} /></Button></Foot>}
    >
      <WaitBody notes={[REALLY, ...shippedNotes(asks)]}>{asks.lines.length > 0 && <WaitList lines={tickableFirst(asks.lines)} along={along} onAlong={toggle} busy={busy} />}</WaitBody>
    </Modal>
  )
}
