'use client'

/**
 * ISR v2 RE-3 — the Replenishment window on every Replenishment page (boards R04 · R05 · R06 · R16Window), on the DS
 * DetailModal (centred; a full-screen sheet on a phone). `SkuWindowHost` mounts it from `?sku=&tab=`.
 *
 *   header   thumbnail · name · SKU, then the supply tag (L8 ladder), Buy / Make, FBA, the markets
 *            ⋯ (Open the product · Open in Stock · Copy the link) · ▲ "Suggestions · 2 of 47" ▼ · ✕ — no primary here
 *   tabs     Overview · Forecast · Channels (n) · Supplier (n) · History (n) · Supply story (n); [ ] between them, J / K
 *            walk the list
 *   X10      (FBA v3) the M card "Supply status" on Overview, the header tag and the last tab read lane F's supply status
 *            and story, live on `supply.status_changed`. The card has no button: the footer keeps the one primary.
 *   footer   live note + Dismiss… + Work order left · quantity (steps by the case pack) + "= 14 cases · €5,796" +
 *            supplier + the ONE primary "Order · 168" right: it opens the Order window (a made product: a work order at once).
 *            `windowStep`: a draft that holds too little → "Raise PO-2662 1 → 168"; nobody to buy from → "Set supplier";
 *            the drafts cover the need → "Open PO-2662", until a person types another quantity.
 *            On a phone: quantity row, then the primary full width (44 px); the secondary actions in ⋯.
 *   states   reading (skeleton words) · read failed (EmptyState + Try again) · Draft PO failed (the server's reason) ·
 *            already on a draft / 409 (one banner + "Load the new numbers") · not sure it was made (press again: same key)
 *
 * Reads: the page's row (`usePublishSkuList`) or, for a SKU outside the page's list, the suggestions read; the product's
 * forecast detail (live: PO, stock and inbound events + 30 s); supplier comparison; recommendation history.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertCircle, Copy, ExternalLink, Factory, Minus, MoreHorizontal, Plus, RotateCw, ShoppingCart, Undo2, Users, X } from 'lucide-react'
import Link from '@/lib/workspaces/Link'
import { browserWorkspaceId, workspaceHref } from '@/lib/workspaces/paths'
import { emitInvalidation } from '@/lib/sync/invalidation-channel'
import { getBackendUrl } from '@/lib/backend-url'
import { commandConflictMessage, commandKeyFor, forgetCommandKeys, sendCommand } from '@/lib/command-key'
import { Banner, EmptyState, Menu, Modal, Thumbnail, useNarrow, type MenuItemDef } from '@/design-system/components'
import { DetailModal, LiveNote } from '@/design-system/patterns'
import { Button, Input, Select, Skeleton, Tag } from '@/design-system/primitives'
import { SupplyLevelPill } from '@/design-system/viz/supply'
import { usePathname, useRouter, useSearchParams } from '@/lib/workspaces/navigation'
import { Hidden } from '../../../_shared/hidden/Hidden'
import { isHidden } from '../../../_shared/hidden/hiddenMoney'
import { useAreaLive } from '../../_area/live/useAreaLive'
import { SupplyStory } from '../../_area/supply/SupplyStory'
import { useSupplyStatus } from '../../_area/supply/useSupplyStatus'
import { windowHref } from '../../_area/window/windowParam'
import { useStoryCount } from '../../stock/_window/windowSupply'
import { crossLinkHref } from '../../_area/links'
import { useOrderWindow } from '../_buying/OrderDialog'
import { PO_PAGE, poHref } from '../_orders/ordersParams'
import { SKU_WINDOW, SKU_WINDOW_TABS, parseSkuTab, type SkuWindowTab } from '../_lib/replParams'
import { DISMISS_RULE, type RestoreAnswer } from '../_lib/dismissed'
import { createDraftPress, pressWhat } from './draftPress'
import { skuListRow, useSkuList } from './skuList'
import {
  askOf, bracketTab, casesWords, chosenSupplier, draftHeldReason, draftOutcome, euros, findRowBySku, listPosition, marketsWords, parseQuantity,
  noEuroWhy, outsideListWords, stepQuantity, suggestedOf, supplyLevelOf, unitCentsFor, windowRowFrom, windowStep, type DraftOutcome, type WindowRow,
} from './skuWindowModel'
import { useWindowRead, sendJson } from './useWindowRead'
import type { ComparisonBody, DetailBody, HistoryBody } from './windowTypes'
import { OverviewTab } from './OverviewTab'
import { ForecastTab } from './ForecastTab'
import { ChannelsTab } from './ChannelsTab'
import { SupplierTab } from './SupplierTab'
import { HistoryTab } from './HistoryTab'
import { SupplyStatusCard } from './SupplyStatusCard'
import styles from './skuWindow.module.css'

export interface SkuWindowProps {
  sku: string
  tab: string | null
  /** Another SKU (J / K, ▲ ▼): the host writes `?sku=`. */
  onGo: (sku: string) => void
  /** Another tab: the host writes `&tab=`. */
  onTab: (tab: SkuWindowTab) => void
  onClose: () => void
}

const R = '/api/fulfillment/replenishment'
const EVENTS = ['po.created', 'po.updated', 'po.transitioned', 'po.deleted', 'po.received', 'inbound.updated', 'inbound.received', 'stock.adjusted'] as const
const TAB_LABEL: Record<SkuWindowTab, string> = { overview: 'Overview', forecast: 'Forecast', channels: 'Channels', supplier: 'Supplier', history: 'History', supply: 'Supply story' }

interface Flash { tone: 'success' | 'warning' | 'danger'; title: string; desc: string }

export function SkuWindow({ sku, tab, onGo, onTab, onClose }: SkuWindowProps) {
  const narrow = useNarrow()
  const list = useSkuList()
  const listRow = skuListRow(list, sku)
  const pageRow = useMemo(() => windowRowFrom(listRow?.row), [listRow])

  // A SKU outside the page's list (another filter, a pasted link): read its row from the suggestions read.
  const own = useWindowRead<{ suggestions?: unknown[] }>(pageRow ? null : `${R}`)
  const ownRow = useMemo(() => (pageRow ? null : findRowBySku(own.data?.suggestions, sku)), [pageRow, own.data, sku])
  const row: WindowRow | null = pageRow ?? ownRow
  const productId = row?.productId ?? listRow?.productId ?? null

  const live = useAreaLive<DetailBody>({
    url: productId ? `${R}/${encodeURIComponent(productId)}/forecast-detail` : null,
    stream: 'po',
    invalidationTypes: [...EVENTS],
  })
  const detail = live.data && live.data.product?.id === productId ? live.data : null
  const comparison = useWindowRead<ComparisonBody>(productId ? `${R}/products/${encodeURIComponent(productId)}/supplier-comparison?urgency=${row?.urgency ?? 'MEDIUM'}` : null)
  const history = useWindowRead<HistoryBody>(productId ? `${R}/${encodeURIComponent(productId)}/history?limit=50` : null)
  const candidates = comparison.data?.candidates ?? null
  const supply = useSupplyStatus(productId)
  const refreshSupply = supply.refresh
  const storyCount = useStoryCount(productId, true)
  const pathname = usePathname()
  const router = useRouter()
  const search = useSearchParams()
  const storyHref = windowHref(SKU_WINDOW, `${pathname ?? ''}?${search?.toString() ?? ''}`, sku, undefined, 'supply')

  // ── footer state, fresh for each SKU ──
  const [qtyText, setQtyText] = useState('')
  const [edited, setEdited] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)
  const [outcome, setOutcome] = useState<DraftOutcome | null>(null)
  const [flash, setFlash] = useState<Flash | null>(null)
  const [busy, setBusy] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [askDismiss, setAskDismiss] = useState(false)
  const [reason, setReason] = useState('')
  const press = useRef(createDraftPress())
  useEffect(() => {
    setEdited(false); setPicked(null); setOutcome(null); setFlash(null); setBusy(false); setMenuOpen(false); setAskDismiss(false); setReason('')
    press.current = createDraftPress()
  }, [sku])
  const suggested = row ? suggestedOf(row) : 0
  const ask = row ? askOf(row) : 0
  useEffect(() => { if (!edited) setQtyText(row ? String(ask) : '') }, [row, ask, edited])

  const chosen = chosenSupplier(candidates, picked ?? row?.preferredSupplierId ?? null)
  const casePack = chosen?.casePack ?? null
  const qty = parseQuantity(qtyText)
  const unitCents = row ? unitCentsFor(chosen, row) : null
  const totalCents = qty != null && unitCents != null ? qty * unitCents : null
  const make = row?.isManufactured === true
  const recId = row?.recommendationId ?? detail?.recommendation?.id ?? null
  const done = outcome?.kind === 'made' || outcome?.kind === 'already'
  const supplierId = chosen?.supplierId ?? row?.preferredSupplierId ?? null
  const next = row ? windowStep(row, { supplierId, edited, qty }) : null
  const raisePoId = next?.kind === 'raise' ? next.raise.poId : null

  const reload = useCallback(() => {
    live.refresh(); comparison.reload(); history.reload(); refreshSupply()
    if (!pageRow) own.reload()
  }, [live, comparison, history, own, pageRow, refreshSupply])

  // What we buy goes through the ONE Order window; only a work order is made here at once.
  const order = useOrderWindow({ onDone: () => { emitInvalidation({ type: 'po.created', meta: { productId } }); setEdited(false); reload() }, onOpenOrder: (id) => router.push(id ? poHref(id) : `${PO_PAGE}?view=all`) })
  const openOrder = () => {
    if (!row || !productId || qty == null) return
    if (raisePoId) order.open({ ask: { orderIds: [raisePoId], quantities: { [productId]: qty } }, source: 'SUGGESTIONS' })
    else if (supplierId && supplierId !== row.preferredSupplierId) order.open({ ask: { forSupplier: { supplierId, lines: [{ sku: row.sku, quantity: qty }] } }, source: 'SUGGESTIONS' })
    else order.open({ ask: { productIds: [productId], quantities: { [productId]: qty } }, source: 'SUGGESTIONS' })
  }

  const draft = useCallback(async (kind: 'po' | 'wo') => {
    if (!row || !productId || qty == null) return
    const key = press.current.press(pressWhat({ kind, productId, supplierId: kind === 'po' ? supplierId : null, qty, raisePoId }))
    if (!key) return // the second click of a double click: the first one is still on its way
    setBusy(true)
    setFlash(null)
    const answer = kind === 'po'
      ? await sendJson('POST', `${R}/${encodeURIComponent(productId)}/draft-po`, {
        quantity: qty,
        supplierId: supplierId ?? undefined,
        recommendationId: recId ?? undefined,
        quantityOverride: qty !== ask ? qty : undefined,
        raisePoId: raisePoId ?? undefined,
      }, { 'Idempotency-Key': key })
      : await sendJson('POST', '/api/fulfillment/work-orders', {
        productId, quantity: qty, notes: 'Replenishment suggestion', recommendationId: recId ?? undefined,
      }, { 'Idempotency-Key': key })
    const out = draftOutcome(answer, { qty, totalCents, workOrder: kind === 'wo', productId })
    press.current.settle(out.kind === 'unknown' ? 'unknown' : out.kind === 'made' || out.kind === 'already' ? 'done' : 'refused')
    setOutcome(out)
    setBusy(false)
    if (out.kind === 'made' || out.kind === 'already') {
      emitInvalidation({ type: 'po.created', meta: { productId } })
      live.refresh(); history.reload(); refreshSupply()
    }
  }, [row, productId, qty, ask, supplierId, raisePoId, recId, totalCents, live, history, refreshSupply])

  const dismiss = useCallback(async () => {
    if (!recId) return
    setBusy(true)
    const r = await sendJson('POST', `${R}/recommendations/${encodeURIComponent(recId)}/dismiss`, { reason: reason.trim() || null })
    setBusy(false)
    setAskDismiss(false)
    if (r.status != null && r.status >= 200 && r.status < 300) {
      forgetCommandKeys(`repl-restore:${recId}`) // a kept key would replay the old "brought back"
      setFlash({ tone: 'success', title: 'Suggestion dismissed', desc: `It leaves To decide. ${DISMISS_RULE}` })
      emitInvalidation({ type: 'replenishment.suggestion_changed', id: productId ?? undefined, meta: { subtype: 'dismissed' } })
      reload()
    } else {
      const words = (r.body as { error?: string } | null)?.error
      setFlash({ tone: 'danger', title: 'Not dismissed', desc: `${words ?? (r.status == null ? 'Nexus did not answer.' : `Nexus answered ${r.status}.`)} Nothing was changed.` })
    }
  }, [recId, reason, reload, productId])

  const bringBack = useCallback(async () => {
    if (!recId) return
    setBusy(true)
    // One key per press, the same slot as the Suggestions page: a press again after no answer never runs it twice.
    const r = await sendCommand<RestoreAnswer>(commandKeyFor(`repl-restore:${recId}`), `${getBackendUrl()}/api/fulfillment/replenishment/recommendations/restore`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ recommendationIds: [recId] }),
    }).catch(() => null)
    setBusy(false)
    const b: RestoreAnswer = r?.body ?? {}
    if (r?.conflict) {
      setFlash({ tone: 'warning', title: 'Not brought back yet', desc: commandConflictMessage(r.conflict, 'bring back') })
    } else if (r?.response.ok && !b.failed?.length) {
      forgetCommandKeys(`repl-dismiss:${recId}`)
      setFlash({ tone: 'success', title: 'Suggestion brought back', desc: 'It is in To decide again.' })
      emitInvalidation({ type: 'replenishment.suggestion_changed', id: productId ?? undefined, meta: { subtype: 'restored' } })
      reload()
    } else {
      setFlash({ tone: 'danger', title: 'Not brought back', desc: `${b.error ?? (r == null ? 'Nexus did not answer.' : 'This suggestion changed first.')} Load the new numbers, then look again.` })
      reload()
    }
  }, [recId, reload, productId])

  // ── states ──
  const rowReading = !row && !pageRow && own.reading
  const rowFailed = !row && !!own.error && !own.reading
  const rowMissing = !row && !own.reading && !own.error && !!own.data
  const detailFailed = !!row && live.readFailed && !detail
  const loading = rowReading || (!!row && !detail && !live.readFailed)
  const active = parseSkuTab(tab)

  // [ ] move between the tabs (board R04 note); J / K and Esc are the DetailModal's.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return
      const t = e.target as HTMLElement | null
      const inField = !!t?.closest?.('input, textarea, select, [contenteditable="true"], [role="dialog"][aria-modal="true"] [role="menu"]')
      const next = bracketTab(SKU_WINDOW_TABS, active, e.key, inField)
      if (next) { e.preventDefault(); onTab(next) }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [active, onTab])

  // ── header ──
  const name = row?.name ?? detail?.product.name ?? sku
  const markets = marketsWords(detail?.channelCover ?? row?.channelCover)
  const fba = row?.fulfillmentMethod === 'FBA' || row?.fulfillmentMethod === 'BOTH'
  const title: ReactNode = (
    <span className={styles.ident}>
      <Thumbnail src={row?.thumbnailUrl ?? null} alt={name} size="lg" hoverPreview={false} />
      <span className={styles.identText}>
        <span className={styles.name}>{rowReading && !row ? <Skeleton width={220} height={18} /> : name}</span>
        <span className="nds-cell-sub"><span className="nds-cell-sku">{sku}</span></span>
      </span>
    </span>
  )
  const meta: ReactNode = row ? (
    <>
      <SupplyLevelPill level={supply.status?.level ?? supplyLevelOf(row)} title={supply.status?.rule} />
      <Tag tone="neutral">{make ? 'Make' : 'Buy'}</Tag>
      {fba && <Tag tone="neutral">FBA</Tag>}
      {markets && <span className={styles.small}>{markets}</span>}
    </>
  ) : null

  const productHref = productId ? workspaceHref(browserWorkspaceId(), crossLinkHref('product', productId)) : undefined
  const stockHref = workspaceHref(browserWorkspaceId(), crossLinkHref('stockProduct', sku))
  const menuItems: MenuItemDef[] = [
    { id: 'product', label: 'Open the product', icon: <ExternalLink size={14} aria-hidden />, href: productHref, disabled: !productHref },
    { id: 'stock', label: 'Open in Stock', icon: <ExternalLink size={14} aria-hidden />, href: stockHref },
    {
      id: 'copy', label: 'Copy the link', icon: <Copy size={14} aria-hidden />,
      onSelect: () => { void navigator.clipboard?.writeText(window.location.href).catch(() => undefined) },
    },
  ]
  const outside = outsideListWords(list?.name ?? null, !!list, !!listRow)
  const actions = (
    <>
      {outside && <span className={styles.small} title="The page's filter does not show this SKU, so ▲ ▼ cannot step from it">{outside}</span>}
    <Menu label={<MoreHorizontal size={16} aria-hidden />} items={menuItems} align="right" open={menuOpen} onOpenChange={setMenuOpen}
      triggerProps={{ className: 'nds-btn quiet sm', 'aria-label': 'More: Open the product, Open in Stock, Copy the link' }} />
    </>
  )

  const nav = list ? {
    ids: list.rows.map((r) => r.sku), current: listRow?.sku ?? sku, onGo, noun: 'suggestion', offset: list.offset, total: list.total,
  } : undefined

  // ── tabs ──
  const counts: Partial<Record<SkuWindowTab, number | null>> = {
    channels: (detail?.channelCover ?? row?.channelCover)?.filter((c) => c.channel !== 'SHARED_POOL').length ?? null,
    supplier: candidates ? candidates.length : null,
    history: history.data ? history.data.history.length : null,
    supply: storyCount,
  }
  const tabs = SKU_WINDOW_TABS.map((id) => ({ id, label: TAB_LABEL[id], count: counts[id] ?? undefined }))

  // ── footer ──
  const held = draftHeldReason(qty, { busy, reading: !row, done, nothingToOrder: ask === 0 }) ?? (next?.kind === 'raise' ? next.heldReason : null)
  const step = (dir: 1 | -1) => { setEdited(true); setQtyText(String(stepQuantity(qty ?? ask, casePack, dir))) }
  const caseWords = qty != null ? `${narrow ? '' : '= '}${casesWords(qty, casePack)} · ` : ''
  const qtyBox = (
    <div className={styles.qtyBox}>
      <Button touch={narrow} aria-label={casePack && casePack > 1 ? `One case (${casePack}) less` : 'One less'} onClick={() => step(-1)} heldReason={!row ? 'Reading…' : null}><Minus size={14} aria-hidden /></Button>
      <Input className={styles.qtyInput} fieldClassName={styles.qtyInput} touch={narrow} inputMode="numeric" aria-label="Units to order" value={qtyText} suffix="u"
        onChange={(e) => { setEdited(true); setQtyText(e.target.value) }} />
      <Button touch={narrow} aria-label={casePack && casePack > 1 ? `One case (${casePack}) more` : 'One more'} onClick={() => step(1)} heldReason={!row ? 'Reading…' : null}><Plus size={14} aria-hidden /></Button>
    </div>
  )
  const noEuro = totalCents == null ? noEuroWhy(chosen?.currencyCode ?? detail?.recommendation?.unitCostCurrency) : null
  const money = (
    <span className={styles.small}>{caseWords}
      {row && isHidden(row.unitCostCents) ? <Hidden /> : noEuro
        ? <b className={styles.strong} title={noEuro}>—<span className="nds-vh"> {noEuro}</span></b>
        : <b className={styles.strong}>{euros(totalCents)}</b>}
    </span>
  )
  const supplierSelect = !make && candidates && candidates.length > 0 ? (
    <Select className={styles.supplier} size="sm" touch={narrow} aria-label="Supplier" value={chosen?.supplierId ?? ''} onChange={(e) => setPicked(e.target.value)}>
      {candidates.map((c) => <option key={c.supplierId} value={c.supplierId}>{c.supplierName}{c.isCurrentlyPreferred ? ' · preferred' : ''}</option>)}
    </Select>
  ) : null
  const primaryLabel = next?.kind === 'raise' ? next.label : make ? `Work order · ${qty ?? '—'}` : `Order · ${qty ?? '—'}`
  const wide = narrow ? styles.wide : undefined
  const primary = next?.kind === 'open' ? (
    <Button variant="primary" touch={narrow} className={wide} asChild>
      <Link href={poHref(next.poId)}><ExternalLink size={14} aria-hidden /> Open {next.poNumber}</Link>
    </Button>
  ) : next?.kind === 'supplier' ? (
    // While the suppliers are read the button waits, so it never turns into another one under the finger.
    <Button variant="primary" touch={narrow} className={wide} heldReason={comparison.reading ? 'Reading the suppliers…' : active === 'supplier' ? 'Set the supplier on this tab' : null} onClick={() => onTab('supplier')}>
      <Users size={14} aria-hidden /> Set supplier
    </Button>
  ) : (
    <Button variant="primary" touch={narrow} className={wide} heldReason={held} onClick={() => (make ? void draft('wo') : openOrder())}>
      {make ? <Factory size={14} aria-hidden /> : <ShoppingCart size={14} aria-hidden />} {primaryLabel}
    </Button>
  )
  const dismissHeld = !recId ? 'No stored suggestion to dismiss' : busy ? 'Working…' : null
  const otherHeld = make ? 'This SKU is made in-house: a work order, not a PO' : 'This SKU is bought, not made in-house'
  const liveNote = <LiveNote updatedAt={live.updatedAt} live={live.live} failed={live.refreshFailed} reading={live.loading && !detail} />
  const madeHref = outcome && (outcome.kind === 'made' || outcome.kind === 'already') && outcome.poId && !('workOrder' in outcome && outcome.workOrder)
    ? poHref(outcome.poId) : null

  let footer: ReactNode
  if (rowFailed || rowMissing || detailFailed) {
    footer = undefined
  } else if (done && outcome) {
    const words = outcome.kind === 'made' && outcome.workOrder
      ? `Work order made · ${qty ?? ''} units`
      : `In draft ${outcome.poNumber ?? 'PO'} · ${qty ?? ''} units`
    footer = (
      <div className={narrow ? styles.phoneFoot : styles.foot}>
        {!narrow && liveNote}
        <span className={`${styles.small} ${styles.grow}`}>{words}</span>
        {madeHref
          ? <Button variant="primary" touch={narrow} className={narrow ? styles.wide : undefined} asChild><Link href={madeHref}><ExternalLink size={14} aria-hidden /> Open {outcome.poNumber ?? 'the PO'}</Link></Button>
          : <Button variant="primary" touch={narrow} className={narrow ? styles.wide : undefined} onClick={onClose}>Close</Button>}
      </div>
    )
  } else if (narrow) {
    const more: MenuItemDef[] = [
      row?.dismissed ? { id: 'bringBack', label: 'Bring back', disabled: !!dismissHeld, onSelect: () => void bringBack() } : { id: 'dismiss', label: 'Dismiss…', disabled: !!dismissHeld, description: dismissHeld ?? undefined, onSelect: () => setAskDismiss(true) },
      make
        ? { id: 'po', label: 'Order', disabled: true, description: otherHeld }
        : { id: 'wo', label: 'Work order', disabled: true, description: otherHeld },
      ...(!make && candidates && candidates.length > 1 ? [{ id: 'sep', separator: true } as MenuItemDef, ...candidates.map((c) => ({
        id: `sup-${c.supplierId}`, label: `${c.supplierName}${c.isCurrentlyPreferred ? ' · preferred' : ''}`,
        onSelect: () => setPicked(c.supplierId),
      }))] : []),
    ]
    footer = (
      <div className={styles.phoneFoot}>
        <div className={styles.row}>
          {qtyBox}
          {money}
          <Menu label={<MoreHorizontal size={16} aria-hidden />} items={more} align="right" touch selectedId={chosen ? `sup-${chosen.supplierId}` : undefined}
            triggerProps={{ 'aria-label': 'More: Dismiss, Work order, supplier' }} />
        </div>
        {primary}
      </div>
    )
  } else {
    footer = (
      <div className={styles.foot}>
        {liveNote}
        {row?.dismissed
          ? <Button heldReason={dismissHeld} onClick={() => void bringBack()}><Undo2 size={14} aria-hidden /> Bring back</Button>
          : <Button heldReason={dismissHeld} onClick={() => setAskDismiss(true)}><X size={14} aria-hidden /> Dismiss…</Button>}
        <Button heldReason={otherHeld}>{make ? <><ShoppingCart size={14} aria-hidden /> Order</> : <><Factory size={14} aria-hidden /> Work order</>}</Button>
        <span className={styles.grow} />
        {qtyBox}
        {money}
        {supplierSelect}
        {primary}
      </div>
    )
  }

  // ── body ──
  const outcomeBanner = outcome && (outcome.kind === 'failed' || outcome.kind === 'conflict' || outcome.kind === 'unknown' || outcome.kind === 'already') ? (
    <Banner
      tone={outcome.kind === 'failed' ? 'danger' : 'warning'}
      title={outcome.kind === 'already' ? 'Someone changed this first' : outcome.title}
      onDismiss={() => setOutcome(null)}
      action={outcome.kind === 'failed' && outcome.supplierTab
        ? <Button size="sm" onClick={() => onTab('supplier')}>Supplier tab</Button>
        : outcome.kind === 'unknown' ? undefined
          : <Button size="sm" onClick={() => { setOutcome(outcome.kind === 'already' ? outcome : null); setEdited(false); reload() }}><RotateCw size={14} aria-hidden /> Load the new numbers</Button>}
    >
      {outcome.desc}
    </Banner>
  ) : null
  const flashBanner = flash ? <Banner tone={flash.tone} title={flash.title} onDismiss={() => setFlash(null)}>{flash.desc}</Banner> : null

  let body: ReactNode
  if (rowFailed || detailFailed) {
    body = (
      <EmptyState icon={<AlertCircle size={20} aria-hidden />} title="This suggestion could not be read"
        description={`${(rowFailed ? own.error : 'Nexus did not answer the detail read.') ?? ''} Nothing was changed.`.trim()}
        action={<Button variant="primary" touch={narrow} onClick={reload}><RotateCw size={14} aria-hidden /> Try again</Button>} />
    )
  } else if (rowMissing) {
    body = (
      <EmptyState icon={<AlertCircle size={20} aria-hidden />} title={`No suggestion for ${sku}`}
        description="Nexus has no product with this SKU in Replenishment now (a deleted product, or stock another business restocks). Close this window." />
    )
  } else if (!row || !productId) {
    body = null
  } else {
    const common = { row, detail, narrow }
    body = (
      <div className={styles.stack}>
        {outcomeBanner}
        {flashBanner}
        {active === 'overview' && (
          <OverviewTab {...common} qty={qty ?? suggested} casePack={casePack} moq={chosen?.moq ?? row.moq ?? null} outcome={outcome?.kind === 'made' ? outcome : null}
            supplyStatus={supply.status}
            supply={<SupplyStatusCard read={supply} locations={detail?.atp?.byLocation ?? row.byLocation ?? []} storyHref={storyHref} phone={narrow} />} />
        )}
        {active === 'forecast' && <ForecastTab {...common} />}
        {active === 'channels' && <ChannelsTab {...common} />}
        {active === 'supplier' && (
          <SupplierTab {...common} productId={productId} comparison={comparison} onChanged={() => { comparison.reload(); live.refresh(); if (!pageRow) own.reload() }} />
        )}
        {active === 'history' && <HistoryTab history={history} />}
        {active === 'supply' && <SupplyStory productId={productId} sku={row.sku} here="replenishment" layout={narrow ? 'phone' : 'auto'} />}
      </div>
    )
  }

  return (
    <>
      <DetailModal
        open
        onClose={onClose}
        title={title}
        meta={meta}
        actions={actions}
        tabs={tabs}
        activeTab={active}
        onTabChange={(id) => onTab(id as SkuWindowTab)}
        tabsLabel="Suggestion sections"
        nav={nav}
        loading={loading && !rowFailed && !detailFailed}
        labels={{ position: listPosition(list?.name), reading: 'Reading the suggestion…' }}
        footer={footer}
        fixedHeight
      >
        {body}
      </DetailModal>
      {order.window}
      <Modal open={askDismiss} onClose={() => setAskDismiss(false)} size="md" title={`Dismiss the suggestion for ${sku}?`}
        subtitle={`It leaves To decide. ${DISMISS_RULE} Nothing is ordered or changed in stock.`}
        footer={<>
          <Button data-autofocus onClick={() => setAskDismiss(false)}>Keep it</Button>
          <Button variant="primary" heldReason={busy ? 'Working…' : null} onClick={() => void dismiss()}>Dismiss</Button>
        </>}>
        <Input aria-label="Why (optional)" placeholder="Why (optional): discontinued, seasonal, ordered elsewhere…" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Modal>
    </>
  )
}
