'use client'

/** A return by hand: for a buyer who wrote, phoned or came to the shop. It opens from Returns and from the one order window. */
import { useEffect, useState } from 'react'
import { ArrowLeft, Search } from 'lucide-react'
import type { AllOrdersView, OrderWindowData } from '@nexus/shared/orders'
import { REASON_IDS, REASONS, type FindAnswer, type ReasonId } from '@nexus/shared/returns'
import { Banner, EmptyState, Field, Listbox, Thumbnail, useNarrow } from '@/design-system/components'
import { Button, Checkbox, Input, Select } from '@/design-system/primitives'
import { useCommandKey } from '@/lib/command-key'
import { get } from '../../../messages/_lib/api'
import { ChannelMark } from '../../../messages/_parts/ChannelMark'
import { moneyWords } from '../../_lib/money'
import { DESK, press, read } from '../_lib/api'
import { useTold } from '../_lib/useTold'
import { FootWords, NameLine, partStyles as s, Reading, SizeTile } from '../_parts/parts'
import { changedReturn } from '../_window/useReturn'
import { SteadyWords } from '../../../_shared/steady-words/SteadyWords'
import { AskWindow, Problem, usePress, useQuestion, WAIT } from './ask'

interface Hit { id: string; number: string; channel: string; buyer: string | null; words: string; image: string | null; held: string | null }
/** A number first (order, tracking of the parcel we sent); a name or a city after it. */
async function ordersWith(text: string) {
  const found = await read<FindAnswer>(`${DESK}/find?code=${encodeURIComponent(text)}`)
  if (found.data?.orders.length) return { ...found, data: found.data.orders.map((o): Hit => ({ ...o, words: [o.city, o.words].filter(Boolean).join(' · ') })) }
  const all = await get<AllOrdersView>(`/orders/all?search=${encodeURIComponent(text)}&pageSize=25`)
  return all.data ? { ...all, data: all.data.rows.slice(0, 8).map((o): Hit => ({ id: o.id, number: o.number, channel: o.channel, buyer: o.buyer, image: o.lines[0]?.image ?? null, held: o.ships === 'AMAZON' ? 'Amazon ships this order. Its returns go to Amazon.' : null, words: [o.city, o.lines[0]?.name.split(',')[0], o.lines[0]?.size].filter(Boolean).join(' · ') })) } : all
}

export function NewReturn({ orderId, onClose, onMade }: { /** The order is known already (from its window). */ orderId: string | null; onClose: () => void; onMade: (returnId: string, here: boolean) => void }) {
  const [order, setOrder] = useState<string | null>(orderId)
  return order ? <Lines key={order} orderId={order} onBack={orderId ? null : () => setOrder(null)} onClose={onClose} onMade={onMade} /> : <PickOrder onPick={setOrder} onClose={onClose} />
}

function PickOrder({ onPick, onClose }: { onPick: (orderId: string) => void; onClose: () => void }) {
  const narrow = useNarrow()
  const [typed, setTyped] = useState('')
  const [asked, setAsked] = useState('')
  useEffect(() => { const timer = window.setTimeout(() => setAsked(typed.trim()), 300); return () => window.clearTimeout(timer) }, [typed])
  const { data, error, reading, again } = useQuestion<Hit[]>(asked, async () => (asked.length < 3 ? { data: [], error: null, code: null, status: 200, body: null } : ordersWith(asked)))
  return (
    <AskWindow title="Make a return" about="For a buyer who wrote, phoned or came to the shop" busy={false} onClose={onClose} no="Cancel">
      <div className={s.ask}>
        <Field label="Order"><Input type="search" data-autofocus value={typed} leadingIcon={<Search size={14} aria-hidden />} placeholder="Order number, buyer or tracking" onChange={(e) => setTyped(e.target.value)} /></Field>
        {error ? <Reading error={error} again={again} /> : asked.length < 3 ? <p className={s.note}>Type at least three letters or numbers.</p> : !data || (reading && !data.length) ? <Reading error={null} again={again} lines={2} /> : data.length === 0 ? <EmptyState title="No order matches" description={`Nothing with “${asked}”.`} /> : (
          <div className={s.box}>
            {data.map((hit) => (
              <div key={hit.id} className={s.line}>
                <Thumbnail src={hit.image} alt="" size="lg" />
                <span className={s.grow}><NameLine name={hit.number} more={<ChannelMark channel={hit.channel} />} /><span className={s.sub}>{[hit.buyer, hit.words].filter(Boolean).join(' · ')}</span></span>
                <Button size="sm" touch={narrow} heldReason={hit.held} onClick={() => onPick(hit.id)}>Take this order</Button>
              </div>
            ))}
          </div>
        )}
      </div>
    </AskWindow>
  )
}

function Lines({ orderId, onBack, onClose, onMade }: { orderId: string; onBack: (() => void) | null; onClose: () => void; onMade: (returnId: string, here: boolean) => void }) {
  const told = useTold()
  const key = useCommandKey()
  const { busy, run } = usePress()
  const { data: order, error, again } = useQuestion<OrderWindowData>(orderId, () => get<OrderWindowData>(`/orders/${encodeURIComponent(orderId)}/window`))
  const [take, setTake] = useState<Record<string, number>>({})
  const [why, setWhy] = useState<ReasonId | null>(null)
  const [here, setHere] = useState(false)
  const [note, setNote] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  // One line: it is the one that comes back.
  useEffect(() => { if (order?.lines.length === 1) setTake({ [order.lines[0].id]: order.lines[0].quantity }) }, [order])
  const back = onBack && <Button heldReason={busy ? WAIT : null} onClick={onBack}><ArrowLeft size={13} aria-hidden /> Another order</Button>
  if (!order) return <AskWindow title="Make a return" busy={false} onClose={onClose} no="Cancel" main={back}><Reading error={error} again={again} /></AskWindow>
  const picked = order.lines.filter((line) => (take[line.id] ?? 0) > 0)
  const sum = picked.reduce<number | null>((n, line) => (n === null || line.amount === null || !line.quantity ? null : n + (line.amount / line.quantity) * take[line.id]), 0)
  const make = () => run(async () => {
    setProblem(null)
    const answer = await press<{ id: string }>(`${DESK}/from-order`, { orderId, items: picked.map((line) => ({ orderItemId: line.id, quantity: take[line.id] })), ...(why ? { reasonId: why } : {}), here, ...(note.trim() ? { note: note.trim() } : {}) }, key)
    if (!answer.data) { setProblem(answer.error); return }
    changedReturn(null, orderId)
    told.done(here ? 'The return is made. Check the goods now.' : 'The return is made. Nothing went to the buyer.')
    onMade(answer.data.id, here)
  })
  return (
    <AskWindow
      title="Make a return" about={<><ChannelMark channel={order.row.channel} market={order.row.market} /> {[order.row.number, order.row.buyer].filter(Boolean).join(' · ')}</>} busy={busy} onClose={onClose} no="Cancel"
      foot={<FootWords>{picked.length && sum !== null ? `${moneyWords(sum, order.row.total.currency)} to pay after the check` : 'Nothing goes to the buyer'}</FootWords>}
      main={<>{back}<Button variant="primary" heldReason={busy ? WAIT : order.actions.return.held ?? (picked.length ? null : 'Tick what comes back.')} onClick={() => void make()}><SteadyWords now={busy ? 'Making it…' : here ? 'Make it and check the goods' : 'Make the return'} all={['Make the return', 'Make it and check the goods', 'Making it…']} /></Button></>}
    >
      <div className={s.ask}>
        {problem && <Problem title="No return was made">{problem}</Problem>}
        {order.actions.return.held && <Banner tone="warning" title="Not possible now">{order.actions.return.held}</Banner>}
        <div className={s.box}>
          {order.lines.map((line) => (
            <div key={line.id} className={s.line}>
              <Checkbox checked={(take[line.id] ?? 0) > 0} onChange={() => setTake({ ...take, [line.id]: take[line.id] ? 0 : line.quantity })} aria-label={`${[line.name, line.colour, line.size && `size ${line.size}`].filter(Boolean).join(', ')} comes back`} />
              <Thumbnail src={line.image} alt="" size="lg" /><SizeTile size={line.size} />
              <span className={s.grow}><NameLine name={[line.name.split(',')[0], line.colour].filter(Boolean).join(' · ')} full={line.name} /><span className={s.sub}>{line.sku}</span></span>
              {line.quantity > 1 && <Select size="sm" aria-label={`How many of ${[line.name, line.colour, line.size && `size ${line.size}`].filter(Boolean).join(', ')} come back`} value={String(take[line.id] ?? 0)} onChange={(e) => setTake({ ...take, [line.id]: Number(e.target.value) })}>{Array.from({ length: line.quantity + 1 }, (_, n) => <option key={n} value={n}>{n === 0 ? 'None' : `${n} of ${line.quantity}`}</option>)}</Select>}
              <span className={s.money}>{moneyWords(line.amount, order.row.total.currency)}</span>
            </div>
          ))}
        </div>
        <div className={s.two}>
          <Field label="Why"><Listbox value={why ?? undefined} onChange={(v) => setWhy(v as ReasonId)} options={REASON_IDS.filter((id) => id !== 'none').map((id) => ({ value: id, label: REASONS[id] }))} placeholder="Pick a reason" ariaLabel="Why" searchable={false} width="100%" /></Field>
          <Field label="Note for the team" hint="The buyer never sees it"><Input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></Field>
        </div>
        <Checkbox checked={here} onChange={() => setHere(!here)} label="The goods are here already" />
      </div>
    </AskWindow>
  )
}
