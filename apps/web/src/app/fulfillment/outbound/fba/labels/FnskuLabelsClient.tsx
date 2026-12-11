'use client'

/**
 * Outbound › FBA shipments › FNSKU labels (`/fulfillment/outbound/fba/labels`, plan U9 PR 2 of 3; board O26FnskuLabels):
 * Amazon barcode labels for the units sent to FBA.
 *
 *   header   A4 sheets · ZPL · Download PDF · N labels (held: the outputs come with ov2/fnsku-labels-2)
 *   above    `?plan=` / `?shipmentId=`: where the list came from, "Back to the plan"; a failed read with Try again
 *   SKUs     the search filters the list and offers catalogue variants to add; per SKU − quantity +; the ONE key hint
 *   Preview  the selected SKU's label as it prints (the business's default template, white paper in both themes)
 *
 * Reads: the plan (GET /api/fba/inbound/plans/:id), the inbound shipment (GET /api/fulfillment/inbound/:id), the
 * catalogue (GET /api/products/variant-search), the templates (GET /api/fulfillment/fnsku/templates) and the FNSKU
 * look-up (POST /api/fulfillment/fnsku/lookup: a read of Amazon's FNSKUs that also keeps them on the product; safe to
 * repeat, so it carries no key). A list not read from a plan or shipment is kept in this browser.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Download, FileText, Package, Printer, Search } from 'lucide-react'
import { useSearchParams } from 'next/navigation'

import { Code128 } from '@/design-system/components/LabelPreview'
import { Banner, Card, EmptyState, Thumbnail } from '@/design-system/components'
import { GridKeyHint } from '@/design-system/grid'
import { Button, Input, NumberStepper, Tag } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import Link from '@/lib/workspaces/Link'

import { FBA_ROUTES, readOnePlanAnswer } from '@/app/products/[id]/edit/_studio/matrix/fba/plansDrawer'
import { OutboundFrame } from '../../_shell/OutboundShell'
import {
  KEY_HINTS, LIST_KEY, MARKET_KEY, PAGE_COPY, PREVIEW_MAX_PX, SEARCH_MIN, addVariant, answerFor, claim, defaultTemplate, failLookup, filterLines,
  keepSelection, lineWords, linesFromPlan, linesFromShipment, markLoading, marketOf, mergeLookup, needsLookup, newHits, parseLabelsParams,
  planSource, previewWords, qtyOf, readCatalogue, readStoredList, removeLine, setQty, shipmentSource, stepSelection, stillOwn, storedList,
  totalLabels, type CatalogueAnswer, type LabelLine, type LookupHit, type PreviewWords, type SourceWords, type TemplateLook, type VariantHit,
} from './fnskuLabelsModel'
import s from './fnskuLabels.module.css'

const SEARCH_DEBOUNCE_MS = 200

const api = (path: string, init?: RequestInit) => fetch(`${getBackendUrl()}${path}`, { cache: 'no-store', ...init })
const errorOf = (body: unknown, status: number): string =>
  body && typeof body === 'object' && typeof (body as { error?: unknown }).error === 'string' ? (body as { error: string }).error : `Nexus answered ${status}.`

function storage(): Storage | null {
  try { return typeof window === 'undefined' ? null : window.localStorage } catch { return null }
}

type Source =
  | { kind: 'none' }
  | { kind: 'loading' }
  | { kind: 'ready'; words: SourceWords; market: string | null }
  | { kind: 'failed'; what: 'plan' | 'shipment'; error: string }

export default function FnskuLabelsClient() {
  const search = useSearchParams()
  const params = useMemo(() => parseLabelsParams(search?.toString() ?? ''), [search])
  const { status: authStatus, has } = useAuth()
  const allowed = authStatus !== 'authed' || has('fnsku.generate')

  const [lines, setLines] = useState<LabelLine[]>([])
  const [sel, setSel] = useState<string | null>(null)
  const [source, setSource] = useState<Source>({ kind: 'none' })
  const [look, setLook] = useState<TemplateLook | null>(null)
  const [stored, setStored] = useState<string | null>(null)
  const linesRef = useRef(lines)
  linesRef.current = lines
  const attached = !!(params.plan || params.shipmentId)
  const market = marketOf(source.kind === 'ready' ? source.market : null, stored)

  // ── The FNSKU look-up: numbered, never aborted; an answer settles only the SKUs still its own ──
  const lookupSeq = useRef(0)
  const lookupOwner = useRef<Record<string, number>>({})
  const lookup = useCallback(async (asked: string[], mp: string) => {
    if (asked.length === 0) return
    const id = ++lookupSeq.current
    lookupOwner.current = claim(lookupOwner.current, asked, id)
    setLines((prev) => markLoading(prev, asked))
    let status: number | null = null
    let hits: LookupHit[] | null = null
    try {
      const res = await api('/api/fulfillment/fnsku/lookup', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ skus: asked, marketplace: mp }),
      })
      status = res.status
      const body = await res.json().catch(() => null)
      if (res.ok && Array.isArray(body?.results)) hits = body.results
    } catch { /* no answer: status stays null */ }
    const mine = stillOwn(lookupOwner.current, asked, id)
    if (mine.length === 0) return
    setLines((prev) => (hits ? mergeLookup(prev, mine, hits) : failLookup(prev, mine, status)))
  }, [])

  // ── The list: from the plan, the shipment, or this browser (the newest read wins) ──
  const sourceSeq = useRef(0)
  const dirty = useRef(false)
  const readSource = useCallback(async () => {
    const id = ++sourceSeq.current
    dirty.current = false
    const mp = storage()?.getItem(MARKET_KEY) ?? null
    setStored(mp)
    if (!params.plan && !params.shipmentId) {
      const kept = readStoredList(storage()?.getItem(LIST_KEY) ?? null)
      setLines(kept)
      setSel(kept[0]?.sku ?? null)
      setSource({ kind: 'none' })
      void lookup(needsLookup(kept), marketOf(null, mp))
      return
    }
    setSource({ kind: 'loading' })
    const what = params.plan ? 'plan' : 'shipment'
    try {
      let res: Response
      try { res = await api(params.plan ? FBA_ROUTES.plan(params.plan) : `/api/fulfillment/inbound/${encodeURIComponent(params.shipmentId!)}`) } catch { throw new Error('No answer from the server.') }
      const body = await res.json().catch(() => null)
      if (id !== sourceSeq.current) return
      let next: LabelLine[]
      let words: SourceWords
      let planMarket: string | null = null
      if (params.plan) {
        const plan = readOnePlanAnswer(res.status, body)
        if (!plan) throw new Error(PAGE_COPY.planGone)
        next = linesFromPlan(plan)
        words = planSource(plan, next)
        planMarket = plan.market
      } else {
        if (!res.ok) throw new Error(errorOf(body, res.status))
        next = linesFromShipment(body)
        words = shipmentSource(body, params.shipmentId!, next)
      }
      setLines(next)
      setSel(next[0]?.sku ?? null)
      setSource({ kind: 'ready', words, market: planMarket })
      void lookup(needsLookup(next), marketOf(planMarket, mp))
    } catch (e) {
      if (id !== sourceSeq.current) return
      setSource({ kind: 'failed', what, error: e instanceof Error ? e.message : String(e) })
    }
  }, [params.plan, params.shipmentId, lookup])
  useEffect(() => { if (allowed) void readSource() }, [allowed, readSource])

  /** A person's change to the list: the list kept in this browser is written after it (never right after a restore). */
  const change = useCallback((next: LabelLine[]) => {
    dirty.current = true
    setLines(next)
  }, [])
  useEffect(() => {
    if (attached || source.kind !== 'none' || !dirty.current) return
    try { storage()?.setItem(LIST_KEY, storedList(lines)) } catch { /* full or blocked: the list lives until the tab closes */ }
  }, [attached, source.kind, lines])

  // The business's default template: what the label prints with.
  useEffect(() => {
    if (!allowed) return
    let live = true
    api('/api/fulfillment/fnsku/templates')
      .then(async (r) => (r.ok ? defaultTemplate(await r.json().catch(() => null)) : null))
      .then((t) => { if (live && t) setLook(t.config) })
      .catch(() => { /* none read: the designer's default */ })
    return () => { live = false }
  }, [allowed])

  // ── Search: filters the list, and offers catalogue variants to add (an answer shows only for its own query) ──
  const [q, setQ] = useState('')
  const [answer, setAnswer] = useState<CatalogueAnswer | null>(null)
  useEffect(() => {
    const needle = q.trim()
    if (needle.length < SEARCH_MIN) return
    let live = true
    const t = setTimeout(() => {
      api(`/api/products/variant-search?search=${encodeURIComponent(needle)}&limit=12`)
        .then(async (r) => readCatalogue(needle, r.status, await r.json().catch(() => null)))
        .catch(() => readCatalogue(needle, null, null))
        .then((a) => { if (live) setAnswer(a) })
    }, SEARCH_DEBOUNCE_MS)
    return () => { live = false; clearTimeout(t) }
  }, [q])

  const shown = useMemo(() => filterLines(lines, q), [lines, q])
  const answered = answerFor(answer, q)
  const searching = q.trim().length >= SEARCH_MIN && !answered
  const offers = useMemo(() => (answered && 'hits' in answered ? newHits(answered.hits, lines) : null), [answered, lines])
  const total = totalLabels(lines)
  const selected = lines.find((l) => l.sku === sel) ?? null
  const preview = selected ? previewWords(selected, look, market) : null

  const add = useCallback((v: VariantHit) => {
    const next = addVariant(linesRef.current, v)
    change(next)
    setSel(v.sku)
    setQ('')
    void lookup(needsLookup(next.filter((l) => l.sku === v.sku)), market)
  }, [change, lookup, market])
  const remove = useCallback((sku: string) => {
    const next = removeLine(linesRef.current, sku)
    change(next)
    setSel((prev) => keepSelection(next, prev === sku ? null : prev))
  }, [change])
  const quantity = useCallback((sku: string, n: number) => {
    const next = setQty(linesRef.current, sku, n)
    change(next)
    setSel((prev) => keepSelection(next, prev))
  }, [change])

  // ── Keys (the ONE info icon in the SKUs card lists them) ──
  const searchRef = useRef<HTMLInputElement>(null)
  const keys = useRef({ shown, sel, remove })
  keys.current = { shown, sel, remove }
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return
      if (typingIn(event.target) || document.querySelector('[role="dialog"][aria-modal="true"]')) return
      const k = keys.current
      if (event.key === '/') { event.preventDefault(); searchRef.current?.focus() }
      else if (event.key === 'j' || event.key === 'k') { event.preventDefault(); setSel(stepSelection(k.shown, k.sel, event.key === 'j' ? 1 : -1)) }
      else if (event.key === 'Delete' && k.sel) { event.preventDefault(); k.remove(k.sel) }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const actions = (
    <>
      <Button size="sm" heldReason={PAGE_COPY.outputsHeld}><Printer size={13} aria-hidden /> {PAGE_COPY.a4}</Button>
      <Button size="sm" heldReason={PAGE_COPY.outputsHeld}><FileText size={13} aria-hidden /> {PAGE_COPY.zpl}</Button>
      <Button size="sm" variant="primary" heldReason={PAGE_COPY.outputsHeld}><Download size={13} aria-hidden /> {PAGE_COPY.pdf(total)}</Button>
    </>
  )

  if (!allowed) {
    return (
      <OutboundFrame kind="page" title={PAGE_COPY.title} subtitle={PAGE_COPY.subtitle}>
        <EmptyState title={PAGE_COPY.forbidden} description={PAGE_COPY.noPermission} />
      </OutboundFrame>
    )
  }

  return (
    <OutboundFrame kind="page" title={PAGE_COPY.title} subtitle={PAGE_COPY.subtitle} actions={actions}>
      <div className={s.page}>
        <SourceBanner source={source} onRetry={() => void readSource()} />
        <div className={s.columns}>
          <Card header={PAGE_COPY.skus} headerAction={<Tag tone="neutral">{PAGE_COPY.labels(total)}</Tag>}>
            <Input
              ref={searchRef}
              type="search"
              size="sm"
              fieldClassName={s.search}
              leadingIcon={<Search size={13} aria-hidden />}
              aria-label={PAGE_COPY.search}
              placeholder={PAGE_COPY.search}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && offers?.[0]) { e.preventDefault(); add(offers[0]) } }}
            />
            {source.kind === 'loading' ? <p className={s.muted}>{PAGE_COPY.readingSource}</p> : lines.length === 0 ? (
              <EmptyState icon={<Package size={20} aria-hidden />} title={PAGE_COPY.empty.title} description={PAGE_COPY.empty.description} />
            ) : (
              <SkuList lines={shown} sel={sel} onPick={setSel} onQty={quantity} />
            )}
            {lines.length > 0 && shown.length === 0 && <p className={s.muted}>{PAGE_COPY.noMatch}</p>}
            {(searching || answered) && (
              <Offers hits={offers} failed={answered && 'failed' in answered ? answered.failed : null} searching={searching} onAdd={add} />
            )}
            <div className={s.foot}><GridKeyHint placement="pager" hints={KEY_HINTS} /></div>
          </Card>
          <Card header={preview?.heading ?? 'Preview'} headerAction={preview ? <span className={s.muted}>{preview.meta}</span> : undefined}>
            {preview ? <LabelFace words={preview} /> : (
              <EmptyState title={PAGE_COPY.pick.title} description={PAGE_COPY.pick.description} />
            )}
          </Card>
        </div>
      </div>
    </OutboundFrame>
  )
}

/** The key went to a field: it is the person's typing, not a command. */
function typingIn(target: EventTarget | null): boolean {
  const el = target instanceof HTMLElement ? target : null
  return !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))
}

/* ── parts (exported for the markup test) ─────────────────────────────────────────────────────── */

export function SourceBanner({ source, onRetry }: { source: Source; onRetry: () => void }) {
  if (source.kind === 'failed') {
    return (
      <Banner tone="warning" title={PAGE_COPY.sourceFailed(source.what)} action={<Button size="sm" onClick={onRetry}>Try again</Button>}>
        {source.error} Nothing was changed.
      </Banner>
    )
  }
  if (source.kind !== 'ready') return null
  const { words } = source
  return (
    <Banner tone="info" title={words.title} action={words.back ? <Button size="sm" asChild><Link href={words.back.href}>{words.back.label}</Link></Button> : undefined}>
      {words.description}
    </Banner>
  )
}

export function SkuList({ lines, sel, onPick, onQty }: {
  lines: readonly LabelLine[]
  sel: string | null
  onPick: (sku: string) => void
  onQty: (sku: string, n: number) => void
}) {
  return (
    <ul className={s.list} aria-label={PAGE_COPY.listLabel}>
      {lines.map((l) => {
        const w = lineWords(l)
        return (
          <li key={l.sku} className={s.line} data-selected={l.sku === sel ? 'true' : undefined}>
            <Thumbnail src={l.imageUrl} alt={w.title} hoverPreview={false} />
            <Button variant="quiet" size="sm" wrap className={s.pick} aria-pressed={l.sku === sel} onClick={() => onPick(l.sku)}>
              <span className={s.pickText}>
                <span className={s.title}>{w.title}</span>
                <span className={`${s.muted} ${s.sub}`}>
                  <span className="nds-cell-sku">{w.sku}</span> · <span className={w.missing ? s.warn : 'nds-cell-sku'}>{w.fnsku}</span>
                </span>
              </span>
            </Button>
            {w.tag && <Tag tone="neutral">{w.tag}</Tag>}
            <NumberStepper
              size="sm"
              className={s.qty}
              value={w.qty}
              min={0}
              onChange={(n) => onQty(l.sku, qtyOf(n))}
              aria-label={PAGE_COPY.qty(l.sku)}
              decrementLabel={PAGE_COPY.fewer(l.sku)}
              incrementLabel={PAGE_COPY.more(l.sku)}
            />
          </li>
        )
      })}
    </ul>
  )
}

export function Offers({ hits, failed, searching, onAdd }: {
  hits: readonly VariantHit[] | null
  failed: string | null
  searching: boolean
  onAdd: (v: VariantHit) => void
}) {
  return (
    <div className={s.offers} aria-live="polite">
      <span className={s.offersHead}>{PAGE_COPY.addFrom}</span>
      {searching ? <p className={s.muted}>{PAGE_COPY.searching}</p> : failed ? <p className={s.warn}>{failed}</p> : !hits || hits.length === 0 ? <p className={s.muted}>{PAGE_COPY.noHits}</p> : (
        <ul className={s.list}>
          {hits.map((h) => (
            <li key={h.sku} className={s.line}>
              <Thumbnail src={h.imageUrl} alt={h.productName ?? h.sku} hoverPreview={false} />
              <span className={s.pickText}>
                <span className={s.title}>{h.productName ?? h.sku}</span>
                <span className={`${s.muted} nds-cell-sku`}>{h.sku}</span>
              </span>
              <Button size="sm" aria-label={PAGE_COPY.add(h.sku)} onClick={() => onAdd(h)}>Add</Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/**
 * The label, white paper and black print in both themes, laid out from the template as the old designer and the PDF
 * do. Every size is in label millimetres, drawn in container units of the stage, so the label keeps its proportions at
 * any width (never squashed sideways on a phone).
 */
export function LabelFace({ words }: { words: PreviewWords }) {
  const g = words.geometry
  const u = (mm: number) => `calc(${(mm / g.widthMm).toFixed(5)} * 100cqw)`
  const stage: CSSProperties = { width: `min(100%, ${Math.round(Math.min(PREVIEW_MAX_PX, g.widthMm * 6))}px)` }
  const label: CSSProperties = {
    aspectRatio: `${g.widthMm} / ${g.heightMm}`, borderRadius: u(g.radius), fontFamily: g.font,
    gridTemplateColumns: `${(g.leftCol / g.widthMm) * 100}% ${(g.rightCol / g.widthMm) * 100}%`,
  }
  return (
    <div className={s.paper}>
      <div className={s.stage} style={stage}>
        <figure className={s.label} style={label} aria-label={words.name}>
          <div className={s.labLeft} style={{ padding: u(g.pad), borderRightStyle: g.divider ? 'solid' : 'none' }}>
            {g.logo && (
              <div className={s.logo} style={{ height: g.logo.url ? u(g.logo.height) : undefined, marginBottom: u(g.pad) }}>
                {g.logo.url
                  ? <img src={g.logo.url} alt="" style={{ maxHeight: u(g.logo.height) }} />
                  : <span className={s.logoWord} style={{ fontSize: u(g.heightMm * 0.1) }}>LOGO</span>}
              </div>
            )}
            <div className={s.rows} style={{ gap: u(g.rowGap) }}>
              {g.rows.map((r, i) => (
                <div key={`${r.badge}-${i}`} className={s.labRow} style={{ gap: u(g.colGap) }}>
                  <span className={s.badge} style={{ fontSize: u(r.badgeFs), height: u(r.badgeH), width: u(r.badgeW) }}>{r.badge}</span>
                  <span className={r.placeholder ? s.placeholder : s.value} style={{ fontSize: u(r.placeholder ? r.badgeFs : r.valueFs), fontWeight: r.placeholder ? 400 : r.weight }}>{r.value}</span>
                </div>
              ))}
            </div>
          </div>
          <div className={s.labRight} style={{ padding: u(g.pad) }}>
            {g.size && (
              <div className={s.sizeBox} style={{ padding: `${u(g.size.padV)} ${u(g.size.padH)}`, marginBottom: u(g.pad) }}>
                <span className={s.sizeHead} style={{ fontSize: u(g.size.hdrFs), padding: `${u(g.size.hdrPadV)} 0` }}>{g.size.label}</span>
                <span className={s.sizeValue} style={{ fontSize: u(g.size.valFs), marginTop: u(g.size.valMt) }}>{g.size.value}</span>
              </div>
            )}
            <div className={s.code}>
              {words.fnsku ? (
                <>
                  <Code128
                    className={s.bars}
                    value={words.fnsku}
                    label={words.fnsku}
                    showText={false}
                    style={{ width: u(g.barcode.width), '--nds-code128-h': u(g.barcode.height) } as CSSProperties}
                  />
                  <span className={s.fnskuText} style={{ fontSize: u(g.fnskuFs), maxWidth: u(g.barcode.width) }}>{words.fnsku}</span>
                  {g.title && (
                    <span
                      className={g.title.smart ? s.titleOne : s.titleLines}
                      style={{ fontSize: u(g.title.fs), maxWidth: u(g.barcode.width), WebkitLineClamp: g.title.lines }}
                    >{g.title.text}</span>
                  )}
                  {g.condition && <span className={s.condition} style={{ fontSize: u(g.condition.fs) }}>{g.condition.text}</span>}
                </>
              ) : (
                <span className={s.noCode} style={{ width: u(g.barcode.width), height: u(g.barcode.height), fontSize: u(g.heightMm * 0.06) }}>No FNSKU</span>
              )}
            </div>
          </div>
        </figure>
      </div>
      <span className={s.caption}>{PAGE_COPY.paper}</span>
    </div>
  )
}
