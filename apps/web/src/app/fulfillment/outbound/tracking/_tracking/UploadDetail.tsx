'use client'

/**
 * Outbound › Tracking to channels — one upload's detail (`?upload=<id>`, board O24bTrackingDetail): the DS DetailModal,
 * centred on a desktop and a full-screen sheet on a phone. Everything but the last tab comes from the row the list already read.
 *
 *   header  "Tracking upload · <order>" · channel + carrier · status / fulfilment / Etsy tags
 *           Send another carrier name (a failed or stopped upload; CarrierNameModal) · Open the order · ▲ n of N ▼ (K / J) · Close
 *   tabs    Overview (last error, stopped, Etsy notices · Upload · Parcel · the backoff sentence) · Items · Request and
 *           answer (what the channel is told and what it answered, read when the tab opens; never a key or the buyer)
 *   footer  Close · Retry (a failed or stopped upload; the list's confirm and `sendCommand`)
 */
import { useEffect, useState } from 'react'
import { Pencil, RotateCcw } from 'lucide-react'
import { Banner, Card, KeyValue, Thumbnail } from '@/design-system/components'
import { DetailModal, type DetailNav } from '@/design-system/patterns'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { fulfilmentTitle } from '../../_lib/outboundWords'
import { answerRows, readAnswer, sentRows, tryWords, type AnswerRead, type TrackingAnswer } from './trackingAnswer'
import { DETAIL_TABS, ETSY_ONCE, type DetailTab, type UploadDetailView } from './trackingModel'
import s from './tracking.module.css'

export interface UploadDetailProps {
  open: boolean
  /** The upload's words; null while the list is read or when the upload is not in it. */
  view: UploadDetailView | null
  /** The list is still being read (the body says "Reading…"). */
  loading: boolean
  /** The upload is not in the list on screen (one sentence). */
  error: string | null
  tab: DetailTab
  onTab: (tab: DetailTab) => void
  nav: DetailNav
  /** The order popup's address for the upload's order; null when it has none. */
  orderHref: string | null
  onClose: () => void
  onRetry: () => void
  /** Another carrier name for this upload; it asks in its own window. */
  onFix: () => void
  /** Why Retry is held (no permission); null when it may be pressed. */
  heldReason: string | null
  /** The row's Details button: where the focus goes back to. */
  returnFocusTo: () => HTMLElement | null
}

function OrderButton({ href }: { href: string | null }) {
  return href
    ? <Button size="sm" asChild><Link href={href}>Open the order</Link></Button>
    : <Button size="sm" heldReason="This shipment has no order in Nexus">Open the order</Button>
}

function Overview({ v, orderHref }: { v: UploadDetailView; orderHref: string | null }) {
  return (
    <div className={s.detailBody}>
      {v.error && <Banner tone="danger" title={v.error.title}><span className={s.wrap}>{v.error.text}</span></Banner>}
      {v.stopped && <Banner tone="info" title={v.stopped.title}>{v.stopped.text}</Banner>}
      {v.etsy && (
        <Banner tone="warning" title="Etsy keeps the first tracking number it gets">
          A wrong number cannot be changed once it is sent. Check it before the upload goes.
        </Banner>
      )}
      <Card header="Upload">
        <KeyValue
          columns={3}
          items={[
            { label: 'Status', value: <Tag tone={v.status.tone}>{v.status.label}</Tag> },
            { label: 'Attempts', value: v.attempts },
            ...(v.sendingTo ? [{ label: v.sendingTo.label, value: <Tag tone={v.sendingTo.tone}>{v.sendingTo.value}</Tag> }] : []),
            { label: 'Last try', value: v.lastTry },
            { label: 'Next try', value: v.nextTry },
            { label: 'Channel accepted', value: v.accepted },
            { label: 'Queued', value: v.queued },
          ]}
        />
      </Card>
      <Card header="Parcel">
        <KeyValue
          columns={3}
          items={[
            {
              label: 'Order',
              value: orderHref ? <Link className="nds-cell-title-link" href={orderHref}>{v.orderNumber}</Link> : v.orderNumber,
              hint: v.orderHint,
            },
            { label: 'Carrier · service', value: v.carrier },
            { label: 'Tracking number', value: <span className={s.mono}>{v.tracking}</span> },
            { label: 'Shipped', value: v.shipped },
          ]}
        />
      </Card>
      <p className={s.note}>{v.backoff}</p>
    </div>
  )
}

function Items({ v }: { v: UploadDetailView }) {
  return (
    <Card header="In this parcel">
      {v.lines.length === 0 ? (
        <p className={s.note}>Nexus has no line for this parcel.</p>
      ) : (
        <ul className={s.dlines}>
          {v.lines.map((l, i) => (
            <li key={`${l.sku}-${i}`} className={s.dline}>
              <Thumbnail src={l.image} alt={l.heading} hoverPreview={false} />
              <div className={s.grow}>
                <div>{l.heading}</div>
                <div className={s.dlineSub}>
                  <span className="nds-cell-sku">{l.sku}</span> · {v.chmk}
                  {v.fulfilment && <> · <Tag tone="neutral" title={fulfilmentTitle(v.fulfilment)}>{v.fulfilment}</Tag></>}
                </div>
              </div>
              <div className={s.muted}>{l.qty}</div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

/** What the channel is told, what it answered, and each call to it that the ledger knows. */
export function AnswerCards({ a, channel, now }: { a: TrackingAnswer; channel: string; now: number }) {
  const values = (rows: Array<{ label: string; value: string }>) => rows.map((r) => ({ label: r.label, value: <span className={s.wrap}>{r.value}</span> }))
  return (
    <div className={s.detailBody}>
      <Card header={`What Nexus tells ${channel}`} description={a.status === 'SUCCESS' ? undefined : 'As the parcel stands now: each try reads it again'}><KeyValue columns={2} items={values(sentRows(a, channel, now))} /></Card>
      <Card header={`What ${channel} answered`}><KeyValue columns={2} items={values(answerRows(a, channel, now))} /></Card>
      {a.tries.length > 0 && <Card header={`Calls to ${channel} for this order`}><ul className={s.dlines}>{a.tries.map((t) => <li key={t.at} className={s.wrap}>{tryWords(t, now)}</li>)}</ul></Card>}
    </div>
  )
}

function Answer({ v }: { v: UploadDetailView }) {
  const [read, setRead] = useState<AnswerRead | null>(null)
  const [turn, setTurn] = useState(0)
  useEffect(() => {
    const c = new AbortController()
    setRead(null)
    readAnswer(v.id, c.signal).then(setRead, () => undefined)
    return () => c.abort()
  }, [v.id, turn])
  if (!read) return READING
  if ('error' in read) return <Banner tone="danger" title="The answer could not be read" action={<Button size="sm" onClick={() => setTurn((n) => n + 1)}>Try again</Button>}>{read.error}</Banner>
  return <AnswerCards a={read.data} channel={v.channelName} now={Date.now()} />
}

/** The room of the two cards while the upload is read: the window does not open low and then jump to its height. */
const READING = (
  <div className={s.detailBody}>
    <span className={s.muted} role="status">Reading…</span>
    <Skeleton height={184} radius={12} />
    <Skeleton height={136} radius={12} />
  </div>
)

export function UploadDetail({
  open, view, loading, error, tab, onTab, nav, orderHref, onClose, onRetry, onFix, heldReason, returnFocusTo,
}: UploadDetailProps) {
  const v = view
  return (
    <DetailModal
      open={open}
      onClose={onClose}
      title={v ? v.title : 'Tracking upload'}
      subtitle={v?.subtitle}
      meta={v ? (
        <>
          <Tag tone={v.status.tone}>{v.status.label}</Tag>
          {v.fulfilment && <Tag tone="neutral" title={fulfilmentTitle(v.fulfilment)}>{v.fulfilment}</Tag>}
          {v.etsy && <Tag tone="warning" title={ETSY_ONCE.tip}>{ETSY_ONCE.label}</Tag>}
        </>
      ) : loading ? <Skeleton width={72} height={18} radius={9} /> : undefined}
      actions={v ? (
        <>
          {v.canFix && (
            <Button size="sm" onClick={onFix} heldReason={heldReason}>
              <Pencil size={13} aria-hidden /> Send another carrier name
            </Button>
          )}
          <OrderButton href={orderHref} />
        </>
      ) : undefined}
      tabs={DETAIL_TABS.map((t) => ({ id: t.id, label: t.label }))}
      activeTab={tab}
      onTabChange={(id) => onTab(id as DetailTab)}
      tabsLabel="Upload sections"
      nav={nav}
      loading={loading}
      loadingBody={READING}
      error={error ?? undefined}
      footer={(
        <>
          <Button onClick={onClose}>Close</Button>
          {v?.canRetry && (
            <Button variant="primary" onClick={onRetry} heldReason={heldReason}>
              <RotateCcw size={13} aria-hidden /> Retry
            </Button>
          )}
        </>
      )}
      returnFocusTo={returnFocusTo}
    >
      {v && (tab === 'overview' ? <Overview v={v} orderHref={orderHref} /> : tab === 'items' ? <Items v={v} /> : <Answer key={v.id} v={v} />)}
    </DetailModal>
  )
}
