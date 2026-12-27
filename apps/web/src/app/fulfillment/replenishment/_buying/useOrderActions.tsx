'use client'

/**
 * Buying — what THE button of an order does, the same on the list, in the order's window and in a supplier's window.
 * Every press answers at once (a message, the result window or the next page); a refusal is shown in the server's words.
 */
import { useCallback, useState, type ReactNode } from 'react'
import { Checkbox, Button, Input } from '@/design-system/primitives'
import { Field, Listbox, Modal, useNarrow, useToast } from '@/design-system/components'
import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { copyWords } from '@/app/messages/_lib/clipboard'
import { useAuth } from '@/lib/auth/AuthProvider'
import { useRouter } from '@/lib/workspaces/navigation'
import { receiveHref } from '../../inbound/_lib/inboundParams'
import type { PoTab } from '../_orders/ordersParams'
import { ORDERS_API, SUPPLIERS_API, request, wordsOf } from './api'
import { shortDay } from './buyingWords'
import { useOrderWindow, type OrderAsk } from './OrderDialog'
import { EMAIL } from './orderModel'
import { afterMail, OrderResult } from './OrderResult'
import type { MailResult, NextKind, OrderRow, SendResult } from './types'
import { forgetSupplierNames, useSupplierNames } from './useSupplierNames'
import s from './buying.module.css'

export type ActionOrder = Pick<OrderRow, 'id' | 'number' | 'version' | 'state' | 'next' | 'supplier' | 'answer' | 'pieces' | 'totalCents' | 'currency'>
export const NO_CREATE = 'You need the right to make purchase orders. Ask an owner of this business.'
export const NO_APPROVE = 'It waits for a second yes. You do not have the right to give it.'

type Fail = (words: string) => void
export interface OrderActions {
  /** Runs the next step (or another one) of an order. `fail`: a window says a refusal in its own foot; without it a small message does. */
  run: (order: ActionOrder, step?: NextKind, fail?: Fail) => void
  /** Why the button is grey; null: press it. */
  held: (order: ActionOrder, step?: NextKind) => string | null
  busy: string | null
  openOrder: (ask: OrderAsk) => void
  copyLink: (order: Pick<ActionOrder, 'id' | 'number'>, fail?: Fail) => void
  /** Sends drafts at once and shows, for each supplier, what happened. `version`: the one on the screen; the server sends no other numbers. */
  sendNow: (orders: ReadonlyArray<{ id: string; version: number }>, fail?: Fail) => void
  changeSupplier: (orders: ReadonlyArray<Pick<ActionOrder, 'id' | 'number'>>) => void
  windows: ReactNode
}

export function useOrderActions({ onChanged, onOpen }: { onChanged: () => void; onOpen: (id: string | null, tab?: PoTab) => void }): OrderActions {
  const { toast } = useToast()
  const { status, has } = useAuth()
  const router = useRouter()
  const narrow = useNarrow()
  const mayCreate = status === 'authed' && has('po.create')
  const mayApprove = status === 'authed' && has('po.approve')
  const [busy, setBusy] = useState<string | null>(null)
  const [emailFor, setEmailFor] = useState<ActionOrder | null>(null)
  const [supplierFor, setSupplierFor] = useState<ReadonlyArray<Pick<ActionOrder, 'id' | 'number'>> | null>(null)
  const [results, setResults] = useState<SendResult[] | null>(null)
  const order = useOrderWindow({ onDone: onChanged, onOpenOrder: (id) => onOpen(id) })

  const work = useCallback(async (id: string, run: () => Promise<void>, fail?: Fail) => {
    setBusy(id)
    try { await run() } catch (e) { if (fail) fail(wordsOf(e)); else toast(wordsOf(e), 'danger', { duration: 8000 }) } finally { setBusy(null); onChanged() }
  }, [toast, onChanged])

  const byHand = useCallback((id: string, number: string) => work(id, async () => {
    await request('POST', `${ORDERS_API}/${id}/sent-by-hand`)
    toast(`${number} stands as sent. You tell us when they answer, or they press Confirm on the link.`, 'success')
  }), [work, toast])

  const copyLink = useCallback((o: Pick<ActionOrder, 'id' | 'number'>, fail?: Fail) => void work(o.id, async () => {
    const { link } = await request<{ link: string }>('POST', `${ORDERS_API}/${o.id}/link`)
    const done = await copyWords(link)
    toast(<span className={s.row}>{done ? `Link of ${o.number} copied. Send it by phone or WhatsApp.` : link} <Button size="sm" onClick={() => void byHand(o.id, o.number)}>I sent it</Button></span>, done ? 'success' : 'info', { duration: 20_000 })
  }, fail), [work, toast, byHand])

  const sendNow = useCallback((orders: ReadonlyArray<{ id: string; version: number }>, fail?: Fail) => void work(orders[0].id, async () => {
    const { results } = await request<{ results: SendResult[] }>('POST', `${ORDERS_API}/send`, { ids: orders.map((o) => o.id), seen: Object.fromEntries(orders.map((o) => [o.id, o.version])) })
    setResults(results)
  }, fail), [work])

  const run = useCallback((o: ActionOrder, step: NextKind = o.next, fail?: Fail) => {
    switch (step) {
      case 'pick_supplier': setSupplierFor([o]); return
      case 'add_email': setEmailFor(o); return
      case 'add_price': onOpen(o.id, 'lines'); return
      case 'send': order.open({ ask: { orderIds: [o.id] }, source: 'HAND' }); return
      case 'order_again': order.open({ ask: { orderIds: [o.id], again: true }, source: 'REPEAT', title: `Order ${o.number} again` }); return
      case 'message': onOpen(o.id, 'messages'); return
      case 'invoice': case 'check_invoice': onOpen(o.id, 'costs'); return
      case 'by_hand': copyLink(o, fail); return
      case 'send_again': void work(o.id, async () => {
        const mail = await request<MailResult>('POST', `${ORDERS_API}/${o.id}/send-again`, {})
        toast(mail.state === 'SENT' ? `${o.number} sent again to ${mail.to}` : `${o.number} was not mailed. ${mail.reasonWords ?? ''}`, mail.state === 'SENT' ? 'success' : 'warning', { duration: 8000 })
      }, fail); return
      case 'accept_date': void work(o.id, async () => {
        await request('POST', `${ORDERS_API}/${o.id}/accept-date`)
        toast(`${o.number}: the new day is ${shortDay(o.answer.date)}.`, 'success')
      }, fail); return
      case 'change': void work(o.id, async () => {
        await request('POST', `${ORDERS_API}/${o.id}/reopen`)
        order.open({ ask: { orderIds: [o.id] }, source: 'HAND', title: `Change ${o.number}` })
      }, fail); return
      case 'receive': void work(o.id, async () => {
        const { inboundShipmentId } = await request<{ inboundShipmentId: string }>('POST', `${ORDERS_API}/${o.id}/receive`)
        router.push(receiveHref({ shipment: inboundShipmentId }))
      }, fail); return
      case 'restore': void work(o.id, async () => { await request('POST', `${ORDERS_API}/bulk-restore`, { ids: [o.id] }); toast(`${o.number} is back in To send`, 'success') }, fail)
    }
  }, [order, onOpen, copyLink, work, toast, router])

  const held = useCallback((o: ActionOrder, step: NextKind = o.next): string | null => {
    if (busy === o.id) return 'One moment'
    if (step === 'message') return null
    if (step === 'receive') return status === 'authed' && has('po.receive') ? null : 'You need the right to receive goods. Ask an owner of this business.'
    if (!mayCreate) return NO_CREATE
    return o.state === 'waits_for_yes' && step === 'send' && !mayApprove ? NO_APPROVE : null
  }, [busy, mayCreate, mayApprove, status, has])

  const windows = (
    <>
      {order.window}
      {emailFor && <AddEmail order={emailFor} onClose={() => setEmailFor(null)} onResults={(rows) => { setEmailFor(null); setResults(rows); onChanged() }} />}
      {supplierFor && <PickSupplier orders={supplierFor} onClose={() => setSupplierFor(null)} onDone={(words) => { setSupplierFor(null); toast(words, 'success'); onChanged() }} />}
      {results && (
        <Modal open onClose={() => setResults(null)} size="detail" initialFocus="dialog" title="What happened" subtitle={`${results.length} ${results.length === 1 ? 'order' : 'orders'}`} footer={<Button variant="primary" touch={narrow} onClick={() => setResults(null)}>Done</Button>}>
          <OrderResult rows={results} sent narrow={narrow} onChange={(row) => { setResults((all) => all && all.map((r) => (r.orderId === row.orderId ? { ...r, ...row } : r))); onChanged() }} onOpenOrder={(id) => { setResults(null); onOpen(id) }} />
        </Modal>
      )}
    </>
  )
  return { run, held, busy, openOrder: order.open, copyLink, sendNow, changeSupplier: setSupplierFor, windows }
}

/** "Add e-mail": for the supplier from now on, or for this order only; then the order goes out. */
function AddEmail({ order: o, onClose, onResults }: { order: ActionOrder; onClose: () => void; onResults: (rows: SendResult[]) => void }) {
  const narrow = useNarrow()
  const { status, has } = useAuth()
  const mayKeep = status === 'authed' && has('suppliers.manage')
  const [email, setEmail] = useState('')
  const [keep, setKeep] = useState(mayKeep)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const good = EMAIL.test(email.trim())
  const send = async () => {
    if (!good || busy) return
    setBusy(true); setError(null)
    try {
      if (keep && o.supplier) await request('PATCH', `${SUPPLIERS_API}/${o.supplier.id}`, { email: email.trim() }).then(forgetSupplierNames)
      else if (o.state !== 'not_sent') await request('PATCH', `${ORDERS_API}/${o.id}`, { emailTo: email.trim(), version: o.version })
      if (o.state === 'not_sent' && !keep) {
        // This mail IS the send. (A second call to learn the result mailed the supplier twice when the first answer was lost.)
        const mail = await request<MailResult>('POST', `${ORDERS_API}/${o.id}/send-again`, { emailTo: email.trim() })
        onResults([afterMail({ orderId: o.id, number: o.number, supplier: o.supplier ? { id: o.supplier.id, name: o.supplier.name } : null, pieces: o.pieces, totalCents: o.totalCents, currency: o.currency, outcome: 'NOT_SENT', title: 'Not sent: the mail failed', words: '', code: null, asked: null, mail }, mail)])
        return
      }
      onResults((await request<{ results: SendResult[] }>('POST', `${ORDERS_API}/send`, { ids: [o.id] })).results)
    } catch (e) { setError(wordsOf(e)); setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} size="sm" busy={busy} title={`E-mail for ${o.supplier?.name ?? 'the supplier'}`} subtitle={`${o.number} goes out when you press Send.`}
      footer={<div className={s.foot}><span className={s.grow} /><Button touch={narrow} onClick={onClose}>Cancel</Button><Button variant="primary" touch={narrow} heldReason={busy ? 'One moment' : good ? null : 'Write a whole e-mail address'} onClick={() => void send()}><SteadyWords now={busy ? 'Sending…' : 'Save and send'} all={['Save and send', 'Sending…']} /></Button></div>}>
      <div className={s.body}>
        <Field label="Send to" error={error ?? undefined}><Input type="email" touch={narrow} placeholder="name@supplier.com" value={email} onChange={(e) => setEmail(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void send() }} /></Field>
        {mayKeep && <Checkbox checked={keep} onChange={(e) => setKeep(e.target.checked)} label="Use it for all orders to this supplier" />}
      </div>
    </Modal>
  )
}

/** "Change supplier": the lines take the new supplier's prices and currency. */
function PickSupplier({ orders, onClose, onDone }: { orders: ReadonlyArray<Pick<ActionOrder, 'id' | 'number'>>; onClose: () => void; onDone: (words: string) => void }) {
  const narrow = useNarrow()
  const suppliers = useSupplierNames()
  const [picked, setPicked] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const words = orders.length === 1 ? orders[0].number : `${orders.length} drafts`
  const go = async () => {
    setBusy(true); setError(null)
    try {
      const done = await request<{ skipped: Array<{ reason: string }>; failed: Array<{ error: string }>; succeeded: unknown[] }>('POST', `${ORDERS_API}/bulk-reassign-supplier`, { ids: orders.map((o) => o.id), supplierId: picked })
      const bad = [...done.failed.map((f) => f.error), ...done.skipped.map((f) => f.reason)]
      if (bad.length && !done.succeeded.length) { setError(bad[0]); setBusy(false) } else onDone(`${words}: now with ${suppliers?.find((x) => x.id === picked)?.name}, at their prices${bad.length ? `. ${bad.length} stayed: ${bad[0]}` : ''}`)
    } catch (e) { setError(wordsOf(e)); setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} size="sm" busy={busy} title="Pick a supplier" subtitle={`${words}: the lines take the prices and the currency of the new supplier.`}
      footer={<div className={s.foot}><span className={s.grow} /><Button touch={narrow} onClick={onClose}>Cancel</Button><Button variant="primary" touch={narrow} heldReason={busy ? 'One moment' : picked ? null : 'Pick a supplier first'} onClick={() => void go()}><SteadyWords now={busy ? 'Saving…' : 'Use this supplier'} all={['Use this supplier', 'Saving…']} /></Button></div>}>
      <Field label="Supplier" error={error ?? undefined}><Listbox ariaLabel="Supplier" width="100%" searchable placeholder={suppliers ? 'Pick a supplier' : 'Reading suppliers…'} disabled={!suppliers?.length} options={(suppliers ?? []).map((x) => ({ value: x.id, label: x.name }))} value={picked} onChange={setPicked} /></Field>
    </Modal>
  )
}
