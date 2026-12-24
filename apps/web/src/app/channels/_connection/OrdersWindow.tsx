'use client'

/** "Read the orders of <shop>?" — from which day, and what that does with stock. Nothing is read before a person presses. */
import { useEffect, useState } from 'react'
import { ArrowRight, PackagePlus } from 'lucide-react'
import { Banner, Modal } from '@/design-system/components'
import { Button, RadioCard } from '@/design-system/primitives'
import { send } from '../_lib/api'
import type { DeskAccount, OrderReading } from '../_lib/types'
import { ordersChoices } from '../_lib/words'
import s from './connection.module.css'

export function OrdersWindow({ open, account, orders, onClose, onDone }: { open: boolean; account: DeskAccount; orders: OrderReading; onClose: () => void; onDone: (words: string) => void }) {
  const [pick, setPick] = useState<'now' | 'earlier'>('now')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // The clock of the question stands still while a person reads it.
  const [now, setNow] = useState(() => new Date())
  useEffect(() => { if (open) { setPick('now'); setError(null); setNow(new Date()) } }, [open])
  const choices = ordersChoices(orders, now), chosen = choices.find((one) => one.id === pick) ?? choices[0]
  const go = async () => {
    setBusy(true); setError(null)
    const { data, error: no } = await send<{ start: { registration: { live: boolean; reason?: string; perTopic: Array<{ status: string }> } } }>('POST', `/shopify/order-import/${account.id}/start`, chosen.id === 'earlier' ? { earlier: orders.earlier!.since } : {})
    setBusy(false)
    if (!data) { setError(no); return }
    const signUp = data.start.registration, missing = !signUp.live || signUp.perTopic.some((one) => one.status === 'refused')
    onDone(missing ? 'The day is written down, but Shopify did not take every sign-up. Press “Test” in an hour, or look at the messages here.' : `Orders of ${orders.shop ?? 'the shop'} are read now.`)
    onClose()
  }
  return (
    <Modal open={open} onClose={onClose} size="md" busy={busy} title={`Read the orders of ${orders.shop ?? 'this shop'}?`} subtitle="Orders take stock, so Nexus asks you first."
      footer={<><Button onClick={onClose}>Not now</Button><Button variant="primary" heldReason={busy ? 'One moment…' : null} onClick={() => void go()}><PackagePlus size={14} aria-hidden /> {chosen.id === 'earlier' ? 'Read them from the old day on' : 'Read them from now on'}</Button></>}>
      <div className={s.ask}>
        {error && <Banner tone="danger" title="This did not work">{error}</Banner>}
        <p className={s.change}><span>Today: orders are <b>not read</b></span><ArrowRight size={14} aria-hidden /><span>New: read <b>{chosen.label.charAt(0).toLowerCase() + chosen.label.slice(1)}</b></span></p>
        <div role="radiogroup" aria-label="From which day" className={s.choices}>
          {choices.map((one) => (
            <RadioCard key={one.id} name="orders-from" value={one.id} checked={one.id === chosen.id} selected={one.id === chosen.id} onChange={() => setPick(one.id)} title={one.label}
              description={<span className={s.happens}>{one.happens.map((line) => <span key={line}>{line}</span>)}</span>} />
          ))}
        </div>
      </div>
    </Modal>
  )
}
