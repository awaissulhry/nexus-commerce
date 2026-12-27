'use client'

/**
 * "Cancel" on the order: a window that says FIRST what it costs the shop, asks why, and then cancels through Orders' own
 * route (POST /api/orders/:id/cancel). One window for Messages, the order window, Orders and Today. `buyerAsked`: the buyer
 * pressed Cancel on the channel, so the reason stands already and one press is left.
 */
import { useState } from 'react'
import { channelName, type OrderView } from '@nexus/shared/messages'
import { Banner, Modal } from '@/design-system/components'
import { Button, RadioCard } from '@/design-system/primitives'
import { SteadyWords } from '../../_shared/steady-words/SteadyWords'
import { cancelReasons } from '../../fulfillment/outbound/_order/orderModalModel'
import { useCancelInfo } from '../../fulfillment/outbound/_order/useCancelInfo'
import { Foot } from '../../orders/_window/Foot'
import { send } from '../_lib/api'
import { cancelCost, paidLabelWords, type PaidLabel } from '../_lib/orderPanelModel'
import s from './cancelWindow.module.css'

const BUYERS_OWN = { tone: 'info' as const, title: 'The buyer pressed Cancel. It does not count against the shop.', words: 'The size is free again when it is done.' }

export function CancelWindow({ order, buyerAsked, onClose, onDone }: { order: Pick<OrderView, 'id' | 'number' | 'channel'>; buyerAsked?: boolean; onClose: () => void; onDone: (asked: string | null) => void }) {
  const [why, setWhy] = useState<string | null>(buyerAsked ? 'buyer' : null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const cost = buyerAsked && why === 'buyer' ? BUYERS_OWN : cancelCost(order.channel)
  const channel = channelName(order.channel)
  const reasons = cancelReasons(order.channel)
  const told = useCancelInfo(order.id, channel)
  const cancel = async () => {
    // What went wrong stays in sight until there is a new answer: "nobody knows" must not go away with the next press.
    setBusy(true)
    const answer = await send('POST', `/orders/${encodeURIComponent(order.id)}/cancel`, { reason: reasons.find((reason) => reason.id === why)?.words })
    setBusy(false)
    if (answer.error) setProblem(answer.status === 0 ? 'Nexus did not get an answer. Close this window and look at the order before you press again.' : answer.error)
    // 202: the channel has it and answers later; its words say so.
    else onDone(answer.status === 202 ? (answer.data as { words?: string } | null)?.words ?? `${channel} has the cancel. Do not ship it.` : paidLabelWords(order.number, (answer.data as { cleanup?: { labelsPaid?: PaidLabel[] } } | null)?.cleanup?.labelsPaid))
  }
  return (
    <Modal
      open onClose={() => { if (!busy) onClose() }} size="md" sheet title={`Cancel order ${order.number}?`} subtitle="The stock goes back when the order is cancelled. This cannot be undone."
      footer={<Foot problem={problem && <><b>The order is not cancelled.</b> {problem}</>}>
        <Button data-autofocus heldReason={busy ? 'Working…' : null} onClick={onClose}>Keep the order</Button>
        <Button variant="danger" heldReason={busy ? 'Working…' : why ? null : 'Pick a reason first'} onClick={() => void cancel()}><SteadyWords now={busy ? 'Cancelling…' : 'Cancel the order'} all={['Cancel the order', 'Cancelling…']} /></Button>
      </Foot>}
    >
      <div className={s.body}>
        {/* Room for the answer from the first moment, so the reasons do not move while somebody reaches for one. */}
        <Banner className={s.told} tone={!told || told.told ? 'info' : 'warning'} title={told?.title ?? `Reading whether ${channel} is told…`}>{told?.words ?? ''}</Banner>
        <Banner tone={cost.tone} title={cost.title}>{cost.words}</Banner>
        <div role="radiogroup" aria-label="Why do you cancel it?" className={s.reasons}>
          {reasons.map((reason) => <RadioCard key={reason.id} name="cancel-why" checked={why === reason.id} selected={why === reason.id} onChange={() => setWhy(reason.id)} title={reason.title} description={reason.note ?? undefined} />)}
        </div>
      </div>
    </Modal>
  )
}
