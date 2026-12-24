'use client'

/**
 * What a person can do with a return from the order: write one down, and pay the money back. Both are the routes the Returns page
 * uses (services/returns); the server finds the products, says what is left to send back, and asks the channel for the money.
 */
import { useState } from 'react'
import type { OrderWindowData, WindowReturn } from '@nexus/shared/orders'
import { Banner, Field, Listbox, Modal, Thumbnail } from '@/design-system/components'
import { Button, Checkbox, Input, RadioCard, Select } from '@/design-system/primitives'
import { useCommandKey } from '@/lib/command-key'
import { amountError, typedCents } from '@/lib/typed-money'
import { moneyWords } from '../../fulfillment/_lib/money'
import { REFUND_WORDS, refundTone } from '../../fulfillment/returns/returnsModel'
import { send } from '../../messages/_lib/api'
import s from './windows.module.css'

const WHY = ['Too small', 'Too big', 'Does not like it', 'Broken', 'Wrong product', 'Came late', 'Another reason'].map((value) => ({ value, label: value }))

export function MakeReturn({ order, onClose, onMade }: { order: OrderWindowData; onClose: () => void; onMade: () => void }) {
  const [take, setTake] = useState<Record<string, number>>(() => Object.fromEntries(order.lines.map((line) => [line.id, order.lines.length === 1 ? line.quantity : 0])))
  const [why, setWhy] = useState<string>(WHY[0].value)
  const [fault, setFault] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  // One window, one return: a second press after a lost answer gets the same one.
  const key = useCommandKey()
  const items = order.lines.filter((line) => take[line.id] > 0).map((line) => ({ sku: line.sku, quantity: take[line.id] }))
  const make = async () => {
    if (busy || !items.length) return
    setBusy(true); setProblem(null)
    const answer = await send('POST', '/fulfillment/returns', { orderId: order.row.id, channel: order.row.channel, reason: why, returnType: fault ? 'DEFECT' : 'STANDARD', items }, { key })
    setBusy(false)
    if (answer.error) setProblem(answer.error)
    else onMade()
  }
  return (
    <Modal
      open onClose={() => { if (!busy) onClose() }} size="md" sheet title="Write down a return" subtitle={`${order.row.number}${order.row.buyer ? ` · ${order.row.buyer}` : ''}. Nothing goes to the buyer.`}
      footer={<><Button onClick={onClose}>Close</Button><Button variant="primary" heldReason={busy ? 'One moment…' : items.length ? null : 'Choose what comes back'} onClick={() => void make()}>Make the return</Button></>}
    >
      <div className={s.form}>
        {problem && <Banner tone="danger" title="No return was made">{problem}</Banner>}
        {order.lines.map((line) => (
          <div key={line.id} className={s.line}>
            <Thumbnail src={line.image} alt="" />
            <span><span className={s.name} title={line.name}>{line.name}</span><span className={s.note}>{[line.size && `Size ${line.size}`, line.sku].filter(Boolean).join(' · ')}</span></span>
            <Select size="sm" aria-label={`How many of ${line.name} come back`} value={String(take[line.id])} onChange={(e) => setTake({ ...take, [line.id]: Number(e.target.value) })}>
              {Array.from({ length: line.quantity + 1 }, (_, n) => <option key={n} value={n}>{n === 0 ? 'None' : n}</option>)}
            </Select>
          </div>
        ))}
        <Field label="Why"><Listbox value={why} onChange={(v) => setWhy(String(v))} options={WHY} ariaLabel="Why" searchable={false} width="100%" /></Field>
        <Checkbox label="It has a fault: check it before the money goes back" checked={fault} onChange={() => setFault(!fault)} />
      </div>
    </Modal>
  )
}

interface Paid { channelOutcome?: string; channelMessage?: string; channelRefundId?: string }
export function PayBack({ order, back, onClose, onDone }: { order: OrderWindowData; back: WindowReturn; onClose: () => void; onDone: () => void }) {
  const value = order.lines.reduce((sum, line) => {
    const pieces = back.items.filter((item) => item.sku === line.sku || item.sku === line.orderedSku).reduce((n, item) => n + item.quantity, 0)
    return sum + (line.amount === null || !line.quantity ? 0 : (line.amount / line.quantity) * pieces)
  }, 0)
  const [sum, setSum] = useState(value > 0 ? value.toFixed(2) : '')
  const [way, setWay] = useState<'CHANNEL' | 'DONE'>('CHANNEL')
  const [busy, setBusy] = useState(false)
  const [answer, setAnswer] = useState<{ outcome: string; words: string | null } | null>(null)
  const cents = typedCents(sum) ?? null
  const words = cents ? moneyWords(cents / 100, back.currency) : null
  const over = cents !== null && cents > Math.round(order.row.total.amount * 100)
  const pay = async () => {
    if (busy || !cents || over) return
    setBusy(true)
    const got = await send<Paid>('POST', `/fulfillment/returns/${encodeURIComponent(back.id)}/refund`, { refundCents: cents, kind: 'CASH', skipChannelPush: way === 'DONE' })
    setBusy(false)
    const body = (got.data ?? got.body ?? {}) as Paid & { channelError?: string }
    // Nobody here knows what the channel did when this browser got no answer.
    setAnswer(got.status === 0 ? { outcome: 'UNKNOWN', words: 'Nexus did not answer. Load the order again before you press once more.' } : { outcome: body.channelOutcome ?? (got.error ? 'REFUSED' : 'OK'), words: body.channelMessage ?? body.channelError ?? got.error })
    onDone()
  }
  const done = answer && refundTone(answer.outcome) === 'success'
  return (
    <Modal
      open onClose={() => { if (!busy) onClose() }} size="md" sheet title={`Pay back ${order.row.buyer ?? 'the buyer'}`} subtitle={`${order.row.number} · the buyer paid ${moneyWords(order.row.total.amount, order.row.total.currency)}`}
      footer={done ? <Button variant="primary" onClick={onClose}>Done</Button> : <><Button data-autofocus onClick={onClose}>Close</Button><Button variant="danger" heldReason={busy ? 'One moment…' : answer?.outcome === 'UNKNOWN' ? 'Look on the channel first: the money may be paid' : !cents ? amountError(sum) ?? 'Type the sum' : over ? 'More than the buyer paid' : null} onClick={() => void pay()}>{way === 'DONE' ? `Note ${words ?? 'it'} as paid` : `Pay back ${words ?? ''}`.trim()}</Button></>}
    >
      <div className={s.form}>
        {answer && <Banner tone={refundTone(answer.outcome)} title={REFUND_WORDS[answer.outcome] ?? 'The answer is not clear.'}>{answer.words}</Banner>}
        {!done && (
          <>
            <Field label={`Sum in ${back.currency}`} hint="The price of what comes back stands ready." error={over ? 'More than the buyer paid' : amountError(sum)}><Input value={sum} inputMode="decimal" onChange={(e) => setSum(e.target.value)} /></Field>
            <div role="radiogroup" aria-label="How" className={s.choices}>
              <RadioCard name="refund-way" checked={way === 'CHANNEL'} selected={way === 'CHANNEL'} onChange={() => setWay('CHANNEL')} title={`Pay it back on ${order.row.channelName}`} description={`Nexus asks ${order.row.channelName}. It cannot be taken back.`} />
              <RadioCard name="refund-way" checked={way === 'DONE'} selected={way === 'DONE'} onChange={() => setWay('DONE')} title={`I paid it on ${order.row.channelName} already`} description="Nexus only writes it down. Nothing is sent." />
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}
