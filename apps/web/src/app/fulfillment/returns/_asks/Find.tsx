'use client'

/** A parcel that the carrier delivered and nobody saw, and a parcel whose order nobody knows. */
import { useEffect, useState } from 'react'
import { PackageCheck, Search } from 'lucide-react'
import type { FindAnswer } from '@nexus/shared/returns'
import { Banner, EmptyState, Thumbnail } from '@/design-system/components'
import { Button, Input } from '@/design-system/primitives'
import { useRouter } from '@/lib/workspaces/navigation'
import { ChannelMark } from '../../../messages/_parts/ChannelMark'
import { deskOf, press, read } from '../_lib/api'
import { stationAddress } from '../_lib/returnsRoutes'
import { useTold } from '../_lib/useTold'
import { buyerOf } from '../_lib/words'
import { FootWords, partStyles as s, PiecesBox, Reading } from '../_parts/parts'
import { changedReturn, useReturn } from '../_window/useReturn'
import { AboutLine, AskWindow, usePress, useQuestion, WAIT, type AskProps } from './ask'

export function FindParcel({ row, onClose, onNext }: AskProps) {
  const router = useRouter()
  const { data, error, refresh } = useReturn(row.id)
  const label = data?.label
  const facts: Array<[string, string]> = [['State', row.goods.words], ['Last known', row.goods.sub ?? 'Not known'], ['Carrier', label?.carrier ?? 'Not known'], ['Tracking', label?.tracking ?? 'Not known'], ['Look for', row.pieces.map((p) => [p.name.split(',')[0], p.size].filter(Boolean).join(' ')).join(', ') || 'Not known']]
  return (
    <AskWindow title="Find this parcel" about={<AboutLine row={row} words={`${buyerOf(row)} · ${row.number}`} />} size="md" busy={false} onClose={onClose}
      main={<><Button onClick={() => onNext('claim', 'CARRIER')}>It is not here: make a claim</Button><Button variant="primary" onClick={() => { onClose(); router.push(stationAddress(row.id)) }}><PackageCheck size={14} aria-hidden /> I have it. Check in</Button></>}>
      <div className={s.ask}>
        <PiecesBox row={row} />
        {!data && !error ? <Reading error={null} again={() => {}} lines={2} /> : error && !data ? <Reading error={error} again={() => void refresh()} /> : <dl className={s.facts}>{facts.map(([name, value]) => [<dt key={name}>{name}</dt>, <dd key={`${name}v`}>{value}</dd>])}</dl>}
      </div>
    </AskWindow>
  )
}

/** The orders that this parcel can be from. "It is this one" puts the return on that order. */
export function OrderChoices({ returnId, onPicked, touch }: { returnId: string; onPicked: (returnId: string) => void; touch: boolean }) {
  const [typed, setTyped] = useState('')
  const [asked, setAsked] = useState('')
  const { busy, run } = usePress()
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => { const timer = window.setTimeout(() => setAsked(typed.trim()), 300); return () => window.clearTimeout(timer) }, [typed])
  const { data, error, again } = useQuestion<{ orders: FindAnswer['orders'] }>(`${returnId}|${asked}`, () => read(`${deskOf(returnId, '/orders')}?q=${encodeURIComponent(asked)}`))
  const pick = (orderId: string) => run(async () => {
    setProblem(null)
    const answer = await press<{ id?: string }>(deskOf(returnId, '/order'), { orderId })
    if (answer.error) { setProblem(answer.error); return }
    changedReturn(null, orderId)
    // The parcel can belong to a return that waited for it: then that one goes on.
    onPicked(answer.data?.id ?? returnId)
  })
  return (
    <div className={s.ask}>
      {problem && <Banner tone="danger" title="The order was not noted">{problem}</Banner>}
      <Input type="search" value={typed} leadingIcon={<Search size={14} aria-hidden />} placeholder="Name, city, order or tracking" aria-label="Search an order" onChange={(e) => setTyped(e.target.value)} />
      {!data ? <Reading error={error} again={again} /> : data.orders.length === 0 ? <EmptyState title={asked ? 'No order fits' : 'Which order is it?'} description={asked ? `Nothing with “${asked}” in the last 180 days.` : 'Type a name, a city or a number.'} /> : (
        <div className={s.box}>
          {data.orders.map((order) => (
            <div key={order.id} className={s.line}>
              <Thumbnail src={order.image} alt="" size="lg" />
              <span className={s.grow}><span className={s.name}>{order.number} <ChannelMark channel={order.channel} /></span><span className={s.sub}>{[order.buyer, order.city].filter(Boolean).join(', ')} · {order.words}</span></span>
              <Button size="sm" touch={touch} heldReason={busy ? WAIT : order.held} onClick={() => void pick(order.id)}>It is this one</Button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
export function FindOrder({ row, onClose }: AskProps) {
  const told = useTold()
  return (
    <AskWindow title="Whose parcel is this?" about={<AboutLine row={row} words={row.number} />} busy={false} onClose={onClose} no="Later" foot={<FootWords>It stays in “Needs a look” until you know.</FootWords>}>
      <div className={s.ask}>
        <PiecesBox row={row} />
        <OrderChoices returnId={row.id} touch={false} onPicked={() => { told.done('The order is noted. The return waits for its check.'); onClose() }} />
      </div>
    </AskWindow>
  )
}
