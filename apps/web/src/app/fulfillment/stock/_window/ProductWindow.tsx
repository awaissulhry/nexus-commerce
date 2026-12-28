'use client'

/**
 * ISR v2 ST-4 — the Stock product window (boards S03, S03b, S03c, S03P, S03s) on the DS DetailModal, one window for
 * every Stock page (`ProductWindowHost` mounts it from `?product=<sku>&tab=`). It replaces the old right-hand drawer
 * (StockWorkspace 2376–3087): same reads and writes, the window pattern of Addendum 1.
 *
 *   header   thumbnail · title · "SKU · ASIN · bin" · FBM / FBA / Shared pool / ABC (read only, opens Replenishment)
 *            ⋯ More (product sheet, copy link, Matrix) · ▲ "3 of 22 · Overview" ▼ · ✕ (no primary action up here)
 *   hero     the ONE next step (recalled lot > push failed > only at Amazon > shared pool > reorder soon > nothing to do)
 *   tabs     Stock & bins · Reserved · Channels · Movements · Lots & serials · Cost; a parent: Sizes · Movements · Channels.
 *            ←/→ between tabs (DS Tabs); J / K and ▲▼ walk the list; `&tab=` in the address (reload keeps it)
 *   footer   "Updated 10:42 · live" left; Move · Reserve · Adjust (primary last) right — held with the reason when not allowed
 *   states   reading (skeleton) · read failed + Try again · not found (old link) · refresh failed banner · 409 banner with
 *            the server's sentence + "Load the new numbers" · view only (footer held, "Needs the Adjust stock permission")
 *
 * Live: read again every 30 s while visible, on focus, and on the stock/product invalidation events; a refresh that
 * fails keeps the numbers on screen under one warning banner.
 *
 * X06 (FBA v3): the M card "Supply status" on Stock & bins, the last tab "Supply story" (lane F's), and the hero reads
 * its words and button from the supply status's next step (`windowSupplyModel.windowHero`), so hero, M card and the
 * grid's Status cell never disagree. Live on `supply.status_changed` for this SKU.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { ArrowLeftRight, Box, Hand, MoreHorizontal, PackageX, RotateCw, SlidersHorizontal } from 'lucide-react'
import Link from '@/lib/workspaces/Link'
import { browserWorkspaceId, workspaceHref } from '@/lib/workspaces/paths'
import { useAuth } from '@/lib/auth/AuthProvider'
import { emitInvalidation, useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import { EmptyState, Menu, useNarrow, useToast, type MenuItemDef } from '@/design-system/components'
import { NextStepHero } from '@/design-system/components/NextStepHero'
import { DetailModal } from '@/design-system/patterns'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { ConflictBanner, RefreshFailedBanner } from '../../_ui/AreaStates'
import { readFailedTitle } from '../../_lib/readErrorWords'
import { clockWords } from '../../_lib/whenWords'
import { needsPermission } from '../../_lib/heldWords'
import { windowHref } from '../../_area/window/windowParam'
import { SKU_WINDOW } from '../../replenishment/_lib/replParams'
import { stockHref } from '../_lib/stockRoutes'
import { savedWords, staleWords } from '../_overview/countModel'
import { PRODUCT_WINDOW } from '../_lib/stockParams'
import { listRow, useProductList } from './productList'
import { readBins, readBundle, readIdentity, recomputeCost, resolveProduct, type Answer, type ProductIdentity } from './productWindowApi'
import {
  locationRows, startTab, subtitleOf, tagsOf, titleOf, variantWords, windowTabs, writesHeld, type LocationRow, type ProductBundle, type WindowTabId,
} from './productWindowModel'
import { SupplyStory } from '../../_area/supply/SupplyStory'
import { SupplyPhonePill } from '../../_area/supply/StockSupplyParts'
import { useStockSupply } from '../../_area/supply/useStockSupply'
import { useSupplyStatus } from '../../_area/supply/useSupplyStatus'
import { StockSupplyCard, useStoryCount } from './windowSupply'
import { sizeSupplies, sizeSupplyRows, windowHero } from './windowSupplyModel'
import { ChannelsTab, CostTab, LotsTab, MovementsTab, ReservedTab, SizesTab, StockTab } from './WindowTabs'
import { PushNowDialog } from '../_sync/PushNowDialog'
import { BinLabelsDialog } from '../_locations/BinLabels'
import type { BinToLabel } from '../_locations/binLabelsModel'
import { AdjustDialog, MoveDialog, ReleaseDialog, ReserveDialog, type AdjustResult } from './WindowDialogs'
import s from './productWindow.module.css'

export interface ProductWindowProps {
  sku: string
  tab: string | null
  onGo: (sku: string) => void
  onTab: (tab: WindowTabId) => void
  onClose: () => void
}

type Read =
  | { sku: string; state: 'reading' }
  | { sku: string; state: 'ok'; bundle: ProductBundle; parentId: string | null; at: number; refreshFailed: string | null }
  | { sku: string; state: 'notFound' }
  | { sku: string; state: 'failed'; words: string }

type Dialog =
  | { kind: 'adjust'; row: LocationRow | null }
  | { kind: 'move'; row: LocationRow | null }
  | { kind: 'reserve'; row: LocationRow | null }
  | { kind: 'release'; id: string; units: number }
  | { kind: 'labels' }
  | null

interface Conflict { title: string; line: string; retry: { locationId: string; typed: number; current: number | null; reasonId: string } | null }

const CHANGED = ['stock.adjusted', 'stock.transferred', 'inventory.stock_changed', 'product.updated', 'pim.changed', 'listing.updated', 'bulk-job.completed'] as const
const POLL_MS = 30_000
const STOCK_ROOT = '/fulfillment/stock'
/** The sizes' statuses have no filter in the address. */
const NO_FILTER = () => undefined

function Loading() {
  return (
    <div className={s.skel} aria-hidden="true">
      <Skeleton width="30%" height={16} />
      <Skeleton width="100%" height={120} />
      <div className={s.cols3}>
        <Skeleton width="100%" height={110} /><Skeleton width="100%" height={110} /><Skeleton width="100%" height={110} />
      </div>
    </div>
  )
}

/** Opened from the address there is no opener: the focus goes to the product's own link in the list behind. */
function rowLink(sku: string): HTMLElement | null {
  const links = document.querySelectorAll<HTMLAnchorElement>('main a[href*="product="]')
  return [...links].find((a) => !a.closest('[role="dialog"]') && new URL(a.href).searchParams.get('product') === sku) ?? null
}

const NO_ROWS: readonly LocationRow[] = []

/** The labels of the bins where the product lies, in every own warehouse. */
function ProductBinLabels({ productId, own, onClose }: { productId: string; own: readonly LocationRow[]; onClose: () => void }) {
  const [bins, setBins] = useState<BinToLabel[] | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  const places = own.map((r) => `${r.locationId}|${r.code}`).join('\n')
  useEffect(() => {
    const ctrl = new AbortController()
    setFailed(null)
    void Promise.all(places.split('\n').filter(Boolean).map(async (p) => {
      const [locationId, warehouse] = p.split('|') as [string, string]
      const list = await readBins(productId, locationId, ctrl.signal)
      if (!list) throw new Error('The server did not answer.')
      return list.map((b): BinToLabel => ({ id: b.binId, code: b.code, zone: b.zone, name: b.name, warehouse }))
    })).then((lists) => { if (!ctrl.signal.aborted) setBins(lists.flat()) })
      .catch((e: unknown) => { if (!ctrl.signal.aborted) setFailed(e instanceof Error ? e.message : 'The server did not answer.') })
    return () => ctrl.abort()
  }, [productId, places, tick])
  return <BinLabelsDialog title="Print bin labels" bins={bins} failed={failed} onRetry={() => setTick((t) => t + 1)} binsHref={stockHref('locations', { view: 'bins' })} onClose={onClose} />
}

export function ProductWindow({ sku, tab, onGo, onTab, onClose }: ProductWindowProps) {
  const list = useProductList()
  const row = listRow(list, sku)
  const narrow = useNarrow()
  const { toast } = useToast()
  const { status: authStatus, has } = useAuth()
  const [read, setRead] = useState<Read>({ sku, state: 'reading' })
  const [reading, setReading] = useState(false)
  const [dialog, setDialog] = useState<Dialog>(null)
  const [conflict, setConflict] = useState<Conflict | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [mainBin, setMainBin] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const abort = useRef<AbortController | null>(null)
  const idRef = useRef<{ sku: string; id: string; parentId: string | null } | null>(null)

  const hint = row ? { id: row.productId, parentId: row.parentId } : null
  const hintKey = hint ? `${hint.id}:${hint.parentId ?? ''}` : ''

  const load = useCallback(async (quiet = false) => {
    abort.current?.abort()
    const ctrl = new AbortController()
    abort.current = ctrl
    setReading(true)
    try {
      let id = idRef.current?.sku === sku ? idRef.current : null
      if (!id) {
        const r = await resolveProduct(sku, hint, ctrl.signal)
        if (ctrl.signal.aborted) return
        if (!r.ok || !r.body) {
          setRead((cur) => (quiet && cur.sku === sku && cur.state === 'ok')
            ? { ...cur, refreshFailed: r.words ?? 'The server did not answer.' }
            : r.status === 404 ? { sku, state: 'notFound' } : { sku, state: 'failed', words: r.words ?? 'The server did not answer.' })
          return
        }
        id = { sku, id: r.body.id, parentId: r.body.parentId }
        idRef.current = id
      }
      const a: Answer<ProductBundle> = await readBundle(id.id, ctrl.signal)
      if (ctrl.signal.aborted) return
      setNow(Date.now())
      if (a.ok && a.body) {
        setRead({ sku, state: 'ok', bundle: a.body, parentId: id.parentId, at: Date.now(), refreshFailed: null })
      } else {
        setRead((cur) => (cur.sku === sku && cur.state === 'ok' && a.status !== 404)
          ? { ...cur, refreshFailed: a.words ?? 'The server did not answer.' }
          : a.status === 404 ? { sku, state: 'notFound' } : { sku, state: 'failed', words: a.words ?? 'The server did not answer.' })
      }
    } catch {
      /* aborted: the window moved on */
    } finally {
      if (!ctrl.signal.aborted) setReading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sku, hintKey])

  // A new product: forget the last one's dialog, banner and bin, read it.
  useEffect(() => {
    idRef.current = null
    setRead({ sku, state: 'reading' })
    setDialog(null)
    setConflict(null)
    setMenuOpen(false)
    setMainBin(null)
    void load()
    return () => abort.current?.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sku])

  // Live: every 30 s while visible, and on focus.
  useEffect(() => {
    const tick = () => { if (document.visibilityState === 'visible') void load(true) }
    const t = window.setInterval(tick, POLL_MS)
    document.addEventListener('visibilitychange', tick)
    return () => { window.clearInterval(t); document.removeEventListener('visibilitychange', tick) }
  }, [load])
  useInvalidationChannel([...CHANGED], () => { void load(true) })

  const bundle = read.state === 'ok' ? read.bundle : null
  // The ASIN and the parent for the title come from the PIM product (one small read per product, not per poll).
  const productId = bundle?.product.id ?? null
  const [identity, setIdentity] = useState<{ id: string; v: ProductIdentity | null } | null>(null)
  useEffect(() => {
    if (!productId) return
    const ctrl = new AbortController()
    void readIdentity(productId, ctrl.signal).then((v) => { if (!ctrl.signal.aborted) setIdentity({ id: productId, v }) }).catch(() => {})
    return () => ctrl.abort()
  }, [productId])
  const ident = identity && identity.id === productId ? identity.v : null
  const isParent = bundle ? bundle.product.isParent : !!row?.isParent
  const active = startTab(tab, isParent)
  const view = useMemo(() => (bundle ? locationRows(bundle) : null), [bundle])

  // X06: the supply status of this SKU (a parent has none) and the story's count for its tab.
  const supplyOn = !!productId && !isParent
  const supply = useSupplyStatus(productId, { enabled: supplyOn })
  const storyCount = useStoryCount(productId, supplyOn)
  const refreshSupply = supply.refresh
  // A parent: every size's supply status, read as Overview reads its rows (D1: one meaning of each word).
  const sizesSupply = useMemo(() => (bundle?.product.isParent ? sizeSupplyRows(bundle) : []), [bundle])
  const { store: sizeStore } = useStockSupply({ rows: sizesSupply, query: '', navigate: NO_FILTER, enabled: sizesSupply.length > 0, stamp: read.state === 'ok' ? read.at : null, counts: false })
  useSyncExternalStore(sizeStore.subscribe, sizeStore.version, sizeStore.version)

  // The main bin for the header ("bin A-03-2"): the biggest bin of the first own warehouse.
  const firstOwn = view?.own[0] ?? null
  useEffect(() => {
    if (!bundle || !firstOwn || bundle.product.isParent) return
    const ctrl = new AbortController()
    void readBins(bundle.product.id, firstOwn.locationId, ctrl.signal).then((b) => {
      if (!ctrl.signal.aborted) setMainBin(b && b.length ? [...b].sort((x, y) => y.units - x.units)[0].code : null)
    }).catch(() => {})
    return () => ctrl.abort()
  }, [bundle?.product.id, firstOwn?.locationId]) // eslint-disable-line react-hooks/exhaustive-deps

  const permissionHeld = authStatus === 'loading' ? 'Checking your access…'
    : authStatus !== 'authed' || has('inventory.adjust') ? null : needsPermission('Adjust stock', 'change stock here')
  const held = writesHeld(bundle, permissionHeld)
  const pushHeld = permissionHeld ?? (authStatus !== 'authed' || has('listings.publish') ? null : needsPermission('Publish listings', 'send a stock number to a channel'))
  const [push, setPush] = useState<string[] | null>(null)

  const after = useCallback((words: string) => {
    toast(words, 'success')
    emitInvalidation({ type: 'stock.adjusted', meta: { sku } })
    void load(true)
    refreshSupply()
  }, [toast, load, sku, refreshSupply])

  const onAdjusted = (r: AdjustResult) => {
    setDialog(null)
    const a = r.answer
    if (a.kind === 'saved') { setConflict(null); after(savedWords(r.where, r.seen, r.typed, r.reasonId)); return }
    if (a.kind === 'stale') {
      const w = staleWords(r.where, r.seen, r.typed, a.current)
      setConflict({ title: a.sentence && a.sentence !== w.title ? `${w.title} ${a.sentence}` : w.title, line: w.line, retry: { locationId: r.locationId, typed: r.typed, current: a.current, reasonId: r.reasonId } })
    } else {
      setConflict({ title: a.sentence, line: a.kind === 'refused' ? 'Nothing was saved.' : '', retry: null })
    }
    void load(true)
  }
  const onWritten = (a: Answer<unknown>, words: string) => {
    setDialog(null)
    if (a.ok) { setConflict(null); after(words); return }
    setConflict({ title: a.words ?? 'The server refused it. Nothing was changed.', line: '', retry: null })
    void load(true)
  }

  // ── Links ──
  const ws = browserWorkspaceId()
  const masterId = bundle ? (read.state === 'ok' && read.parentId ? read.parentId : bundle.product.id) : null
  const replenishHref = windowHref(SKU_WINDOW, '/fulfillment/replenishment', sku)
  const syncHref = masterId ? `/fulfillment/stock/sync-control/product/${encodeURIComponent(masterId)}` : '/fulfillment/stock/sync-control'
  const matrixHref = masterId ? `/products/${encodeURIComponent(masterId)}/edit/studio?tab=matrix` : '/products'
  const recallHref = (id: string) => stockHref('lots', { view: 'recalls', recall: id })
  const sizeHref = (child: string) => windowHref(PRODUCT_WINDOW, STOCK_ROOT, child)
  const selfHref = windowHref(PRODUCT_WINDOW, STOCK_ROOT, sku, undefined, active)
  const storyHref = windowHref(PRODUCT_WINDOW, STOCK_ROOT, sku, undefined, 'supply')

  // ── Header ──
  const variant = bundle && !bundle.product.isParent
    ? variantWords(bundle.product.variantWords, bundle.product.sku, ident?.parentId ?? (read.state === 'ok' ? read.parentId : null)) : null
  const title: ReactNode = bundle ? titleOf(bundle.product.name, variant) : row?.title ?? (read.state === 'reading' ? <Skeleton width={260} height={18} /> : sku)
  const subtitle: ReactNode = bundle
    ? subtitleOf(ident?.amazonAsin && !bundle.product.amazonAsin ? { ...bundle, product: { ...bundle.product, amazonAsin: ident.amazonAsin } } : bundle, mainBin)
    // A link may carry the product's inside number; it is no SKU, so the head does not show it.
    : /^c[a-z0-9]{24}$/.test(sku) ? 'Reading the product…' : sku
  const tags = bundle ? tagsOf(bundle) : []
  const meta: ReactNode = bundle ? (
    <>
      {tags.map((t) => <Tag key={t} tone={t === 'FBA' ? 'warning' : t === 'Shared pool' ? 'info' : 'neutral'}>{t}</Tag>)}
      {bundle.product.abcClass && <Link href={replenishHref} title="ABC class, read only: set in Replenishment"><Tag tone="neutral">ABC {bundle.product.abcClass}</Tag></Link>}
    </>
  ) : null
  const thumb = (
    <span className={s.thumb} aria-hidden>
      {bundle?.product.thumbnailUrl ? <img src={bundle.product.thumbnailUrl} alt="" /> : <Box size={20} />}
    </span>
  )

  const menuItems: MenuItemDef[] = [
    { id: 'sheet', label: 'Open in the product sheet', href: workspaceHref(ws, bundle ? `/products/${encodeURIComponent(bundle.product.id)}/edit` : '/products'), disabled: !bundle },
    { id: 'copy', label: 'Copy link', onSelect: () => { void navigator.clipboard?.writeText(`${window.location.origin}${workspaceHref(ws, selfHref)}`).then(() => toast('Link copied', 'success')) } },
    { id: 'matrix', label: 'Open in the product’s Matrix', href: workspaceHref(ws, matrixHref), disabled: !bundle },
    { id: 'sep', separator: true },
    { id: 'label', label: 'Print bin labels…', disabled: !bundle || isParent, description: isParent ? 'A family lies in the bins of its sizes. Open a size.' : undefined, onSelect: () => setDialog({ kind: 'labels' }) },
  ]
  const actions = (
    <Menu label={<MoreHorizontal size={16} aria-hidden />} items={menuItems} align="right" open={menuOpen} onOpenChange={setMenuOpen}
      triggerProps={{ className: 'nds-btn sm', 'aria-label': 'More for this product' }} />
  )

  // ── Hero ──
  let lead: ReactNode = null
  if (read.state === 'reading') lead = <NextStepHero loading labels={{ reading: 'Reading the product…' }} />
  else if (bundle) {
    const h = windowHero(bundle, now, supply.status, sizeSupplies(bundle, sizesSupply, sizeStore.view))
    const fbaHref = stockHref('amazonFba')
    const act = h.action
    const button: ReactNode = h.supplyAction
      ? <Button variant="secondary" touch={narrow} asChild><Link href={h.supplyAction.href}>{h.supplyAction.label}</Link></Button>
      : !act ? undefined
      : act.kind === 'channels' ? <Button variant="primary" touch={narrow} onClick={() => onTab('channels')}>{h.actionLabel}</Button>
      : <Button variant={act.kind === 'recall' ? 'primary' : 'secondary'} touch={narrow} asChild>
          <Link href={act.kind === 'recall' ? recallHref(act.recallId) : act.kind === 'fba' ? fbaHref : replenishHref}>{h.actionLabel}</Link>
        </Button>
    lead = <NextStepHero tone={h.tone} icon={h.tone === 'danger' || h.tone === 'warning' ? 'alert' : h.id === 'none' || (h.id === 'supply' && h.tone === 'neutral') ? 'ok' : 'go'} title={h.title} description={h.desc} action={button} />
  }

  // ── Tabs ──
  const tabs = windowTabs(bundle, isParent, storyCount).map((t) => ({ id: t.id, label: t.label, count: t.count }))

  // ── Body ──
  let body: ReactNode
  if (read.state === 'reading') body = <Loading />
  else if (read.state === 'notFound') {
    body = (
      <EmptyState icon={<PackageX size={20} aria-hidden />} title="This product is no longer in stock records"
        description={`It may have been merged or removed. The link was ?product=${sku}.`}
        action={<Button onClick={onClose}>Back to the list</Button>} />
    )
  } else if (read.state === 'failed') {
    body = (
      <EmptyState icon={<RotateCw size={20} aria-hidden />} title={readFailedTitle('the product')}
        description={`${read.words} Nothing was changed.`}
        action={<Button onClick={() => void load()} heldReason={reading ? 'Reading…' : null}><RotateCw size={14} aria-hidden /> Try again</Button>} />
    )
  } else if (bundle) {
    const own = view?.own ?? []
    body = (
      <div className={s.stack}>
        {read.state === 'ok' && <RefreshFailedBanner thing="the product" error={read.refreshFailed} at={read.at} onRetry={() => void load()} reading={reading} />}
        {conflict && (
          <div className={s.stack}>
            <ConflictBanner sentence={conflict.title} onReload={() => { setConflict(null); void load() }} reading={reading} />
            {(conflict.line || conflict.retry) && (
              <div className={s.row}>
                {conflict.line && <span className={s.note}>{conflict.line}</span>}
                {conflict.retry && conflict.retry.current != null && !permissionHeld && (
                  <Button size="sm" onClick={() => setDialog({ kind: 'adjust', row: own.find((r) => r.locationId === conflict.retry!.locationId) ?? null })}>
                    Set {conflict.retry.typed} anyway
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
        {active === 'stock' && <StockTab bundle={bundle} phone={narrow} adjustHeld={held.adjust} moveHeld={held.move}
          onAdjust={(r) => setDialog({ kind: 'adjust', row: r })} onMove={(r) => setDialog({ kind: 'move', row: r })} replenishHref={replenishHref}
          supply={supplyOn && view ? <StockSupplyCard supply={supply} view={view} storyHref={storyHref} phone={narrow} /> : undefined} />}
        {active === 'reserved' && <ReservedTab bundle={bundle} now={now} phone={narrow} reserveHeld={held.reserve}
          onNew={() => setDialog({ kind: 'reserve', row: null })} onRelease={(id, units) => setDialog({ kind: 'release', id, units })} />}
        {active === 'channels' && <ChannelsTab bundle={bundle} syncHref={syncHref} matrixHref={matrixHref} pushHeld={pushHeld} onPush={setPush} />}
        {active === 'movements' && <MovementsTab bundle={bundle} />}
        {active === 'lots' && <LotsTab bundle={bundle} now={now} recallHref={recallHref} />}
        {active === 'cost' && <CostTab bundle={bundle} valuationHref={stockHref('valuation')} recomputeHeld={permissionHeld}
          onRecompute={() => void recomputeCost(bundle.product.id).then((a) => onWritten(a, 'Cost recomputed from the layers'))} />}
        {active === 'supply' && <SupplyStory productId={bundle.product.id} sku={bundle.product.sku} here="stock" layout={narrow ? 'phone' : 'auto'} />}
        {active === 'sizes' && <SizesTab bundle={bundle} sizeHref={sizeHref}
          status={(id) => { const row = sizesSupply.find((r) => r.id === id); return row ? <SupplyPhonePill store={sizeStore} row={row} /> : null }} />}
      </div>
    )
  }

  // ── Footer: live note left; Move · Reserve · Adjust (primary last) right ──
  const at = read.state === 'ok' ? read.at : null
  const failedNow = read.state === 'ok' && !!read.refreshFailed
  const liveWords = at ? `Updated ${clockWords(at)} · ${failedNow ? 'not refreshed' : 'live'}` : 'Reading…'
  const footer = read.state === 'notFound' || read.state === 'failed' ? undefined : (
    narrow ? (
      <div className={s.stack}>
        <span className={s.live} role="status"><span className={`${s.dot} ${failedNow ? s.dotWarn : ''}`} aria-hidden />{liveWords}</span>
        <div className={s.phoneFoot}>
          <Button touch heldReason={held.move} onClick={() => setDialog({ kind: 'move', row: null })}><ArrowLeftRight size={16} aria-hidden /> Move</Button>
          <Button touch heldReason={held.reserve} onClick={() => setDialog({ kind: 'reserve', row: null })}>Reserve</Button>
          <Button touch variant="primary" heldReason={held.adjust} onClick={() => setDialog({ kind: 'adjust', row: null })}>Adjust</Button>
        </div>
      </div>
    ) : (
      <div className={s.footer}>
        <span className={s.live} role="status"><span className={`${s.dot} ${failedNow ? s.dotWarn : ''}`} aria-hidden />{liveWords}</span>
        <span className={s.footEnd}>
          <Button heldReason={held.move} onClick={() => setDialog({ kind: 'move', row: null })}><ArrowLeftRight size={14} aria-hidden /> Move</Button>
          <Button heldReason={held.reserve} onClick={() => setDialog({ kind: 'reserve', row: null })}><Hand size={14} aria-hidden /> Reserve</Button>
          <Button variant="primary" heldReason={held.adjust} onClick={() => setDialog({ kind: 'adjust', row: null })}><SlidersHorizontal size={14} aria-hidden /> Adjust</Button>
        </span>
      </div>
    )
  )

  const ids = list ? list.rows.map((r) => r.sku) : []
  // A size is not a row of the Overview (it lists families): it stands at its parent's place, and ▲▼ walk the families.
  const parentRowId = read.state === 'ok' ? read.parentId : row?.parentId ?? null
  const place = ids.includes(sku) ? sku : (list && parentRowId ? list.rows.find((r) => r.productId === parentRowId)?.sku ?? null : null)
  const nav = { ids: place ? ids : [sku], current: place ?? sku, onGo, noun: 'product', listLabel: list && place ? list.name : null }
  const rows = view ? [...view.own, ...view.apart] : []

  return (
    <>
      <DetailModal
        open
        onClose={onClose}
        returnFocusTo={() => rowLink(place ?? sku)}
        title={<span className={s.titleRow}>{thumb}<span className={s.title}>{title}</span></span>}
        subtitle={subtitle}
        meta={meta}
        actions={actions}
        lead={lead}
        tabs={read.state === 'ok' || read.state === 'reading' ? tabs : undefined}
        activeTab={active}
        onTabChange={(id) => onTab(id as WindowTabId)}
        tabsLabel="Product sections"
        nav={nav}
        footer={footer}
        fixedHeight
      >
        {body}
      </DetailModal>
      {bundle && push && (
        <PushNowDialog listingIds={push} scope={`${bundle.product.sku} · ${push.length} ${push.length === 1 ? 'listing' : 'listings'}`} onClose={() => { setPush(null); void load(true) }}
          onDone={(words, close) => { toast(words, 'info'); if (close) setPush(null); void load(true) }} />
      )}
      {bundle && dialog?.kind === 'adjust' && (
        <AdjustDialog productId={bundle.product.id} sku={bundle.product.sku} rows={rows} start={dialog.row} onClose={() => setDialog(null)} onDone={onAdjusted} />
      )}
      {bundle && dialog?.kind === 'move' && (
        <MoveDialog productId={bundle.product.id} sku={bundle.product.sku} rows={rows} start={dialog.row} onClose={() => setDialog(null)} onDone={onWritten} />
      )}
      {bundle && dialog?.kind === 'reserve' && (
        <ReserveDialog productId={bundle.product.id} sku={bundle.product.sku} rows={rows} start={dialog.row} onClose={() => setDialog(null)} onDone={onWritten} />
      )}
      {bundle && dialog?.kind === 'labels' && (
        <ProductBinLabels productId={bundle.product.id} own={view?.own ?? NO_ROWS} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'release' && (
        <ReleaseDialog reservationId={dialog.id} units={dialog.units} onClose={() => setDialog(null)} onDone={onWritten} />
      )}
    </>
  )
}
