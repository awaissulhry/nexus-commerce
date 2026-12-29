'use client'

/**
 * The right column with its presses: hold, release, cancel, the address, linking an order, a note. Each is an existing route
 * of Orders, Fulfillment or Messages; the chat is read again after it, so the panel always says what is true.
 */
import { useState } from 'react'
import type { ThreadDetail, ThreadRow } from '@nexus/shared/messages'
import { useToast } from '@/design-system/components'
import { Skeleton } from '@/design-system/primitives'
import { commandKeyFor } from '@/lib/command-key'
import { ShipToModal } from '../../fulfillment/outbound/_shipto/ShipToModal'
import { formFromShipTo, type ShipTo } from '../../fulfillment/outbound/_shipto/shipToModel'
import type { OrderTab } from '../../orders/_window/orderTabs'
import { OrderWindow } from '../../orders/_window/OrderWindow'
import { get, paths, send } from '../_lib/api'
import { copyWords } from '../_lib/clipboard'
import { hideUntil, lateAtAmazon, noParcel, skippedWords, type Skipped } from '../_lib/orderPanelModel'
import { momentWords } from '../_lib/timeWords'
import type { Changes } from '../_lib/useChanges'
import { CancelWindow } from './CancelWindow'
import { OrderPanel } from './OrderPanel'
import s from './chats.module.css'

const QUEUE = '/fulfillment/outbound/orders'

export function OrderColumn({ detail, known, now, canSend, refresh, offer, chatHref, onOpenChat, onHide }: {
  detail: ThreadDetail | null
  known: ThreadRow | null
  now: Date
  canSend: boolean
  refresh: () => Promise<unknown>
  offer: Changes['offer']
  chatHref: (id: string) => string
  onOpenChat: (id: string) => void
  onHide?: () => void
}) {
  const { toast } = useToast()
  const [busy, setBusy] = useState<string | null>(null)
  const [asking, setAsking] = useState<'cancel' | null>(null)
  const [address, setAddress] = useState<{ orderId: string; shipTo: ShipTo | null } | null>(null)
  const [whole, setWhole] = useState<{ id: string; tab: OrderTab } | null>(null)
  // The browser's Back leads to the chat before: a window about the order of the other buyer (also "Cancel order") must not stay open over it.
  const chat = detail?.thread.id ?? null
  const [windowsOf, setWindowsOf] = useState(chat)
  if (chat && chat !== windowsOf) { setWindowsOf(chat); setAsking(null); setAddress(null); setWhole(null) }
  if (!detail) return <div className={s.greyOrder} aria-hidden>{known && <><Skeleton width={180} height={16} /><Skeleton height={48} radius={8} /><Skeleton height={28} /><Skeleton height={150} radius={8} /><Skeleton width="70%" height={12} /></>}</div>

  const { panel, thread } = detail
  const order = panel.order
  const bad = (words: string) => toast(words, 'danger', { duration: 7_000 })
  const run = async (words: string, work: () => Promise<void>) => {
    if (busy) return
    setBusy(words)
    try { await work(); await refresh() } finally { setBusy(null) }
  }
  type Moved = { held?: number; released?: number; woken?: number; snoozed?: number; skipped?: Skipped[] }
  const wake = async (orderId: string) => (await send<Moved>('POST', `${QUEUE}/wake`, { orderIds: [orderId] })).error
  const hold = () => run('Holding…', async () => {
    if (!order) return
    const answer = await send<Moved>('POST', `${QUEUE}/hold`, { orderIds: [order.id], reason: 'Held from the chat with the buyer' })
    if (!answer.data) { bad(answer.error); return }
    if (answer.data.held) {
      offer(`On hold: the parcel stays here until you release it.${lateAtAmazon(order, now)}`, async () => { const back = await send<Moved>('POST', `${QUEUE}/release`, { orderIds: [order.id] }); if (!back.error) await refresh(); return back.error })
      return
    }
    if (!noParcel(answer.data.skipped)) { bad(skippedWords(answer.data.skipped, 'Nothing was held.')); return }
    // No parcel is made yet, and the order is not late (a late one is held itself): it can step out of the Ship queue until just before its time.
    const until = hideUntil(order, now)
    if (!until) { bad('This order has no parcel yet, and its ship-by time is too near to hide it. Nothing was changed.'); return }
    const hidden = await send<Moved>('POST', `${QUEUE}/snooze`, { orderIds: [order.id], until })
    if (!hidden.data?.snoozed) { bad(hidden.error ?? 'Nothing was changed.'); return }
    offer(`No parcel yet. The order is hidden from the Ship queue until ${momentWords(until, now)}.`, async () => { const problem = await wake(order.id); if (!problem) await refresh(); return problem })
  })
  const release = () => run('Releasing…', async () => {
    if (!order) return
    const [released, woken] = [await send<Moved>('POST', `${QUEUE}/release`, { orderIds: [order.id] }), order.wait ? await send<Moved>('POST', `${QUEUE}/wake`, { orderIds: [order.id] }) : null]
    if (released.data?.released || woken?.data?.woken) toast('Released: the warehouse can ship it.', 'success')
    else bad(released.error ?? woken?.error ?? skippedWords(released.data?.skipped, 'Nothing was released.'))
  })
  const openAddress = () => run('Reading the address…', async () => {
    if (!order) return
    const answer = await get<{ shipTo?: ShipTo | null }>(`/orders/${encodeURIComponent(order.id)}`)
    if (!answer.data) { bad(answer.error); return }
    setAddress({ orderId: order.id, shipTo: answer.data.shipTo ?? null })
  })
  const link = (orderId: string | null, number: string | null) => run(orderId ? 'Linking…' : 'Taking it off…', async () => {
    const before = thread.order?.id ?? null
    const answer = await send('POST', paths.state, { ids: [thread.id], change: 'link', orderId })
    if (answer.error) { bad(answer.error); return }
    offer(orderId ? `Linked to order ${number}.` : `Order ${number} is off this chat.`, async () => { const back = await send('POST', paths.state, { ids: [thread.id], change: 'link', orderId: before }); if (!back.error) await refresh(); return back.error })
  })
  const note = async (text: string): Promise<string | null> => {
    if (!order) return 'There is no order.'
    const answer = await send('POST', `/orders/${encodeURIComponent(order.id)}/notes`, { body: text }, { key: commandKeyFor(`order-note-add:${order.id}:${text}`) })
    if (!answer.error) await refresh()
    return answer.error
  }

  return (
    <div className={s.orderBody}>
      <OrderPanel
        key={thread.id} panel={panel} buyer={thread.buyer} channel={thread.channel} now={now} canLink={canSend} canUnlink={thread.orderBasis !== 'CHANNEL'} busy={busy}
        onCopy={(text, what) => void copyWords(text).then((copied) => toast(copied ? `Copied: ${what}` : `Your browser did not let Nexus copy: ${text}`, copied ? 'success' : 'warning'))}
        onHold={() => void hold()} onRelease={() => void release()} onCancel={() => setAsking('cancel')} onAddress={() => void openAddress()} onLink={(id, number) => void link(id, number)} chatHref={chatHref} onOpenChat={onOpenChat} onOpenOrder={(id) => setWhole({ id, tab: 'overview' })} onNote={note} onHide={onHide}
      />
      {whole && <OrderWindow orderId={whole.id} tab={whole.tab} onGo={(id) => setWhole({ ...whole, id })} onTab={(tab) => setWhole({ ...whole, tab })} onClose={() => { setWhole(null); void refresh() }} />}
      {asking === 'cancel' && order && <CancelWindow order={order} onClose={() => setAsking(null)} onDone={(asked) => { setAsking(null); toast(asked ?? `Order ${order.number} is cancelled in Nexus.`, asked ? 'info' : 'success', { duration: asked ? 12_000 : 7_000 }); void refresh() }} />}
      {address && (
        <ShipToModal
          orderId={address.orderId} initial={formFromShipTo(address.shipTo)} onClose={() => setAddress(null)}
          onSaved={(warnings) => { setAddress(null); toast(warnings[0] ? `Address saved. ${warnings[0]}` : 'Address saved. The label uses it.', warnings[0] ? 'warning' : 'success', { duration: 7_000 }); void refresh() }}
          onUnsure={() => void refresh()}
        />
      )}
    </div>
  )
}
