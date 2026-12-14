'use client'

/**
 * Order detail — /orders/[id], Outbound v2 U18 (board O35OrderDetail). The order as Orders keeps it; shipping lives in
 * Outbound, so parcels are read-only here and "Open in Outbound" goes to the Outbound page of the order's stage
 * (`openInOutbound`: Label to buy, In transit, Tracking failed, …). The band is the Orders area's own (OrdersSubheader,
 * as on the list): panel toggle, crumbs "Orders › All orders › <no.>".
 *
 *   header  order number, channel · buyer · ordered, tags; Invoice · ⋯ (Contact buyer…, Request a review, Refund order,
 *           the channel's own page, Sync activity, Export JSON, Refresh, Move to Trash… / Restore from Trash) · Open in
 *           Outbound. Phone (DS useNarrow): Open in Outbound (the main action, as on a desktop and the board) + the ⋯
 *           menu (the invoice moves into it), 44 px targets.
 *   kept    everything of the old page except the three U18 removals (lead ruling): VAT per line, fee breakdown and
 *           payment method, FatturaPA XML, ship-by / deliver-by, buyer profile, note pin/delete, review request
 *           (#review), feedback, eBay messages, Shopify promotions, Amazon ship-by impact
 *   cards   _outbound/OrderDetailCards.tsx, NotesCard.tsx; words in _outbound/orderDetailOutbound.ts
 *
 * Reads: GET /api/orders/:id, /timeline, /financials; /api/fulfillment/routing-rules for the routing card's names.
 * Every write goes through sendCommand with one key per intent (commandKeyFor); the server honours it on every write of
 * this page (command-idempotency.ts: notes, buyer draft, request-review, SDI dispatch, issue invoice, trash, restore,
 * item VAT, note pin/unpin/delete). An unknown answer keeps the key, says "Not sure", and the page reads the order again
 * before anyone presses twice. A success forgets the kept key of the OPPOSITE intent on the same subject (Restore ↔
 * Trash, one item's VAT rates), so a later press of it is a new command, not a replay of an older "done".
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { AlertCircle, ArrowRight, FileText, MoreHorizontal, RotateCw } from 'lucide-react'
import Link from '@/lib/workspaces/Link'
import { Banner, EmptyState, Menu, Modal, useNarrow, type MenuItemDef } from '@/design-system/components'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { AreaFrame, PageHeader } from '@/design-system/patterns'
import { Breadcrumbs } from '@/design-system/patterns/shell'
import '@/design-system/styles/tokens.css'
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, forgetCommandKeys, sendCommand } from '@/lib/command-key'
import { browserWorkspaceId, workspaceHref } from '@/lib/workspaces/paths'
import { deepLinkForOrder } from '../_lib/deep-links'
import { ORDERS_TRASH_HREF, OrdersSubheader } from '../_components/OrdersSubheader'
import { needsPermission } from '../../fulfillment/outbound/_lib/heldWords'
import type { ShipTo } from '../../fulfillment/outbound/_shipto/shipToModel'
import { BuyerProfileDrawer } from './_outbound/BuyerProfileDrawer'
import { EbayMessagesCard, FeedbackCard, ReviewRequestCard, ShipByImpactCard, ShopifyPromotionsCard } from './_outbound/ChannelCards'
import { ContactBuyerModal } from './_outbound/ContactBuyerModal'
import { NotesCard } from './_outbound/NotesCard'
import {
  CustomerCard, FinancialsCard, InvoiceCard, ItemsCard, ParcelsCard, ReturnsCard, RoutingCard, ShipToCard, TagsCard, TimelineCard,
} from './_outbound/OrderDetailCards'
import {
  headerView, invoiceView, ISSUE_CONFIRM, issueAnswer, openInOutbound, reviewHeld, trashWords,
  type DetailOrder, type Financials, type RoutingNames, type TimelineEvent,
} from './_outbound/orderDetailOutbound'
import styles from './_outbound/orderDetail.module.css'

type Order = DetailOrder & { shipTo?: ShipTo | null }
type Flash = { tone: 'success' | 'info' | 'warning' | 'danger'; title: string; desc?: string }
type Answer = { ok: boolean; status: number; body: any; unknown: boolean }

const IN_TRASH = 'Restore the order from Trash first'
const api = (path: string) => `${getBackendUrl()}/api${path}`

/**
 * One keyed write; `unknown` = no answer, or one that leaves the outcome open (the key is kept for the retry). On a
 * success it forgets the slots named by `opposite` (name prefixes): see forgetCommandKeys.
 */
export async function keyed(intent: string, path: string, body: unknown, method = 'POST', opposite: string[] = []): Promise<Answer> {
  const slot = commandKeyFor(intent)
  try {
    const { response, body: answer } = await sendCommand<any>(slot, api(path), {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}),
    })
    if (response.ok) opposite.forEach(forgetCommandKeys)
    return { ok: response.ok, status: response.status, body: answer, unknown: slot.pending !== null }
  } catch {
    return { ok: false, status: 0, body: null, unknown: true }
  }
}

export default function OrderDetailClient({ id }: { id: string }) {
  const [order, setOrder] = useState<Order | null>(null)
  const [readStatus, setReadStatus] = useState<'reading' | 'read' | number>('reading')
  const [events, setEvents] = useState<TimelineEvent[]>([])
  const [timelineRead, setTimelineRead] = useState(true)
  const [financials, setFinancials] = useState<Financials | null>(null)
  const [names, setNames] = useState<RoutingNames>({ state: 'reading' })
  const [flash, setFlash] = useState<Flash | null>(null)
  const [modal, setModal] = useState<'contact' | 'trash' | 'issue' | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const seq = useRef(0)
  const shown = useRef(false)
  const [rereadFailed, setRereadFailed] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const narrow = useNarrow()
  const root = useRef<HTMLDivElement>(null)
  const enc = encodeURIComponent(id)

  /** Reads the order; the latest read wins. Once the page shows an order, a failed re-read keeps it and says so. */
  const load = useCallback(async () => {
    const mine = ++seq.current
    const failed = (status: number) => {
      if (mine !== seq.current) return
      if (shown.current) setRereadFailed(true)
      else setReadStatus(status)
    }
    try {
      const [oRes, tRes, fRes] = await Promise.all([
        fetch(api(`/orders/${enc}`), { cache: 'no-store' }),
        fetch(api(`/orders/${enc}/timeline`), { cache: 'no-store' }).catch(() => null),
        fetch(api(`/orders/${enc}/financials`), { cache: 'no-store' }).catch(() => null),
      ])
      if (!oRes.ok) { failed(oRes.status); return }
      const o = (await oRes.json()) as Order
      const evs = tRes?.ok ? (((await tRes.json().catch(() => ({}))).events ?? []) as TimelineEvent[]) : null
      const fin = fRes?.ok ? ((await fRes.json().catch(() => null)) as Financials | null) : null
      if (mine !== seq.current) return
      shown.current = true
      setOrder(o)
      setReadStatus('read')
      setRereadFailed(false)
      setTimelineRead(!!evs)
      if (evs) setEvents(evs)
      setFinancials(fin)
      if (o.routingDecisions?.length) {
        const rRes = await fetch(api('/fulfillment/routing-rules'), { cache: 'no-store' }).catch(() => null)
        const r = rRes?.ok ? await rRes.json().catch(() => null) : null
        if (mine !== seq.current) return
        setNames(r ? {
          state: 'read',
          rules: new Map((r.rules ?? []).map((x: { id: string; name: string }) => [x.id, x.name])),
          warehouses: new Map((r.warehouses ?? []).map((w: { id: string; code: string; name: string }) => [w.id, { code: w.code, name: w.name }])),
        } : { state: 'failed' })
      }
    } catch {
      failed(0)
    }
  }, [enc])
  useEffect(() => { void load() }, [load])

  /** One write: busy while it runs, its answer as the banner, then the order read again. */
  const run = async (step: () => Promise<Flash>) => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    try {
      setFlash(await step())
    } finally {
      busyRef.current = false
      setBusy(false)
      void load()
    }
  }
  const unsure = (what: string): Flash => ({ tone: 'warning', title: `Not sure if ${what}`, desc: 'The server did not answer. Nexus reads the order again: check it before you press again.' })
  const refused = (r: Answer, title: string): Flash => ({ tone: 'danger', title, desc: r.body?.error ?? `The server said ${r.status || 'nothing'}. Nothing was changed.` })

  const issueInvoice = () => void run(async () => {
    setModal(null)
    const r = await keyed(`order-invoice-issue:${id}`, '/orders/bulk-issue-invoices', { orderIds: [id] })
    if (r.unknown) return unsure('the invoice was issued')
    return r.ok ? issueAnswer(r.body) : refused(r, 'The invoice was not issued')
  })
  const sendSdi = () => void run(async () => {
    const r = await keyed(`order-sdi-dispatch:${id}`, `/orders/${enc}/fattura-pa/dispatch`, {})
    if (r.unknown) return unsure('the invoice went to SDI')
    if (!r.ok) return refused(r, 'Not sent to SDI')
    const status = r.body?.status
    return { tone: status === 'SENT' ? 'success' : 'info', title: status === 'SENT' ? 'Sent to SDI' : status === 'PENDING' ? 'Queued, not sent to SDI' : 'Not sent to SDI', desc: r.body?.message }
  })
  const requestReview = () => void run(async () => {
    const r = await keyed(`order-request-review:${id}`, `/orders/${enc}/request-review`, {})
    if (r.unknown) return unsure('the review request went out')
    if (!r.ok && r.body?.held) return { tone: 'info', title: 'Review request held', desc: r.body.error }
    if (!r.ok) return refused(r, 'No review request was sent')
    return { tone: r.body?.outcome === 'sent' ? 'success' : 'info', title: r.body?.outcome === 'sent' ? 'Review request sent' : 'Review request', desc: r.body?.words }
  })
  const trash = () => void run(async () => {
    setModal(null)
    const r = await keyed(`order-trash:${id}`, '/orders/bulk-soft-delete', { ids: [id] }, 'POST', [`order-restore:${id}`])
    if (r.unknown) return unsure('the order moved to Trash')
    return r.ok ? trashWords(order!).done : refused(r, 'The order was not moved to Trash')
  })
  const setVat = (itemId: string, rate: number | null) => void run(async () => {
    const r = await keyed(`order-item-vat:${id}:${itemId}:${rate ?? 'default'}`, `/orders/${enc}/items/${encodeURIComponent(itemId)}/vat`, { rate }, 'PATCH', [`order-item-vat:${id}:${itemId}:`])
    if (r.unknown) return unsure('the VAT rate changed')
    return r.ok ? { tone: 'success', title: `VAT set to ${rate ?? 'the default 22'}%` } : refused(r, 'The VAT rate was not changed')
  })
  const restore = () => void run(async () => {
    const r = await keyed(`order-restore:${id}`, '/orders/bulk-restore', { ids: [id] }, 'POST', [`order-trash:${id}`])
    if (r.unknown) return unsure('the order was restored')
    return r.ok ? { tone: 'success', title: 'Order restored', desc: 'It is back in every list.' } : refused(r, 'The order was not restored')
  })

  // Board O35: "Orders › All orders › <no.>" (an order in Trash: "› Trash ›").
  const inTrash = !!order?.deletedAt
  const crumbs = (
    <Breadcrumbs LinkComponent={Link} items={[
      { label: 'Orders', href: '/orders' },
      inTrash ? { label: 'Trash', href: ORDERS_TRASH_HREF } : { label: 'All orders', href: '/orders' },
      { label: order?.channelOrderId ?? 'Order', href: `/orders/${enc}`, current: true },
    ]} />
  )
  const band = (header: ReactNode) => <OrdersSubheader root={root} active={inTrash ? 'trash' : 'all'} header={header} />

  if (readStatus !== 'read' || !order) {
    const failed = readStatus !== 'reading'
    const description = readStatus === 404 ? 'Nexus has no order with this id in this business. Orders in Trash still open here, so it may belong to another business.'
      : readStatus === 403 ? needsPermission('View orders', 'open this order')
        : `The server did not answer${typeof readStatus === 'number' && readStatus ? ` (${readStatus})` : ''}. Nothing was changed. Try again.`
    return (
      <AreaFrame ref={root} phoneTouch subheader={band(<PageHeader eyebrow={crumbs} title={failed ? 'Order' : <Skeleton width={220} height={22} />} />)}>
        {failed ? (
          <EmptyState icon={<AlertCircle size={20} aria-hidden />} title={readStatus === 404 ? 'Order not found' : readStatus === 403 ? 'No permission' : 'Could not read this order'}
            description={description}
            action={readStatus === 404 || readStatus === 403 ? undefined : <Button size="sm" onClick={() => { setReadStatus('reading'); void load() }}><RotateCw size={14} aria-hidden /> Try again</Button>} />
        ) : <p className={styles.muted} role="status">Reading the order…</p>}
      </AreaFrame>
    )
  }

  const head = headerView(order, Date.now())
  const invoiceHref = api(`/orders/${enc}/invoice.html`)
  const held = reviewHeld(order)
  const working = busy ? 'Working…' : null
  const inv = invoiceView(order)
  const askIssue = () => setModal('issue')
  const ws = browserWorkspaceId()
  const channelLink = deepLinkForOrder({ channel: order.channel, marketplace: order.marketplace, channelOrderId: order.channelOrderId })
  const outbound = openInOutbound(order)
  const menuItems: MenuItemDef[] = [
    ...(narrow ? [{ id: 'invoice', label: inv.open, href: invoiceHref, target: '_blank' as const, description: 'Opens it in a new tab, ready to print or save as PDF' }] : []),
    order.deletedAt
      ? { id: 'contact', label: 'Contact buyer…', disabled: true, description: IN_TRASH }
      : { id: 'contact', label: 'Contact buyer…', onSelect: () => setModal('contact') },
    held
      ? { id: 'review', label: 'Request a review', disabled: true, description: held }
      : { id: 'review', label: 'Request a review', onSelect: requestReview },
    ...(inv.italy && !inv.issued ? [{ id: 'issue', label: 'Issue invoice…', onSelect: askIssue }] : []),
    { id: 'refund', label: 'Refund order', description: 'Refunds start from a return: see Returns below', onSelect: () => document.getElementById('returns')?.scrollIntoView({ block: 'start' }) },
    ...(channelLink ? [{ id: 'channel', label: channelLink.label, href: channelLink.url, target: '_blank' as const }] : []),
    { id: 'sync', label: 'Sync activity', href: workspaceHref(ws, `/sync-logs/api-calls?orderId=${enc}`) },
    { id: 'export', label: 'Export JSON', href: api(`/orders/${enc}/export.json`), target: '_blank' },
    { id: 'refresh', label: 'Refresh', onSelect: () => void load() },
    { id: 'sep', separator: true },
    order.deletedAt
      ? { id: 'restore', label: 'Restore from Trash', onSelect: restore }
      : { id: 'trash', label: 'Move to Trash…', tone: 'danger', onSelect: () => setModal('trash') },
  ]
  const words = trashWords(order)

  return (
    <AreaFrame ref={root} phoneTouch subheader={band(
      <PageHeader eyebrow={crumbs} title={head.title}
        subtitle={<>{head.sub}<span className={styles.meta}>{head.tags.map((t) => <Tag key={t.word} tone={t.tone}>{t.word}</Tag>)}</span></>}
        actions={<>
          {!narrow && <Button size="sm" asChild><a href={invoiceHref} target="_blank" rel="noopener noreferrer" title="Opens it in a new tab, ready to print or save as PDF"><FileText size={13} aria-hidden /> {inv.open}</a></Button>}
          <Menu label={<MoreHorizontal size={16} aria-hidden />} items={menuItems} align="right" open={menuOpen} onOpenChange={setMenuOpen} touch={narrow}
            triggerProps={{ 'aria-label': 'More actions for this order' }} />
          {outbound && <Button variant="primary" size="sm" touch={narrow} asChild><Link href={outbound.href} title={`Opens Outbound › ${outbound.where}`}><ArrowRight size={13} aria-hidden /> Open in Outbound</Link></Button>}
        </>} />
    )}>
      <div className={styles.page}>
        {order.deletedAt && (
          <Banner tone="warning" title="This order is in Trash" action={<Button size="sm" heldReason={working} onClick={restore}>Restore from Trash</Button>}>
            {words.banner}
          </Banner>
        )}
        {rereadFailed && (
          <Banner tone="warning" title="The order could not be read again" action={<Button size="sm" onClick={() => void load()}><RotateCw size={14} aria-hidden /> Try again</Button>}>
            What you see is the last read. Check it before you press anything again.
          </Banner>
        )}
        {flash && <Banner tone={flash.tone} title={flash.title} onDismiss={() => setFlash(null)}>{flash.desc}</Banner>}
        <div className={styles.grid}>
          <div className={styles.col}>
            <ItemsCard order={order} onVat={setVat} />
            <ParcelsCard order={order} />
            <RoutingCard order={order} names={names} />
            <TimelineCard events={events} read={timelineRead} />
            <NotesCard orderId={order.id} onAnswer={setFlash} />
            <ShipByImpactCard order={order} now={Date.now()} />
            <EbayMessagesCard order={order} />
            <ShopifyPromotionsCard order={order} />
          </div>
          <div className={styles.col}>
            <CustomerCard order={order} onContact={() => setModal('contact')} contactHeld={order.deletedAt ? IN_TRASH : null} onProfile={() => setProfileOpen(true)} />
            <ShipToCard shipTo={order.shipTo} order={order} />
            <InvoiceCard order={order} invoiceHref={invoiceHref} xmlHref={api(`/orders/${enc}/fattura-pa.xml`)} busy={busy} onIssue={askIssue} onSendSdi={sendSdi} />
            <FinancialsCard order={order} financials={financials} />
            <ReturnsCard order={order} />
            <TagsCard order={order} />
            <ReviewRequestCard order={order} />
            <FeedbackCard order={order} />
          </div>
        </div>
      </div>

      {profileOpen && order.customerEmail && (
        <BuyerProfileDrawer email={order.customerEmail} excludeOrderId={order.id} onClose={() => setProfileOpen(false)} />
      )}
      {modal === 'contact' && (
        <ContactBuyerModal order={order} onClose={() => setModal(null)} onSaved={(f) => { setModal(null); setFlash(f) }} />
      )}
      <Modal open={modal === 'issue'} onClose={() => setModal(null)} size="md" title={ISSUE_CONFIRM.title} subtitle={ISSUE_CONFIRM.sub}
        footer={<>
          <Button data-autofocus onClick={() => setModal(null)}>Cancel</Button>
          <Button variant="primary" heldReason={working} onClick={issueInvoice}>Issue invoice</Button>
        </>}>
        <p className={styles.note}>{ISSUE_CONFIRM.body}</p>
      </Modal>
      <Modal open={modal === 'trash'} onClose={() => setModal(null)} size="md" title={words.title} subtitle={words.sub}
        footer={<>
          <Button data-autofocus onClick={() => setModal(null)}>Keep it</Button>
          <Button variant="danger" heldReason={working} onClick={trash}>Move to Trash</Button>
        </>}>
        <p className={styles.note}>{words.body}</p>
      </Modal>
    </AreaFrame>
  )
}
