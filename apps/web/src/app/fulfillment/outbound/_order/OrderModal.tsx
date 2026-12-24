'use client'

/**
 * Outbound v2 — the order window on every Outbound page (visual pass §9, Layout B; boards O07–O10, Owner yes 2026-12-14),
 * on the DS DetailModal (centred, 1160 × 880 px FIXED, so nothing jumps between tabs or rows; a full sheet on a phone).
 * `OrderModalHost` mounts it from `?order=&parcel=&section=`.
 *
 *   header   order number · "buyer · channel · total" (said ONCE) · fulfilment, Prime, Business, order tags
 *            Pack slip · ⋯ (Hold · Let it wait · Release · Mark delivered · Opens Orders in Nexus · Cancel the order…) · ▲ n of m ▼
 *   hero     the ONE next step on every tab (DS NextStepHero): one sentence, why, the DueCell bar of the ship-by, and ONE
 *            button (windowModel `heroOf`, from the API's blockers + nextAction). No footer: the hero is the one place.
 *   tabs     Overview · Parcels (n) · Customs · Activity (n), a ⚠ flag on a tab that holds a blocker; ←/→ between them,
 *            J / K walk the page's list
 *   states   O10 frame 7 reading: the hero spins "Reading…" (the row's ship-by kept), the body is a skeleton · frame 8
 *            "Could not read this order", the server's words and Try again in the hero (R-V1) · refusals as a banner
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, MoreHorizontal, Printer, RotateCw } from 'lucide-react'
import Link from '@/lib/workspaces/Link'
import { browserWorkspaceId, workspaceHref } from '@/lib/workspaces/paths'
import { getBackendUrl } from '@/lib/backend-url'
import { emitInvalidation, useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import { Banner, Menu, Modal, useNarrow, type MenuItemDef } from '@/design-system/components'
import { DueCell } from '@/design-system/components/DueCell'
import { NextStepHero } from '@/design-system/components/NextStepHero'
import { DetailModal } from '@/design-system/patterns'
import { Button, RadioCard, Skeleton, Tag } from '@/design-system/primitives'
import { fromRowWords, orderListRow, useOrderList } from '../_lib/orderList'
import { CHANNEL_LABEL } from '../_lib/outboundWords'
import { answerWords, readFailedTitle } from '../../_lib/readErrorWords'
import { cancelReasons, liveParcels, orderMenu, orderTabs, startTab, waitItem, type OrderTabId } from './orderModalModel'
import { refusalBanner, type RefusalBody } from './refusals'
import { CancelAnswer } from './CancelAnswer'
import { useCancelInfo } from './useCancelInfo'
import { ParcelsTab, PriceChangedModal, sendKeyed, useParcels, type Flash, type ParcelOrder } from './ParcelsTab'
import { OverviewTab } from './OverviewTab'
import { CustomsTab } from './CustomsTab'
import { ActivityTab } from './ActivityTab'
import type { OverviewOrder } from './overviewModel'
import { WaitModal } from './WaitModal'
import { moneyButtonHeld } from '../_ui/moneyButtonWords'
import { moneyWords } from '../../_lib/money'
import { crossLinkHref } from '../../_area/links'
import { dueOf, headerOf, heroOf, tabFlags, type Hero, type HeroAction, type WindowOrder } from './windowModel'
import styles from './orderModal.module.css'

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

type Read = { id: string; data: WindowOrder | null; status: number | null; words: string | null; retrying: boolean }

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
    <div className={styles.stack} aria-hidden="true">
      {card('20%', [['100%', 40], ['100%', 12]])}
      <div className={styles.grid}>
        <div className={styles.col}>{card('30%', [['100%', 56], ['100%', 56]])}</div>
        <div className={styles.col}>
          {card('40%', [['80%', 14], ['55%', 14], ['62%', 14]])}
          {card('30%', [['75%', 14], ['50%', 14]])}
        </div>
      </div>
    </div>
  )
}

export function OrderModal({ orderId, parcel, section, onGo, onSection, onClose }: OrderModalProps) {
  const list = useOrderList()
  const row = orderListRow(list, orderId)
  const narrow = useNarrow()
  const [read, setRead] = useState<Read | null>(null)
  const [flash, setFlash] = useState<Flash | null>(null)
  const [busy, setBusy] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [askCancel, setAskCancel] = useState(false)
  const [askWait, setAskWait] = useState(false)
  const [askAnswer, setAskAnswer] = useState(false)
  const [why, setWhy] = useState<string | null>(null)
  const [askAnyway, setAskAnyway] = useState<'create_anyway' | 'ship_what_we_have' | null>(null)
  const [editAddress, setEditAddress] = useState(0)
  const abort = useRef<AbortController | null>(null)
  const tab = startTab(section, parcel)

  const load = useCallback(async (quiet = false) => {
    abort.current?.abort()
    const ctrl = new AbortController()
    abort.current = ctrl
    if (!quiet) setRead((r) => (r && r.id === orderId ? { ...r, retrying: true } : null))
    try {
      const res = await fetch(api(`/fulfillment/outbound/orders/${encodeURIComponent(orderId)}`), { cache: 'no-store', signal: ctrl.signal })
      const json = await res.json().catch(() => null)
      const data = res.ok ? (json as WindowOrder) : null
      const words = res.ok ? null : answerWords(res.status, json)
      setRead((r) => (quiet && !data && r?.id === orderId && r.data ? r : { id: orderId, data, status: res.status, words, retrying: false }))
    } catch {
      if (ctrl.signal.aborted) return
      setRead((r) => (quiet && r?.id === orderId && r.data ? r : { id: orderId, data: null, status: null, words: 'Nexus did not answer.', retrying: false }))
    }
  }, [orderId])

  // A new order: forget the last one's banner, menu and asks, read it.
  useEffect(() => {
    setFlash(null)
    setMenuOpen(false)
    setAskCancel(false)
    setAskWait(false)
    setAskAnswer(false)
    setAskAnyway(null)
    void load()
    return () => abort.current?.abort()
  }, [load])
  useInvalidationChannel([...CHANGED], () => { void load(true) })

  const current = read && read.id === orderId ? read : null
  const data = current?.data ?? null
  // O10 frame 7: the first read of this order (also after J / K). Frame 8: it failed; Try again keeps the header.
  const loading = !current || (!data && !!current.retrying)
  const failed = !!current && !data && !current.retrying

  const channelName = data ? (CHANNEL_LABEL[data.channel] ?? data.channel) : undefined
  const cancelTold = useCancelInfo(askCancel ? orderId : null, channelName ?? 'the channel')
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
  const letWait = (reason: string, until: string) => run(async () => {
    const r = await post('/fulfillment/outbound/orders/snooze', { orderIds: [orderId], hold: true, reason, until })
    if (!r.ok) return refused(r.status, r.body)
    setAskWait(false)
    const skipped = r.body?.skipped?.[0]
    if (skipped) return { tone: 'warning', title: 'The parcel does not wait', desc: skipped.detail ?? 'Nothing was changed.' }
    return { tone: 'success', title: 'The parcel waits', desc: 'No label is printed until then. Release ends it earlier.' }
  })
  const endWait = () => run(async () => {
    const r = await post('/fulfillment/outbound/orders/release', { orderIds: [orderId] })
    if (!r.ok) return refused(r.status, r.body)
    return { tone: 'success', title: 'The parcel waits no longer', desc: 'It can ship now.' }
  })
  const shipAnyway = () => run(async () => {
    const r = await post('/fulfillment/outbound/orders/release', { orderIds: [orderId], shipAnyway: true })
    if (!r.ok) return refused(r.status, r.body)
    const skipped = r.body?.skipped?.[0]
    if (skipped) return { tone: 'warning', title: 'The order still stands still', desc: skipped.detail ?? 'Nothing was changed.' }
    return { tone: 'success', title: 'This order can ship', desc: 'The buyer stays blocked: their next order waits again.' }
  })
  const wake = () => run(async () => {
    const r = await post('/fulfillment/outbound/orders/wake', { orderIds: [orderId] })
    if (!r.ok) return refused(r.status, r.body)
    const skipped = r.body?.skipped?.[0]
    if (skipped) return { tone: 'warning', title: 'The order was not woken', desc: skipped.detail ?? 'Nothing was changed.' }
    return { tone: 'success', title: 'Order woken', desc: 'It is back in the Ship queue now.' }
  })
  const deliver = () => run(async () => {
    const r = await post(`/orders/${encodeURIComponent(orderId)}/mark-delivered`, { deliveredAt: new Date().toISOString() })
    if (!r.ok) return refused(r.status, r.body)
    return { tone: 'success', title: 'Order marked delivered', desc: 'Set by hand now; the channel\'s own delivery date never overwrites it.' }
  })
  const cancel = () => run(async () => {
    setAskCancel(false)
    const r = await post(`/orders/${encodeURIComponent(orderId)}/cancel`, { reason: cancelReasons(data?.channel ?? '').find((c) => c.id === why)?.words })
    if (!r.ok) return refused(r.status, r.body)
    // The channel has the cancel and answers later: the order stands here until then.
    if (r.status === 202) return { tone: 'info', title: `${channelName} has the cancel`, desc: r.body?.words ?? 'Do not ship it. Nexus reads the answer by itself.' }
    emitInvalidation({ type: 'shipment.deleted', meta: { orderId } })
    onClose()
    return null
  })
  const answerCancel = (cancelled: boolean) => run(async () => {
    const r = await post(`/orders/${encodeURIComponent(orderId)}/cancel/answer`, { cancelled })
    setAskAnswer(false)
    if (!r.ok) return refused(r.status, r.body)
    emitInvalidation({ type: 'shipment.deleted', meta: { orderId } })
    return cancelled
      ? { tone: 'success', title: 'The order is cancelled', desc: 'Its parcels are voided and the stock is back.' }
      : { tone: 'success', title: 'The order stands', desc: 'Its parcel may ship. You can cancel it once more.' }
  })

  const createShipment = () => void run(async () => {
    setAskAnyway(null)
    const r = await post('/fulfillment/shipments/bulk-create', { orderIds: [orderId] })
    const why = r.body?.errors?.[0]
    if (!r.ok || !r.body?.created) return refused(r.ok ? 409 : r.status, why ? { code: why.code, error: why.reason } : r.body)
    onSection('parcels')
    return { tone: 'success', title: 'Shipment created', desc: 'Pick and pack it, or buy the label now.' }
  })
  const shipWhatWeHave = () => void run(async () => {
    setAskAnyway(null)
    const r = await post(`/fulfillment/outbound/orders/${encodeURIComponent(orderId)}/ship-what-we-have`, {})
    if (!r.ok) return refused(r.status, r.body)
    onSection('parcels')
    return { tone: 'success', title: 'Part shipment created', desc: 'Parcel 1 holds what is in stock; the rest waits On hold for the stock.' }
  })
  const sendMissing = (ids: string[]) => void run(async () => {
    const r = await sendKeyed(`send-missing:${ids.join(',')}`, 'POST', '/fulfillment/outbound/tracking-uploads/send-missing', { shipmentIds: ids })
    if (!r.ok) return r.status == null
      ? { tone: 'warning', title: 'Not sure the tracking was queued', desc: 'The server did not say. Press again: it cannot be queued twice.', reload: true }
      : refused(r.status, r.body as RefusalBody | null)
    const queued = Number((r.body as { queued?: number } | null)?.queued ?? 0)
    const why = (r.body as { results?: Array<{ queued: boolean; reason?: string }> } | null)?.results?.find((x) => !x.queued)?.reason
    return queued
      ? { tone: 'success', title: `Tracking queued for ${channelName}`, desc: 'Nexus sends it in the next few minutes. Follow it in Tracking to channels.' }
      : { tone: 'warning', title: 'Nothing was queued', desc: why ?? 'Nexus found no tracking to send.' }
  })
  const markShipped = (ids: string[]) => void run(async () => {
    let done = 0
    for (const id of ids) {
      const r = await post(`/fulfillment/shipments/${encodeURIComponent(id)}/mark-shipped`, {})
      if (!r.ok) return done ? { ...refused(r.status, r.body), title: `${done} of ${ids.length} parcels marked shipped; then: ${refused(r.status, r.body).title}` } : refused(r.status, r.body)
      done += 1
    }
    return { tone: 'success', title: done > 1 ? `${done} parcels marked shipped` : 'Parcel marked shipped',
      desc: `Nexus sends the tracking to ${channelName ?? 'the channel'} in the next few minutes. Follow it in Tracking to channels.` }
  })

  const doHero = (a: HeroAction) => {
    switch (a.kind) {
      case 'create': return createShipment()
      case 'create_anyway': case 'ship_what_we_have': return setAskAnyway(a.kind)
      case 'release': return void holdOrRelease(false)
      case 'wake': return void wake()
      case 'end_wait': return void endWait()
      case 'ship_anyway': return void shipAnyway()
      case 'settle_cancel': return setAskAnswer(true)
      case 'deliver': return void deliver()
      case 'ship': return markShipped(a.ids)
      case 'send_missing': return sendMissing(a.shipmentIds)
      case 'tracking': onSection('parcels'); setFocusTrack(a.shipmentId); return
      case 'check_void': return onSection('parcels')
      case 'edit_address': onSection('overview'); setEditAddress((n) => n + 1); return
      case 'buy': {
        const p = (data as ParcelOrder | null)?.shipments.find((s) => s.id === a.shipmentId)
        if (p) parcelsCtl.buy(p, a.n)
        return
      }
      case 'link': return
    }
  }

  const now = Date.now()
  const hero: Hero | null = data ? heroOf(data, { now, channel: channelName ?? data.channel }) : null
  const due = data ? dueOf(data, now) : null
  const flags = tabFlags(data)
  const menu = data ? orderMenu(data) : null
  const parcels = data ? liveParcels(data) : []
  const ordersHref = crossLinkHref('order', orderId)
  const head = data ? headerOf(data) : null

  // The order number wraps whole on a phone (board O07OrderOverviewPhone), never "13-11902…": `.title`.
  const title: ReactNode = loading && !row ? <Skeleton width={220} height={18} /> : <span className={styles.title}>{data ? data.channelOrderId : (row?.ref ?? 'Order')}</span>
  const subtitle: ReactNode = data && head ? head.subtitle : loading ? (row?.who ?? <Skeleton width={300} height={12} />) : fromRowWords(list, row)
  const meta: ReactNode = head ? (
    <>{head.tags.map((t) => <Tag key={t.word} tone={t.tone}>{t.word}</Tag>)}</>
  ) : loading ? <><Skeleton width={48} height={20} radius={999} /><Skeleton width={56} height={20} radius={999} /></> : null

  const menuItems: MenuItemDef[] = []
  if (menu?.canHold) menuItems.push({ id: 'hold', label: 'Hold the order', onSelect: () => void holdOrRelease(true) })
  const waiting = data ? waitItem(data, new Date()) : null
  if (waiting) menuItems.push({ id: 'wait', label: 'Let the parcel wait…', ...(waiting.held ? { disabled: true, description: waiting.held } : {}), onSelect: () => setAskWait(true) })
  if (menu?.canRelease) menuItems.push({ id: 'release', label: 'Release the order', onSelect: () => void holdOrRelease(false) })
  if (menu?.canDeliver) menuItems.push({ id: 'deliver', label: 'Mark the order delivered', onSelect: () => void deliver() })
  menuItems.push({ id: 'orders', label: 'Opens Orders in Nexus', href: workspaceHref(browserWorkspaceId(), ordersHref) })
  if (data) {
    menuItems.push({ id: 'sep', separator: true })
    menuItems.push(menu?.cancelHeld
      ? { id: 'cancel', label: 'Cancel the order…', disabled: true, description: menu.cancelHeld }
      : { id: 'cancel', label: 'Cancel the order…', tone: 'danger', onSelect: () => { setWhy(null); setAskCancel(true) } })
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

  // The hero's ONE button. `buy` spends money: its price is part of its name (P1 §1b), held while the price is unknown.
  const a = hero?.action ?? null
  let button: ReactNode = null
  if (a && hero?.label) {
    if (a.kind === 'link') {
      button = a.external
        ? <Button variant="primary" touch={narrow} asChild><a href={a.href} target="_blank" rel="noopener noreferrer" title={a.title}>{hero.label}</a></Button>
        : <Button variant="primary" touch={narrow} asChild><Link href={a.href} title={a.title}>{hero.label}</Link></Button>
    } else if (a.kind === 'buy') {
      const p = (data as ParcelOrder | null)?.shipments.find((s) => s.id === a.shipmentId) ?? null
      const rate = p ? parcelsCtl.chosen(p) : null
      const price = rate ? { value: rate.rate.priceEur, currency: rate.rate.currencyCode ?? 'EUR' } : null
      const r = p ? parcelsCtl.rates[p.id] : undefined
      const held = r?.state === 'failed' ? `No rate: ${r.why}` : r?.state === 'read' && !r.rates.length ? 'No rate for this parcel: open Parcels to see why' : p ? parcelsCtl.heldFor(p.id) : null
      button = (
        <Button variant="primary" touch={narrow} onClick={() => doHero(a)} heldReason={busy ? 'Working…' : moneyButtonHeld(price, held)}>
          {`Buy label${price ? ` · ${moneyWords(price.value, price.currency)}` : ''}${a.of > 1 ? ` (parcel ${a.n})` : ''}`}
        </Button>
      )
    } else {
      button = <Button variant="primary" touch={narrow} onClick={() => doHero(a)} heldReason={busy ? 'Working…' : null}>{hero.label}</Button>
    }
  }

  const dueNode: ReactNode = due
    ? due.kind === 'bar'
      ? <DueCell variant="bar" value={{ due: due.due }} now={now} lateInHours labels={due.labels} title={due.title} />
      : <span title={due.title}>{due.words}</span>
    : null
  const rowDue: ReactNode = row?.shipBy ? <Tag tone={row.shipBy.tone}>{row.shipBy.label}</Tag> : null

  const lead = failed ? (
    <NextStepHero tone="danger" icon="alert" title={readFailedTitle('this order')}
      description={current?.status === 404
        ? 'Nexus has no order with this id. Close this window; the list drops it on the next refresh.'
        : `${current?.words ?? 'Nexus did not answer.'} Nothing was changed.`}
      action={current?.status === 404 ? undefined : <Button variant="primary" touch={narrow} onClick={() => void load()}><RotateCw size={14} aria-hidden /> Try again</Button>} />
  ) : loading || !hero ? (
    <NextStepHero loading due={rowDue ?? undefined} labels={{ reading: current?.retrying ? 'Reading the order again…' : 'Reading the order…' }} />
  ) : (
    <NextStepHero tone={hero.tone} icon={hero.icon} title={hero.title} description={hero.desc} due={dueNode ?? undefined} action={button ?? undefined} />
  )

  const position = useMemo(() => (place: number, total: number) => `${place} of ${total}${list ? ` · ${list.name}` : ''}`, [list])
  const nav = { ids: list ? list.rows.map((r) => r.id) : [], current: orderId, onGo, noun: 'order', offset: list?.offset, total: list?.total }

  const flagOf = (id: OrderTabId) => {
    const f = flags[id]
    return f ? <Tag tone={f.tone} className={styles.flag}><AlertTriangle size={12} aria-hidden />{f.word}</Tag> : undefined
  }
  const tabs = orderTabs(data).map((t) => ({ id: t.id, label: t.label, count: t.count, flag: flagOf(t.id) }))

  const body = failed ? (
    <p className={styles.note}>The window keeps what the list row knew. {row ? '' : 'Open the order in Orders if it keeps failing.'}</p>
  ) : loading ? <Loading /> : (
    <>
      {flash && (
        <Banner className={styles.flash} tone={flash.tone} title={flash.title} onDismiss={() => setFlash(null)}
          action={flash.reload ? <Button size="sm" onClick={() => { setFlash(null); void load() }}>Reload the order</Button> : undefined}>
          {flash.desc}
        </Banner>
      )}
      {tab === 'parcels' && data ? (
        <ParcelsTab order={data as unknown as ParcelOrder} channel={channelName ?? data.channel} ctl={parcelsCtl} run={run} busy={busy}
          onCreate={createShipment} createHeld={parcels.length ? 'The order already has a shipment' : null} window={data} />
      ) : tab === 'overview' && data ? (
        <OverviewTab order={data as unknown as OverviewOrder & { status: string }} window={data} channel={channelName ?? data.channel} heroAction={hero?.action ?? null}
          run={run} busy={busy} onAddressChanged={parcelsCtl.forget} editAddress={editAddress} />
      ) : tab === 'customs' && data ? (
        <CustomsTab order={data as unknown as ParcelOrder} />
      ) : tab === 'activity' && data ? (
        <ActivityTab order={data} window={data} channel={channelName ?? data.channel} run={run} busy={busy} />
      ) : null}
    </>
  )

  const anyway = data && askAnyway ? data.shortLines ?? [] : []
  return (
    <>
      <DetailModal
        open
        onClose={onClose}
        title={title}
        subtitle={subtitle}
        meta={meta}
        actions={actions}
        lead={lead}
        fixedHeight
        tabs={tabs}
        activeTab={tab}
        onTabChange={(id) => onSection(id as OrderTabId)}
        tabsLabel="Order sections"
        nav={nav}
        labels={{ position }}
      >
        {body}
      </DetailModal>
      <PriceChangedModal ctl={parcelsCtl} busy={busy} />
      {data && <CancelAnswer number={data.channelOrderId} channel={channelName ?? data.channel} open={askAnswer} busy={busy} onClose={() => setAskAnswer(false)} onAnswer={(cancelled) => void answerCancel(cancelled)} />}
      {data && askWait && <WaitModal order={data} open busy={busy} onClose={() => setAskWait(false)} onWait={(reason, until) => void letWait(reason, until)} />}
      {data && (
        <Modal open={askCancel} onClose={() => setAskCancel(false)} size="md" title={`Cancel order ${data.channelOrderId}?`}
          subtitle="This cannot be undone."
          footer={<>
            <Button data-autofocus onClick={() => setAskCancel(false)}>Keep the order</Button>
            <Button variant="danger" heldReason={busy ? 'Working…' : !why ? 'Choose why first' : null} onClick={() => void cancel()}>Cancel the order</Button>
          </>}>
          <Banner tone={!cancelTold || cancelTold.told ? 'info' : 'warning'} title={cancelTold?.title ?? `Reading whether ${channelName} is told…`}>{cancelTold?.words ?? ''}</Banner>
          <div className={styles.reasons} role="radiogroup" aria-label="Why do you cancel it?">
            <p className={styles.reasonsHead}>Why do you cancel it?</p>
            {cancelReasons(data.channel).map((c) => (
              <RadioCard key={c.id} name="cancel-why" checked={why === c.id} selected={why === c.id} onChange={() => setWhy(c.id)} title={c.title} description={c.note ?? undefined} />
            ))}
          </div>
          <ul className="nds-grid-confirm-list">
            <li>Its parcels are voided and cancelled, and the held stock goes back</li>
            <li>A shipped or partly shipped order cannot be cancelled: file a return</li>
          </ul>
        </Modal>
      )}
      {data && (
        <Modal open={!!askAnyway} onClose={() => setAskAnyway(null)} size="md"
          title={askAnyway === 'ship_what_we_have' ? 'Ship what is in stock now?' : 'Create the shipment although stock is short?'}
          subtitle={askAnyway === 'ship_what_we_have' ? 'Two parcels: one with what is in stock, one On hold for the rest.' : 'It goes to To pick now and waits there for the stock.'}
          footer={<>
            <Button data-autofocus onClick={() => setAskAnyway(null)}>Keep waiting</Button>
            <Button variant="primary" heldReason={busy ? 'Working…' : null} onClick={() => (askAnyway === 'ship_what_we_have' ? shipWhatWeHave() : createShipment())}>
              {askAnyway === 'ship_what_we_have' ? 'Ship what we have' : 'Create anyway'}
            </Button>
          </>}>
          <ul className="nds-grid-confirm-list">
            {anyway.map((l) => <li key={l.sku}>{l.reason === 'UNLINKED' ? `${l.sku}: no product linked, stock unknown` : `${l.sku}: ${l.have} of ${l.need} in stock, ${Math.max(0, l.need - l.have)} short`}</li>)}
            <li>The pickers see the short lines; nothing is bought or sent to {channelName}</li>
          </ul>
        </Modal>
      )}
    </>
  )
}
