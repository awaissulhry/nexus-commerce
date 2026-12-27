'use client'

/**
 * "Print 13 labels": one window from the press to the paper. A carrier only names a price for a parcel, so the missing parcels are made
 * first; the ones without a label go again when the window closes, and their orders stand in the Ship queue as before. It says the sum
 * and buys only after a yes: one parcel after the other, each with its own key, so a lost answer never buys twice
 * (the same purchase as Outbound › Shipments). An order that a person must look at first (the server's `askFirst`), or that nobody paid yet,
 * starts without its tick, with the reason in its row. What was bought, what was not and what nobody knows stand in the list then.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Printer } from 'lucide-react'
import { Banner, Modal, useNarrow } from '@/design-system/components'
import { Button, Checkbox, Skeleton, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { moneyWords } from '../../fulfillment/_lib/money'
import { outboundHref } from '../../fulfillment/outbound/_lib/outboundRoutes'
import { labelHref, openPaper } from '../../fulfillment/outbound/_lib/openPaper'
import { startsWithoutTick } from '../../fulfillment/outbound/_lib/askFirst'
import { AskWords } from '../../fulfillment/outbound/_ui/AskLine'
import { buyLabel, readRates } from '../../fulfillment/outbound/shipments/_ship/shipmentsApi'
import { buyAnswer, buyBody, carrierText, chunks, type BulkRate } from '../../fulfillment/outbound/shipments/_ship/shipmentsModel'
import { readUnrecorded, writeUnrecorded } from '../../fulfillment/outbound/shipments/_ship/unrecordedStore'
import { send } from '../../messages/_lib/api'
import { plural } from '../_lib/words'
import { changedOrder, readOrder } from './useOrder'
import { SteadyWords } from '../../_shared/steady-words/SteadyWords'
import s from './windows.module.css'

export interface LabelOrder { id: string; number: string; who: string | null }
type Rate = Extract<BulkRate, { priceEur: number }>
interface Line extends LabelOrder { parcel: string | null; /** The parcel was made here, to ask for its price. */ made: boolean; rate: Rate | null; why: string | null; state: 'READY' | 'NO' | 'BUYING' | 'BOUGHT' | 'NOT_BOUGHT' | 'NOT_SURE'; url: string | null }

const DONE_WORDS: Record<Exclude<Line['state'], 'READY' | 'NO' | 'BUYING'>, { words: string; tone: 'success' | 'danger' | 'warning' }> = { BOUGHT: { words: 'Bought', tone: 'success' }, NOT_BOUGHT: { words: 'Not bought', tone: 'danger' }, NOT_SURE: { words: 'Not sure', tone: 'warning' } }

/** The parcels of these orders: the ones that stand already, and a new one where there is none. */
async function parcelsOf(orders: readonly LabelOrder[]): Promise<Line[]> {
  const made = new Map<string, string>(), why = new Map<string, string>(), stood = new Set<string>()
  for (const part of chunks(orders, 200)) {
    const answer = await send<{ shipments?: Array<{ orderId: string; shipmentId: string }>; errors?: Array<{ orderId: string; reason: string }> }>('POST', '/fulfillment/shipments/bulk-create', { orderIds: part.map((o) => o.id) })
    for (const one of answer.data?.shipments ?? []) made.set(one.orderId, one.shipmentId)
    for (const one of answer.data?.errors ?? []) why.set(one.orderId, one.reason)
    if (answer.error) for (const one of part) why.set(one.id, answer.error)
  }
  // "Exists already" is no problem: its parcel waits for the label.
  await Promise.all(orders.filter((o) => !made.has(o.id) && /exists/.test(why.get(o.id) ?? '')).map(async (o) => {
    const parcel = (await readOrder(o.id)).data?.parcels.find((one) => !one.labelAt && !one.shippedAt && !one.heldReason)
    if (parcel) { made.set(o.id, parcel.id); stood.add(o.id) }
    else why.set(o.id, 'Its label is printed already, or the parcel is on hold')
  }))
  return orders.map((o) => ({ ...o, parcel: made.get(o.id) ?? null, made: made.has(o.id) && !stood.has(o.id), rate: null, why: made.has(o.id) ? null : why.get(o.id) ?? 'No parcel could be made', state: made.has(o.id) ? 'READY' : 'NO', url: null }))
}

export function LabelsWindow({ orders, onClose }: { orders: readonly LabelOrder[]; /** `done`: labels were bought, or nobody knows. "Not now" leaves the ticks of the list. */ onClose: (done: boolean) => void }) {
  const narrow = useNarrow()
  const [lines, setLines] = useState<Line[] | null>(null)
  const [out, setOut] = useState<ReadonlySet<string>>(new Set())
  const [phase, setPhase] = useState<'reading' | 'ask' | 'buying' | 'done'>('reading')
  const started = useRef(false)
  const start = useCallback(async () => {
    const made = await parcelsOf(orders)
    const ids = made.flatMap((line) => line.parcel ?? [])
    const rates = new Map<string, BulkRate>()
    for (const part of chunks(ids)) {
      const answer = await readRates(part)
      for (const id of part) rates.set(id, answer.body?.results?.find((one) => one.id === id) ?? { id, error: answer.ok ? 'No carrier offers a price for this parcel.' : answer.body?.error ?? 'The carriers did not answer.' })
    }
    const paidAlready = readUnrecorded()
    // Not paid yet, or a person must look at the order first: not ticked. A tick is the person's yes (paid at the door, or they looked).
    setOut(new Set(made.filter((line) => startsWithoutTick(line.parcel ? rates.get(line.parcel) : undefined)).map((line) => line.id)))
    setLines(made.map((line) => {
      if (line.parcel && paidAlready[line.parcel]) return { ...line, state: 'NO', why: 'A label was paid already, but not written down: settle it in the order first' }
      const rate = line.parcel ? rates.get(line.parcel) : undefined
      return !rate ? line : 'error' in rate ? { ...line, state: 'NO', why: rate.error } : { ...line, rate }
    }))
    setPhase('ask')
    changedOrder(null)
  }, [orders])
  useEffect(() => { if (started.current) return; started.current = true; void start() }, [start])

  const buyable = (lines ?? []).filter((line) => line.state === 'READY' && line.rate && !out.has(line.id))
  /** Nothing is ticked, but something can be: the reasons stand in the rows. */
  const canTick = !buyable.length && (lines ?? []).some((line) => line.state === 'READY' && line.rate)
  const total = buyable.reduce((sum, line) => sum + (line.rate?.priceEur ?? 0), 0)
  /** What the person said yes to: the title and the button count against it, not against what is left. */
  const [asked, setAsked] = useState({ labels: 0, sum: 0 })
  const buy = async () => {
    setAsked({ labels: buyable.length, sum: total })
    setPhase('buying')
    for (const line of buyable) {
      setLines((all) => all!.map((one) => (one.id === line.id ? { ...one, state: 'BUYING' } : one)))
      const got = await buyLabel(line.parcel!, buyBody(line.rate!))
      const answer = buyAnswer(got.status, got.body, line.number)
      if (answer.kind === 'notRecorded') writeUnrecorded({ ...readUnrecorded(), [line.parcel!]: { ref: line.number, orderId: line.id, key: got.key, body: got.sent } })
      setLines((all) => all!.map((one) => (one.id !== line.id ? one : answer.kind === 'bought' ? { ...one, state: 'BOUGHT', url: answer.labelUrl ? labelHref(line.parcel!) : null }
        : { ...one, state: answer.kind === 'refused' ? 'NOT_BOUGHT' : 'NOT_SURE', why: answer.reason })))
    }
    setPhase('done')
    changedOrder(null)
  }
  /** Nothing was bought for these: the parcel goes, and its order is in the Ship queue again. Nobody knows of one "not sure": it stays. */
  const close = () => {
    const over = (lines ?? []).filter((line) => line.made && line.parcel && line.state !== 'BOUGHT' && line.state !== 'NOT_SURE').map((line) => line.parcel!)
    const away = async (ids: string[]) => {
      const gone = await send('POST', '/fulfillment/shipments/bulk-soft-delete', { ids })
      changedOrder(null)
      // They lived for a minute and hold nothing: out of the trash too. Without the right for that they stay in it.
      if (gone.error === null) await send('POST', '/fulfillment/shipments/bulk-hard-delete', { ids })
    }
    for (const ids of chunks(over, 200)) void away(ids)
    onClose((lines ?? []).some((line) => line.state === 'BOUGHT' || line.state === 'NOT_SURE'))
  }
  const bought = (lines ?? []).filter((line) => line.state === 'BOUGHT')
  const handled = (lines ?? []).filter((line) => line.state in DONE_WORDS).length
  const cannot = (lines ?? []).filter((line) => line.state === 'NO').length
  /** One PDF with a label per page: fifty labels are one tab and one print. */
  const [blocked, setBlocked] = useState(false)
  const openAll = () => setBlocked(!openPaper(labelHref(bought.filter((line) => line.url).map((line) => line.parcel!))))

  const title = phase === 'done' ? `${plural(bought.length, 'label')} bought` : phase === 'reading' ? `Labels for ${plural(orders.length, 'order')}` : phase === 'buying' ? `Buying ${plural(asked.labels, 'label')} for ${moneyWords(asked.sum)}` : buyable.length ? `Print ${plural(buyable.length, 'label')} for ${moneyWords(total)}?` : canTick ? 'Tick the labels you want to print' : 'No label can be bought now'
  return (
    <Modal
      open onClose={() => { if (phase !== 'buying' && phase !== 'reading') close() }} size="lg" sheet title={title}
      subtitle={phase === 'reading' ? 'The carriers are asked for their prices. Nothing is bought yet.' : phase === 'ask' ? `The cheapest price that fits each parcel.${cannot ? ` ${plural(cannot, 'order')} cannot get one: the reason stands beside it.` : ''}` : phase === 'buying' ? 'One after the other. Keep this window open.' : bought.length ? 'They stand in Outbound too, under Label printed.' : 'Why stands beside each order.'}
      footer={phase === 'done' ? (
        <><Button asChild><Link href={outboundHref('shipments', { tab: 'label_printed' })}>See them in Outbound</Link></Button>{bought.some((line) => line.url) ? <Button variant="primary" onClick={openAll}><Printer size={14} aria-hidden />Open {plural(bought.length, 'label')}</Button> : <Button variant="primary" onClick={close}>Close</Button>}</>
      ) : (
        <><Button data-autofocus heldReason={phase === 'buying' ? 'The labels are bought now' : phase === 'reading' ? 'The prices are read…' : null} onClick={close}>Not now</Button>
          <Button variant="primary" heldReason={phase === 'reading' ? 'The prices are read…' : phase === 'buying' ? 'One moment…' : buyable.length ? null : canTick ? 'Tick an order first' : 'There is no label to buy'} onClick={() => void buy()}><SteadyWords now={phase === 'buying' ? `${Math.min(handled + 1, asked.labels)} of ${asked.labels}…` : buyable.length ? `Buy and print · ${moneyWords(total)}` : 'Buy and print'} all={[`Buy and print · ${moneyWords(asked.sum || total)}`]} /></Button></>
      )}
    >
      <div className={s.form}>
        {!lines ? <div className={s.choices} aria-busy="true">{orders.slice(0, 6).map((o) => <Skeleton key={o.id} height={36} />)}</div> : (
          <ul className={s.labels}>
            {lines.map((line) => (
              <li key={line.id} data-off={line.state === 'NO' || out.has(line.id) ? '' : undefined} data-tick={phase === 'ask' || phase === 'buying' ? '' : undefined}>
                {phase === 'ask' || phase === 'buying' ? <Checkbox label={<b>{line.number}</b>} checked={!!line.rate && !out.has(line.id)} disabled={phase === 'buying' || !line.rate} onChange={() => setOut((old) => { const next = new Set(old); if (next.has(line.id)) next.delete(line.id); else next.add(line.id); return next })} /> : <b>{line.number}</b>}
                <span className={s.note}>{[line.who, line.rate ? carrierText(line.rate.source, line.rate.serviceName) : null, line.rate?.notPaid && phase === 'ask' ? 'Not paid yet, says the channel. Tick it when it is paid on delivery, or when you know that the money came' : null, line.why].filter(Boolean).join(' · ')}{line.rate?.askFirst && <><br /><AskWords why={line.rate.askFirst} /></>}</span>
                <span>{line.state === 'BUYING' ? <Tag tone="info">Buying…</Tag> : line.state in DONE_WORDS ? <Tag tone={DONE_WORDS[line.state as keyof typeof DONE_WORDS].tone}>{DONE_WORDS[line.state as keyof typeof DONE_WORDS].words}</Tag> : null}</span>
                {line.url ? <Button size={narrow ? 'md' : 'xs'} touch={narrow} asChild><a href={line.url} target="_blank" rel="noopener noreferrer">Open the label</a></Button> : <b className={s.price}>{line.rate ? moneyWords(line.rate.priceEur) : ''}</b>}
              </li>
            ))}
          </ul>
        )}
        {blocked && <Banner tone="warning" title="The labels did not open">The browser blocked the new tab. Allow pop-ups for Nexus, or open each label in the list.</Banner>}
        {phase === 'done' && lines?.some((line) => line.state === 'NOT_SURE') && <Banner tone="warning" title="Of some labels nobody knows if they were bought">Look at the parcel in the order before you buy again. Nexus never buys the same one twice by itself.</Banner>}
      </div>
    </Modal>
  )
}
