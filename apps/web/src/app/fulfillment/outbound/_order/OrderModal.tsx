'use client'

/**
 * Outbound v2 (U3, ov2/order-modal-frame) — the order popup on every Outbound page, boards O07–O10 on the DS
 * DetailModal (centred, 1160 px; a full-screen sheet on a phone). `OrderModalHost` mounts it from `?order=&parcel=&section=`.
 *
 *   header   order number · "buyer · channel · n units · total" · ship-by, state, fulfilment, Prime, Business tags
 *            Pack slip · More (Hold · Release · Mark delivered · Opens Orders in Nexus · Cancel the order…) · ▲ n of m ▼
 *   tabs     Overview · Parcels (n) · Customs · Activity (n) — ←/→ between them; J / K walk the page's list
 *   footer   Open in Orders · the ONE primary of the order's state (orderModalModel `orderState`)
 *   states   O10a skeleton while reading (tabs without counts, no primary) · O10b "Could not read this order" + Try again,
 *            the header keeps what the page's row knew · O10c refusals as a banner (refusals.ts)
 *
 * Parcels (ov2/order-parcels): ParcelsTab.tsx; the footer's "Buy label · €x" uses its rates and purchase (useParcels),
 * "Enter tracking" opens Parcels and focuses the parcel's tracking number. Overview (ov2/order-overview): OverviewTab.tsx.
 * Customs and Activity (ov2/order-customs-activity): CustomsTab.tsx, ActivityTab.tsx.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertCircle, MoreHorizontal, Printer, RotateCw } from 'lucide-react'
import Link from '@/lib/workspaces/Link'
import { browserWorkspaceId, workspaceHref } from '@/lib/workspaces/paths'
import { getBackendUrl } from '@/lib/backend-url'
import { emitInvalidation, useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import { Banner, EmptyState, Menu, Modal, type MenuItemDef } from '@/design-system/components'
import { DetailModal } from '@/design-system/patterns'
import { Button, Skeleton, Spinner, Tag } from '@/design-system/primitives'
import { OrderTags } from '../_ui/OrderTags'
import { fromRowWords, orderListRow, useOrderList } from '../_lib/orderList'
import { CHANNEL_LABEL } from '../_lib/outboundWords'
import {
  liveParcels, orderMenu, orderState, orderSubtitle, orderTabs, primaryWords, shipByTag, startTab,
  type OrderTabId, type OutboundOrder, type Primary,
} from './orderModalModel'
import { refusalBanner, type RefusalBody } from './refusals'
import { ParcelsTab, PriceChangedModal, useParcels, type Flash, type ParcelOrder } from './ParcelsTab'
import { OverviewTab } from './OverviewTab'
import { CustomsTab } from './CustomsTab'
import { ActivityTab } from './ActivityTab'
import type { OverviewOrder } from './overviewModel'
import { moneyButtonHeld } from '../_ui/moneyButtonWords'
import styles from './orderModal.module.css'
import { crossLinkHref } from '../_lib/outboundLinks'

export interface OrderModalProps {
  orderId: string
  parcel: string | null
  section: string | null
  /** Show another order (J / K, ▲ / ▼); the host writes the address. */
  onGo: (orderId: string) => void
  /** Another tab: the host writes `section`. */
  onSection: (tab: OrderTabId) => void
  onClose: () => void
}

type Read = { id: string; data: OutboundOrder | null; status: number | null; retrying: boolean }

const api = (path: string) => `${getBackendUrl()}/api${path}`
const CHANGED = ['shipment.created', 'shipment.updated', 'shipment.deleted', 'order.shipped'] as const

async function post(path: string, body: unknown): Promise<{ ok: boolean; status: number; body: any }> {
  const res = await fetch(api(path), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) })
  return { ok: res.ok, status: res.status, body: await res.json().catch(() => null) }
}

function Loading() {
  const card = (w: string, rows: Array<[string, number]>) => (
    <div className={`nds-card nds-card-body ${styles.skelCard}`}>
      <Skeleton width={w} height={16} />
      {rows.map(([width, height], i) => <Skeleton key={i} width={width} height={height} />)}
    </div>
  )
  return (
    <>
      <p className="nds-detail-loading" role="status"><Spinner size={14} />Reading the order…</p>
      <div className={`${styles.grid} ${styles.afterLine}`}>
        <div className={styles.col}>
          {card('30%', [['100%', 56], ['100%', 56]])}
          {card('24%', [['70%', 14], ['60%', 14], ['65%', 14]])}
        </div>
        <div className={styles.col}>
          {card('40%', [['80%', 14], ['55%', 14], ['62%', 14]])}
          {card('30%', [['75%', 14], ['50%', 14]])}
        </div>
      </div>
    </>
  )
}

export function OrderModal({ orderId, parcel, section, onGo, onSection, onClose }: OrderModalProps) {
  const list = useOrderList()
  const row = orderListRow(list, orderId)
  const [read, setRead] = useState<Read | null>(null)
  const [flash, setFlash] = useState<Flash | null>(null)
  const [busy, setBusy] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [askCancel, setAskCancel] = useState(false)
  const abort = useRef<AbortController | null>(null)
  const tab = startTab(section, parcel)

  const load = useCallback(async (quiet = false) => {
    abort.current?.abort()
    const ctrl = new AbortController()
    abort.current = ctrl
    if (!quiet) setRead((r) => (r && r.id === orderId ? { ...r, retrying: true } : null))
    try {
      const res = await fetch(api(`/fulfillment/outbound/orders/${encodeURIComponent(orderId)}`), { cache: 'no-store', signal: ctrl.signal })
      const data = res.ok ? ((await res.json()) as OutboundOrder) : null
      setRead((r) => (quiet && !data && r?.id === orderId && r.data ? r : { id: orderId, data, status: res.status, retrying: false }))
    } catch {
      if (ctrl.signal.aborted) return
      setRead((r) => (quiet && r?.id === orderId && r.data ? r : { id: orderId, data: null, status: null, retrying: false }))
    }
  }, [orderId])

  // A new order: forget the last one's banner and menu, read it.
  useEffect(() => {
    setFlash(null)
    setMenuOpen(false)
    setAskCancel(false)
    void load()
    return () => abort.current?.abort()
  }, [load])
  useInvalidationChannel([...CHANGED], () => { void load(true) })

  const current = read && read.id === orderId ? read : null
  const data = current?.data ?? null
  // O10a: the first read of this order (also after J / K). O10b: it failed; Try again keeps the header and says so.
  const loading = !current
  const failed = !!current && !data

  const channelName = data ? (CHANNEL_LABEL[data.channel] ?? data.channel) : undefined
  const run = useCallback(async (step: () => Promise<Flash | null>) => {
    setBusy(true)
    setMenuOpen(false)
    try {
      const out = await step()
      if (out) setFlash(out)
    } catch {
      setFlash({ tone: 'danger', title: 'The server did not answer', desc: 'It may or may not have happened: reload the order before trying again.', reload: true })
    } finally {
      setBusy(false)
      emitInvalidation({ type: 'shipment.updated', meta: { orderId } })
      void load(true)
    }
  }, [orderId, load])
  const refused = (status: number, body: RefusalBody | null): Flash => refusalBanner(status, body, { channel: channelName })
  const parcelsCtl = useParcels(data as ParcelOrder | null, run, channelName)
  // "Enter tracking": open Parcels, then focus the parcel's tracking number once its form is drawn.
  const [focusTrack, setFocusTrack] = useState<string | null>(null)
  useEffect(() => {
    if (!focusTrack || tab !== 'parcels') return
    let tries = 0
    const t = window.setInterval(() => {
      const el = document.getElementById(`tr-${focusTrack}-n`)
      tries += 1
      if (el || tries > 40) { window.clearInterval(t); setFocusTrack(null); el?.focus() }
    }, 50)
    return () => window.clearInterval(t)
  }, [focusTrack, tab])

  const holdOrRelease = (hold: boolean) => run(async () => {
    const r = await post(`/fulfillment/outbound/orders/${hold ? 'hold' : 'release'}`, { orderIds: [orderId] })
    if (!r.ok) return refused(r.status, r.body)
    const skipped = r.body?.skipped?.[0]
    if (skipped) return { tone: 'warning', title: hold ? 'The order was not held' : 'The order was not released', desc: skipped.detail ?? 'Nothing was changed.' }
    return hold
      ? { tone: 'warning', title: 'Order held', desc: 'It leaves Ready to ship and waits in On hold.' }
      : { tone: 'success', title: 'Order released', desc: 'Its parcels go back to Not packed: pack them again before the label.' }
  })
  const deliver = () => run(async () => {
    const r = await post(`/orders/${encodeURIComponent(orderId)}/mark-delivered`, { deliveredAt: new Date().toISOString() })
    if (!r.ok) return refused(r.status, r.body)
    return { tone: 'success', title: 'Order marked delivered', desc: 'Set by hand now; the channel\'s own delivery date never overwrites it.' }
  })
  const cancel = () => run(async () => {
    setAskCancel(false)
    const r = await post(`/orders/${encodeURIComponent(orderId)}/cancel`, {})
    if (!r.ok) return refused(r.status, r.body)
    emitInvalidation({ type: 'shipment.deleted', meta: { orderId } })
    onClose()
    return null
  })

  const createShipment = () => void run(async () => {
    const r = await post('/fulfillment/shipments/bulk-create', { orderIds: [orderId] })
    const why = r.body?.errors?.[0]
    if (!r.ok || !r.body?.created) return refused(r.ok ? 409 : r.status, why ? { code: why.code, error: why.reason } : r.body)
    onSection('parcels')
    return { tone: 'success', title: 'Shipment created', desc: 'Pick and pack it, or buy the label now.' }
  })

  const doPrimary = (p: Primary) => {
    if (p.kind === 'release') return void holdOrRelease(false)
    if (p.kind === 'deliver') return void deliver()
    if (p.kind === 'buy') {
      const parcel = (data as ParcelOrder | null)?.shipments.find((s) => s.id === p.shipmentId)
      if (parcel) parcelsCtl.buy(parcel, p.n)
      return
    }
    if (p.kind === 'tracking') { onSection('parcels'); setFocusTrack(p.shipmentId); return }
    if (p.kind === 'create') return createShipment()
    if (p.kind === 'ship') return void run(async () => {
      let done = 0
      for (const id of p.ids) {
        const r = await post(`/fulfillment/shipments/${encodeURIComponent(id)}/mark-shipped`, {})
        if (!r.ok) return done ? { ...refused(r.status, r.body), title: `${done} of ${p.ids.length} parcels marked shipped; then: ${refused(r.status, r.body).title}` } : refused(r.status, r.body)
        done += 1
      }
      return { tone: 'success', title: done > 1 ? `${done} parcels marked shipped` : 'Parcel marked shipped',
        desc: `Nexus sends the tracking to ${channelName ?? 'the channel'} in the next few minutes. Follow it in Tracking to channels.` }
    })
  }

  const state = data ? orderState(data) : null
  const menu = data ? orderMenu(data) : null
  const parcels = data ? liveParcels(data) : []
  const ordersHref = crossLinkHref('order', orderId)

  const shipBy = data ? shipByTag(data, Date.now()) : null
  // The order number wraps whole on a phone (board O07OrderOverviewPhone), never "13-11902…": `.title` (orderModal.module.css).
  const title: ReactNode = loading ? <Skeleton width={220} height={18} /> : <span className={styles.title}>{data ? data.channelOrderId : (row?.ref ?? 'Order')}</span>
  const subtitle: ReactNode = loading ? <Skeleton width={300} height={12} />
    : data ? orderSubtitle(data) : fromRowWords(list, row)
  const meta: ReactNode = loading ? (
    <><Skeleton width={64} height={20} radius={999} /><Skeleton width={80} height={20} radius={999} /><Skeleton width={48} height={20} radius={999} /></>
  ) : data && state ? (
    <>
      {shipBy && <Tag tone={shipBy.tone}>{shipBy.label}</Tag>}
      <Tag tone={state.tone}>{state.word}</Tag>
      <OrderTags channel={data.channel} market={data.marketplace} fulfilment={data.fulfilment} prime={!!data.isPrime} business={!!data.isBusinessOrder} hideChannel />
    </>
  ) : row?.shipBy ? <Tag tone={row.shipBy.tone}>{row.shipBy.label}</Tag> : null

  const menuItems: MenuItemDef[] = []
  if (menu?.canHold) menuItems.push({ id: 'hold', label: 'Hold the order', onSelect: () => void holdOrRelease(true) })
  if (menu?.canRelease) menuItems.push({ id: 'release', label: 'Release the order', onSelect: () => void holdOrRelease(false) })
  if (menu?.canDeliver) menuItems.push({ id: 'deliver', label: 'Mark the order delivered', onSelect: () => void deliver() })
  menuItems.push({ id: 'orders', label: 'Opens Orders in Nexus', href: workspaceHref(browserWorkspaceId(), ordersHref) })
  if (data) {
    menuItems.push({ id: 'sep', separator: true })
    menuItems.push(menu?.cancelHeld
      ? { id: 'cancel', label: 'Cancel the order…', disabled: true, description: menu.cancelHeld }
      : { id: 'cancel', label: 'Cancel the order…', tone: 'danger', onSelect: () => setAskCancel(true) })
  }
  const packSlipHeld = !data ? 'Reading the order…' : parcels.length ? null : 'No parcel yet: create a shipment first'
  const actions = (
    <>
      {packSlipHeld
        ? <Button size="sm" heldReason={packSlipHeld}><Printer size={14} aria-hidden /> Pack slip</Button>
        : <Button size="sm" asChild><a href={api(`/fulfillment/shipments/${encodeURIComponent(parcels[0].id)}/pack-slip.html`)} target="_blank" rel="noopener noreferrer"><Printer size={14} aria-hidden /> Pack slip</a></Button>}
      <Menu label={<MoreHorizontal size={16} aria-hidden />} items={menuItems} align="right" open={menuOpen} onOpenChange={setMenuOpen}
        triggerProps={{ className: 'nds-btn sm', 'aria-label': 'More actions for this order' }} />
    </>
  )

  const primary = state?.primary
  const buyParcel = primary?.kind === 'buy' ? (data as ParcelOrder | null)?.shipments.find((s) => s.id === primary.shipmentId) ?? null : null
  const buyRate = buyParcel ? parcelsCtl.chosen(buyParcel) : null
  const buyPrice = buyRate ? { value: buyRate.rate.priceEur, currency: buyRate.rate.currencyCode ?? 'EUR' } : null
  const buyRead = buyParcel ? parcelsCtl.rates[buyParcel.id] : undefined
  const buyHeld = buyRead?.state === 'failed' ? `No rate: ${buyRead.why}`
    : buyRead?.state === 'read' && !buyRead.rates.length ? 'No rate for this parcel: open Parcels to see why'
      : buyParcel ? parcelsCtl.heldFor(buyParcel.id) : null
  const footer = (
    <>
      <Button asChild><Link href={ordersHref} title="Opens Orders in Nexus">Open in Orders</Link></Button>
      {primary && primary.kind === 'buy' ? (
        <Button variant="primary" onClick={() => doPrimary(primary)} heldReason={busy ? 'Working…' : moneyButtonHeld(buyPrice, buyHeld)}>
          {primaryWords(primary, buyPrice)}
        </Button>
      ) : primary && (
        <Button variant="primary" onClick={() => doPrimary(primary)}
          heldReason={primary.kind === 'create' && primary.held ? primary.held : busy ? 'Working…' : null}>
          {primaryWords(primary)}
        </Button>
      )}
    </>
  )

  const position = useMemo(() => (place: number, total: number) => `${place} of ${total}${list ? ` · ${list.name}` : ''}`, [list])
  const nav = { ids: list ? list.rows.map((r) => r.id) : [], current: orderId, onGo, noun: 'order', offset: list?.offset, total: list?.total }

  const body = failed ? (
    current?.retrying ? (
      <p className="nds-detail-loading" role="status"><Spinner size={14} />Reading the order again…</p>
    ) : (
      <EmptyState icon={<AlertCircle size={20} aria-hidden />} title="Could not read this order"
        description={current?.status === 404
          ? 'Nexus has no order with this id. Close this window; the list drops it on the next refresh.'
          : `The server did not answer${current?.status ? ` (${current.status})` : ''}. Nothing was changed. Try again; if it keeps failing, open the order in Orders.`}
        action={current?.status === 404 ? undefined : <Button size="sm" onClick={() => void load()}><RotateCw size={14} aria-hidden /> Try again</Button>} />
    )
  ) : (
    <>
      {flash && (
        <Banner className={styles.flash} tone={flash.tone} title={flash.title} onDismiss={() => setFlash(null)}
          action={flash.reload ? <Button size="sm" onClick={() => { setFlash(null); void load() }}>Reload the order</Button> : undefined}>
          {flash.desc}
        </Banner>
      )}
      {tab === 'parcels' && data ? (
        <ParcelsTab order={data as ParcelOrder} channel={channelName ?? data.channel} ctl={parcelsCtl} run={run} busy={busy}
          onCreate={createShipment} createHeld={state?.primary?.kind === 'create' ? state.primary.held ?? null : 'The order already has a shipment'} />
      ) : tab === 'overview' && data && state ? (
        <OverviewTab order={data as unknown as OverviewOrder & { status: string }} channel={channelName ?? data.channel}
          state={{ word: state.word, tone: state.tone }} shipByTag={shipBy} run={run} busy={busy} onAddressChanged={parcelsCtl.forget} />
      ) : tab === 'customs' && data ? (
        <CustomsTab order={data as ParcelOrder} />
      ) : tab === 'activity' && data ? (
        <ActivityTab order={data} channel={channelName ?? data.channel} run={run} busy={busy} />
      ) : null}
    </>
  )

  return (
    <>
      <DetailModal
        open
        onClose={onClose}
        title={title}
        subtitle={subtitle}
        meta={meta}
        actions={actions}
        tabs={orderTabs(data).map((t) => ({ id: t.id, label: t.label, count: t.count }))}
        activeTab={tab}
        onTabChange={(id) => onSection(id as OrderTabId)}
        tabsLabel="Order sections"
        nav={nav}
        loading={loading}
        loadingBody={<Loading />}
        footer={loading || failed ? <Button asChild><Link href={ordersHref} title="Opens Orders in Nexus">Open in Orders</Link></Button> : footer}
        labels={{ position }}
      >
        {body}
      </DetailModal>
      <PriceChangedModal ctl={parcelsCtl} busy={busy} />
      {data && (
        <Modal open={askCancel} onClose={() => setAskCancel(false)} size="md" title={`Cancel order ${data.channelOrderId}?`}
          subtitle={`Nexus cancels it now; ${channelName} is told only when its cancel switch is on.`}
          footer={<>
            <Button data-autofocus onClick={() => setAskCancel(false)}>Keep the order</Button>
            <Button variant="danger" heldReason={busy ? 'Working…' : null} onClick={() => void cancel()}>Cancel the order</Button>
          </>}>
          <ul className="nds-grid-confirm-list">
            <li>Its parcels are voided and cancelled, and the held stock goes back</li>
            <li>Switch on: {channelName} cancels the order and refunds the buyer. Switch off: cancel it on {channelName} yourself</li>
            <li>A shipped or partly shipped order cannot be cancelled: file a return</li>
          </ul>
        </Modal>
      )}
    </>
  )
}
