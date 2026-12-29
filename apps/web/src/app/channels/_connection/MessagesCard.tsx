'use client'

/** Does the channel tell Nexus what happens there: the last message, what was not taken in, and what a person has to set. */
import { useState } from 'react'
import { Copy, KeyRound, PackagePlus, TriangleAlert } from 'lucide-react'
import { Disclosure, KeyValue } from '@/design-system/components'
import { Button, Input, Pill } from '@/design-system/primitives'
import { send } from '../_lib/api'
import type { DeskAccount, MessagesView } from '../_lib/types'
import { agoWords, count, momentWords, ordersWords } from '../_lib/words'
import { OrdersWindow } from './OrdersWindow'
import s from './connection.module.css'

export function MessagesCard({ account, view, held, comesAfter, onChanged, onDone, onFailed }: {
  account: DeskAccount; view: MessagesView; held: string | null; /** How long after the event a message comes. */ comesAfter: string | null; onChanged: () => void; onDone: (words: string) => void; onFailed: (words: string) => void
}) {
  const [asks, setAsks] = useState(false)
  const now = new Date(), name = account.channelName, shop = view.shop, orders = shop?.orders ?? null
  const reads = orders && ordersWords(orders, now)
  if (!view.tells) return (
    <section className={`${s.card} ${s.all}`} aria-label="Messages"><header><h3>Messages from {name}</h3></header><p className={s.quiet}>{name} sends no messages. Nexus asks it by itself, so there is nothing to set.</p></section>
  )
  return (
    <section className={`${s.card} ${s.all}`} aria-label="Messages">
      <header><h3>Messages from {name}</h3>{view.last ? <Pill tone="success" dot>Last: {agoWords(new Date(view.last.at), now)}</Pill> : <Pill tone="neutral" dot>None came yet</Pill>}</header>
      <KeyValue columns={3} dense items={[
        { label: 'Last message', value: view.last ? momentWords(new Date(view.last.at), now) : 'None came yet', hint: view.last?.what ?? (reads?.ask ? 'the orders are not switched on' : 'since this shop is connected') },
        { label: 'In 24 hours', value: count(view.day), hint: comesAfter ? `they come after ${comesAfter}` : undefined },
        { label: 'What you have to set', value: shop?.ownSecret ? 'Nothing. The secret of the shop is set' : 'Nothing', hint: `Nexus signs up for the messages of ${name} by itself` },
      ]} />
      {shop?.twice && <p className={s.lost}><TriangleAlert size={14} aria-hidden /><span>{shop.name} is connected two times. Nexus takes nothing in until one of them is disconnected.</span></p>}
      {orders && reads && <div className={reads.ask ? s.lost : s.orders}>
        {reads.ask && <TriangleAlert size={14} aria-hidden />}
        <span>{reads.words}{!orders.switchOn && ' Orders of Shopify are switched off on this server.'}</span>
        {reads.ask && <Button size="sm" variant="primary" heldReason={held ?? (orders.switchOn ? null : 'Switched off on this server')} onClick={() => setAsks(true)}><PackagePlus size={13} aria-hidden /> Read its orders from today on</Button>}
      </div>}
      {view.notTaken.length > 0 && <ul className={s.notTaken} aria-label="Not taken in, 7 days">
        {view.notTaken.map((one) => <li key={`${one.at}${one.words}`}><TriangleAlert size={14} aria-hidden /><span>{one.words}</span><small className={s.muted}>{momentWords(new Date(one.at), now)}</small></li>)}
      </ul>}
      {shop && <div className={s.byHand}><Disclosure summary={<span className={s.sum}><KeyRound size={13} aria-hidden /> Only for messages that you made by hand in Shopify</span>}><ByHand account={account} shop={shop} held={held} onChanged={onChanged} onDone={onDone} onFailed={onFailed} /></Disclosure></div>}
      {orders && <OrdersWindow open={asks} account={account} orders={orders} onClose={() => setAsks(false)} onDone={(words) => { onDone(words); onChanged() }} />}
    </section>
  )
}

/** Shopify signs such a message with a secret of the shop. It is stored encrypted, and nobody can read it again. */
function ByHand({ account, shop, held, onChanged, onDone, onFailed }: { account: DeskAccount; shop: NonNullable<MessagesView['shop']>; held: string | null; onChanged: () => void; onDone: (words: string) => void; onFailed: (words: string) => void }) {
  const [secret, setSecret] = useState(''), [busy, setBusy] = useState(false)
  const save = async (value: string | null) => {
    setBusy(true)
    const { error } = await send('PUT', `/cx/connections/${account.id}/message-secret`, { secret: value })
    setBusy(false)
    if (error) { onFailed(error); return }
    setSecret(''); onDone(value === null ? 'The secret of the shop is gone.' : 'The secret of the shop is set.'); onChanged()
  }
  const copy = (address: string) => void navigator.clipboard.writeText(address).then(() => onDone('The address is copied.'), () => onFailed('The address could not be copied. Mark it and copy it by hand.'))
  const wait = busy ? 'One moment…' : held
  return (
    <div className={s.hand}>
      <p className={s.quiet}>In Shopify: Settings, Notifications, Webhooks. Paste the address for each kind, format JSON. Then paste the secret that stands there below the list.</p>
      <ul className={s.addresses}>
        {shop.addresses.map((one) => <li key={one.what}><span>{one.what}</span><code>{one.address}</code><Button size="sm" variant="quiet" aria-label={`Copy the address for ${one.what}`} onClick={() => copy(one.address)}><Copy size={12} aria-hidden /> Copy</Button></li>)}
      </ul>
      <div className={s.secret}>
        <Input type="password" size="sm" autoComplete="off" aria-label="Secret of the shop" placeholder={shop.ownSecret ? 'Set. Paste a new one to change it' : 'Paste the secret of the shop'} value={secret} onChange={(e) => setSecret(e.target.value)} />
        <Button size="sm" heldReason={wait ?? (secret.trim() ? null : 'Paste the secret first')} onClick={() => void save(secret.trim())}>Save the secret</Button>
        {shop.ownSecret && <Button size="sm" variant="quiet" heldReason={wait} onClick={() => void save(null)}>Take it away</Button>}
      </div>
    </div>
  )
}
