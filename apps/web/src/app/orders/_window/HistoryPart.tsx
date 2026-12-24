'use client'

/** The tab History: everything that happened, newest first; beside it the review request, the routing, and what a person does with the order itself. */
import { useCallback, useEffect, useState } from 'react'
import { Download, ExternalLink, Radio, Star, Trash2, Undo2 } from 'lucide-react'
import type { OrderWindowData, WindowEvent } from '@nexus/shared/orders'
import { Banner, Card, Disclosure, EmptyState, KeyValue, Timeline, useNarrow } from '@/design-system/components'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor } from '@/lib/command-key'
import { useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import Link from '@/lib/workspaces/Link'
import { orderOutboundHref } from '../../fulfillment/_area/links'
import { uploadRows } from '../../fulfillment/outbound/_order/windowModel'
import { get, send } from '../../messages/_lib/api'
import { boughtWords } from '../_lib/words'
import * as act from './acts'
import { deliveryFacts, ebayMessages, feedbackView, reviewCard, reviewHeld, routingView, shipByImpact } from './detail/orderDetail'
import { useDetail } from './useDetail'
import type { OrderActs } from './useOrderActs'
import { changedOrder, ORDER_CHANGED } from './useOrder'
import type { Shipping } from './useShipping'
import s from './orderWindow.module.css'

export function HistoryPart({ order, acts, shipping }: { order: OrderWindowData; acts: OrderActs; shipping: Shipping }) {
  const { row } = order
  const narrow = useNarrow()
  const detail = useDetail(row.id)
  const [read, setRead] = useState<{ events: WindowEvent[] | null; error: string | null }>({ events: null, error: null })
  const [busy, setBusy] = useState(false)
  const path = `/orders/${encodeURIComponent(row.id)}/history`
  const load = useCallback(async () => { const answer = await get<{ events: WindowEvent[] }>(path); setRead((old) => ({ events: answer.data?.events ?? old.events, error: answer.error })) }, [path])
  useEffect(() => { void load() }, [load])
  useInvalidationChannel([...ORDER_CHANGED], (event) => { const about = event.meta?.orderId; if (typeof about !== 'string' || about === row.id) void load() })

  const now = new Date()
  const more = detail.order
  const size = narrow ? 'md' as const : 'sm' as const
  const working = busy ? 'One moment…' : null
  const review = more && reviewCard(more)
  const feedback = more && feedbackView(more)
  const routing = more && routingView(more, detail.names)
  const impact = more && shipByImpact(more, now.getTime())
  const note = more && ebayMessages(more)?.note
  const uploads = shipping.data ? uploadRows(shipping.data, now.getTime(), row.channelName) : []
  const outbound = more && orderOutboundHref({ id: row.id, no: row.number }, more.outboundStage)
  const inTrash = !!more?.deletedAt

  const askReview = async () => {
    setBusy(true)
    const answer = await send<{ outcome?: string; words?: string }>('POST', `/orders/${encodeURIComponent(row.id)}/request-review`, {}, { key: commandKeyFor(`order-request-review:${row.id}`) })
    setBusy(false)
    if (answer.error !== null) acts.fail(answer.error)
    else acts.offer(answer.data.words ?? 'The buyer is asked for a review.')
    detail.again()
  }
  const trash = async (away: boolean) => {
    setBusy(true)
    const answer = await (away ? act.toTrash([row.id]) : act.fromTrash([row.id]))
    setBusy(false)
    if (answer.error !== null) { acts.fail(answer.error); return }
    acts.offer(away ? 'In the trash. It stays there until somebody deletes it for good.' : 'It is back in every list.', async () => { const back = await (away ? act.fromTrash([row.id]) : act.toTrash([row.id])); changedOrder(row.id); return back.error })
    changedOrder(row.id)
  }

  return (
    <div className={s.grid}>
      <div className={s.col}>
        <Card header="What happened" headingLevel={3}>
          {!read.events ? (read.error ? <Banner tone="danger" title="The history could not be read" action={<Button size="sm" onClick={() => void load()}>Try again</Button>}>{read.error}</Banner> : <Skeleton height={160} />)
            : read.events.length === 0 ? <EmptyState title="Nothing noted yet" />
              : <Timeline label="What happened" steps={read.events.map((event, i) => ({ key: `${event.at}${i}`, label: event.words, tone: event.tone, when: boughtWords(event.at, now), detail: [event.detail, event.who && `By ${event.who}`].filter(Boolean).join(' · ') || undefined }))} />}
        </Card>
      </div>
      <div className={s.col}>
        {review && more && (
          <Card header="Review" description={review.sub} headingLevel={3} headerAction={review.status ? <Tag tone="info">{review.status}</Tag> : undefined}>
            <p className={s.note}>{[review.sent, review.reason, review.note].filter(Boolean).join(' ')}</p>
            {feedback?.feedback && <p className={`${s.note} ${s.gap}`}><b>{feedback.feedback.kind}</b>{feedback.feedback.on && ` · ${feedback.feedback.on}`}: “{feedback.feedback.text}”</p>}
            {feedback?.words && <p className={`${s.note} ${s.gap}`}>{feedback.words}</p>}
            <div className={s.kvBtns}>
              <Button size={size} touch={narrow} heldReason={reviewHeld(more) ?? working} onClick={() => void askReview()}><Star size={13} aria-hidden />Ask for a review</Button>
              {feedback?.feedback && <Button size={size} touch={narrow} asChild><Link href={feedback.feedback.href}>Open it in Reviews</Link></Button>}
              {feedback?.link && <Button size={size} touch={narrow} asChild><a href={feedback.link.href} target="_blank" rel="noopener noreferrer">{feedback.link.words}<ExternalLink size={12} aria-hidden /></a></Button>}
            </div>
          </Card>
        )}
        {note && <Card header="The buyer wrote at the checkout" headingLevel={3}><p className={s.note}>“{note}”</p></Card>}
        {(uploads.length > 0 || impact || more) && (
          <Card header="Shipping" headingLevel={3} headerAction={impact ? <Tag tone={impact.tone}>{impact.word}</Tag> : undefined}>
            {more && <KeyValue columns={2} phoneColumns={2} labelCase="sentence" items={[...deliveryFacts(more), ...uploads.map((one) => ({ label: `Tracking to ${row.channelName}${uploads.length > 1 ? `, ${one.parcel.toLowerCase()}` : ''}`, value: <Tag tone={one.tone}>{one.word}</Tag>, hint: one.hint }))]} />}
            {impact && <p className={`${s.note} ${s.gap}`}>{impact.reason}.</p>}
            {routing && (
              <Disclosure summary={<>Why {routing.warehouse} ships it</>}>
                <KeyValue columns={2} phoneColumns={2} labelCase="sentence" items={[{ label: 'Rule', value: routing.rule }, { label: 'Decided', value: routing.decided }, { label: 'Points', value: routing.scores }, ...routing.breakdown.map((one) => ({ label: String(one.label), value: one.value }))]} />
              </Disclosure>
            )}
          </Card>
        )}
        <Card header="This order" headingLevel={3}>
          {detail.error && !more && <p className={s.note}>{detail.error}</p>}
          <div className={s.row}>
            {outbound && <Button size={size} touch={narrow} asChild><Link href={outbound}><ExternalLink size={13} aria-hidden />Open in Outbound</Link></Button>}
            <Button size={size} touch={narrow} asChild><Link href={`/channels/activity?kind=call&hours=720&orderId=${encodeURIComponent(row.id)}`}><Radio size={13} aria-hidden />Calls to {row.channelName}</Link></Button>
            <Button size={size} touch={narrow} asChild><a href={`${getBackendUrl()}/api/orders/${encodeURIComponent(row.id)}/export.json`} target="_blank" rel="noopener noreferrer"><Download size={13} aria-hidden />All data as a file</a></Button>
            {inTrash
              ? <Button size={size} touch={narrow} heldReason={working} onClick={() => void trash(false)}><Undo2 size={13} aria-hidden />Put back</Button>
              : <Button size={size} touch={narrow} heldReason={working ?? (more ? null : 'The order is read…')} onClick={() => void trash(true)}><Trash2 size={13} aria-hidden />Move to trash</Button>}
          </div>
        </Card>
      </div>
    </div>
  )
}
