'use client'

/**
 * Outbound › FBA send window — step 1 "Quantities" (FBA v3 FW-28, board F50FbaSendQuantities): a draft's Now part.
 *
 *   Forecast read 02:00 · FBA stock read 01:40
 *   Units · Cartons · Weight · Volume · Supply                                   (DS MetricStrip)
 *   "You changed X from 52 to 72" · Undo                                         (after an edit)
 *   SKU · Supply · Need (forecast) · Amazon says · Send − n u + · Cartons · Why  (DS DataGrid)
 *   Why 96 · SKU: the waterfall │ Caps · Amazon's restock advice · the forecast  (DS Waterfall)
 *   Capacity · Apparel (December): at Amazon, booked, this send, left            (DS StageBar; the server's m³ of the saved draft)
 *
 * The quantities are the draft's own form (`useFbaDraftEditor`): an edit goes through its `onForm`, which saves the
 * draft as before (PATCH, 600 ms after the last change). Reads only here: GET /api/fulfillment/replenishment/fba (the
 * need, Amazon's advice, the From warehouse's free units) and GET /api/fulfillment/supply?ids= (the Supply column).
 * Nothing here changes an Amazon FBA quantity.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, CircleCheck, CircleAlert, Info, RotateCcw } from 'lucide-react'

import { lineUnits, type FbaPlanView, type FbaSendDraft, type FbaSendLine, type FbaSendSku, type FbaSendSummary } from '@nexus/shared/fba-send'
import type { FbaSendSettings } from '@nexus/shared/fba-send-qty'
import type { SupplyStatus } from '@nexus/shared/supply-status'

import { StageBar } from '@/design-system/charts/stage-bar'
import { Waterfall } from '@/design-system/charts/waterfall'
import { Banner, MetricStrip, type Metric } from '@/design-system/components'
import { IdentityCell } from '@/design-system/grid'
import type { Column } from '@/design-system/grid/datagrid'
import { Button, NumberStepper, Tag } from '@/design-system/primitives'
import { SupplyLevelPill } from '@/design-system/viz/supply'
import { getBackendUrl } from '@/lib/backend-url'
import Link from '@/lib/workspaces/Link'

import type { SendForm } from '@/app/products/[id]/edit/_studio/matrix/fba/sendToFba'
import { windowHref } from '../../../_area/window/windowParam'
import { SKU_WINDOW } from '../../../replenishment/_lib/replParams'
import { REPL_ROOT } from '../../../replenishment/_lib/replRoutes'
import { supplyIdsUrl, type SupplyListAnswer } from '../../../_area/supply/stockSupplyModel'
import { FBA_HOME } from '../../_lib/fbaLegacyRedirect'
import { NEED_WATERFALL_GOOD } from '../views/fbaWaterfall'
import { readSkuAnswer, type FbaSkuRow } from '../views/skus/skusModel'
import {
  QTY_COPY, adviceWords, capLines, capacityBars, capacityFresh, capacityNotes, changeWords, factsUrl, forecastWords, noMoreLabel, qtyMetrics, qtyRows, readAgesWords, skuNeed, steppedLine,
  typedLine, whySteps, whyTitle, type QtyChange, type QtyRow, type SendCaps,
} from './sendQuantitiesModel'
import { SendRows } from './SendRows'
import s from './sendQuantities.module.css'

export interface SendQuantitiesParts {
  draft: FbaSendDraft
  form: SendForm
  summary: FbaSendSummary | null
  reading: boolean
  /** Sending or deleting: the steppers are held. */
  disabled: boolean
  onForm: (change: (form: SendForm) => SendForm) => void
}

const n0 = (n: number) => Math.round(n).toLocaleString('en-GB')

interface Facts { rows: Map<string, FbaSkuRow>; settings: FbaSendSettings; saved: Map<string, number>; fbaStockAt: string | null }

async function readBody(path: string, signal: AbortSignal): Promise<{ status: number; body: unknown }> {
  const res = await fetch(`${getBackendUrl()}${path}`, { cache: 'no-store', signal })
  return { status: res.status, body: await res.json().catch(() => null) }
}

export function SendQuantities({ plan, parts, now }: { plan: FbaPlanView; parts: SendQuantitiesParts; now: number }) {
  const { draft, form, summary, disabled, onForm } = parts
  const from = draft.from?.code ?? null
  const market = draft.market

  /* ── the forecast numbers (one read per draft, From and market; Try again reads again) ─────────── */

  const linesRef = useRef(plan.lines)
  linesRef.current = plan.lines
  const [facts, setFacts] = useState<Facts | null>(null)
  const [factsError, setFactsError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    setFacts(null); setFactsError(null)
    if (!from) return
    const ac = new AbortController()
    readBody(factsUrl(from, market), ac.signal)
      .then(({ status, body }) => {
        const read = readSkuAnswer(status, body)
        if (!read.ok) { setFactsError(read.message); return }
        // This draft's units as the server counted them (they are in its open-draft numbers).
        const saved = new Map(linesRef.current.map((l) => [l.productId, l.quantity]))
        const sync = body && typeof body === 'object' ? (body as { fbaSync?: { lastRunAt?: unknown } }).fbaSync : undefined
        setFacts({
          rows: new Map(read.answer.rows.map((r) => [r.productId, r])),
          settings: read.answer.settings,
          saved,
          fbaStockAt: typeof sync?.lastRunAt === 'string' ? sync.lastRunAt : null,
        })
      })
      .catch((e: unknown) => { if (!ac.signal.aborted) setFactsError(e instanceof Error ? e.message : String(e)) })
    return () => ac.abort()
  }, [plan.id, from, market, tick])

  /* ── the Supply column (GET /api/fulfillment/supply?ids=…) ────────────────────────────────────── */

  const idsKey = useMemo(() => draft.skus.map((x) => x.productId).sort().join(','), [draft.skus])
  const [supply, setSupply] = useState<Map<string, SupplyStatus>>(() => new Map())
  useEffect(() => {
    const ids = idsKey ? idsKey.split(',').slice(0, 200) : []
    if (!ids.length) return
    const ac = new AbortController()
    readBody(supplyIdsUrl(ids), ac.signal)
      .then(({ status, body }) => {
        const rows = status >= 200 && status < 300 && body && Array.isArray((body as SupplyListAnswer).rows) ? (body as SupplyListAnswer).rows : []
        setSupply(new Map(rows.map((r) => [r.productId, r])))
      })
      .catch(() => {})
    return () => ac.abort()
  }, [idsKey, tick])

  /* ── the units when the window opened ("You · was 52") ───────────────────────────────────────── */

  const baseline = useRef<{ planId: string; units: Map<string, number> } | null>(null)
  if (!baseline.current || baseline.current.planId !== plan.id) {
    baseline.current = { planId: plan.id, units: new Map(Object.values(form.lines).map((l) => [l.productId, lineUnits(l)])) }
  }

  const rows = useMemo(() => qtyRows({
    skus: draft.skus, lines: form.lines, facts: facts?.rows ?? null, settings: facts?.settings ?? null, savedAtRead: facts?.saved ?? new Map(),
    supply, baseline: baseline.current!.units, from: from ?? '',
  }), [draft.skus, form.lines, facts, supply, from])
  const skuOf = useMemo(() => new Map(draft.skus.map((x) => [x.productId, x])), [draft.skus])

  /* ── editing: − / + one case, a typed number rounded to whole cases ─────────────────────────── */

  const [change, setChange] = useState<QtyChange | null>(null)
  useEffect(() => { setChange(null) }, [plan.id])
  const setLine = useCallback((sku: FbaSendSku, next: FbaSendLine, record: boolean) => {
    const prev = form.lines[sku.productId] ?? { productId: sku.productId, cases: [], looseUnits: 0 }
    onForm((f) => ({ ...f, lines: { ...f.lines, [sku.productId]: { ...next, productId: sku.productId } } }))
    setChange(record ? { productId: sku.productId, sku: sku.sku, from: lineUnits(prev), to: lineUnits(next), prev } : null)
  }, [form.lines, onForm])

  const [typed, setTyped] = useState<Record<string, number>>({})
  const inputs = useRef(new Map<string, HTMLInputElement>())
  const commitTyped = useCallback((id: string) => {
    const value = typed[id]
    if (value === undefined) return
    setTyped((t) => { const copy = { ...t }; delete copy[id]; return copy })
    const sku = skuOf.get(id)
    if (sku) setLine(sku, typedLine(value, sku), true)
  }, [typed, skuOf, setLine])

  /* ── the Why panel: the first SKU until another is opened ─────────────────────────────────────── */

  const [whyId, setWhyId] = useState<string | null | undefined>(undefined)
  useEffect(() => { setWhyId(undefined) }, [plan.id])
  const openId = whyId === undefined ? rows[0]?.id ?? null : whyId

  const columns: Column<QtyRow>[] = [
    {
      key: 'sku', label: QTY_COPY.columns[0], width: 280,
      render: (r) => <IdentityCell image={r.imageUrl} title={r.name || r.sku} sub={<span className="nds-cell-sku">{r.sku}</span>} />,
    },
    {
      key: 'supply', label: QTY_COPY.columns[1], width: 160,
      render: (r) => (r.supply ? <span className={s.line}><SupplyLevelPill level={r.supply.level} /> {r.supply.words}</span> : '—'),
    },
    { key: 'need', label: QTY_COPY.columns[2], width: 120, numeric: true, render: (r) => (r.need === null ? '—' : n0(r.need)) },
    { key: 'amazon', label: QTY_COPY.columns[3], width: 110, numeric: true, render: (r) => (r.amazonSays === null ? '—' : n0(r.amazonSays)) },
    {
      key: 'send', label: QTY_COPY.columns[4], width: 190,
      render: (r) => {
        const sku = skuOf.get(r.id)
        return (
          <span className={s.send}>
            <NumberStepper
              size="sm" min={0} max={r.max} step={r.step} suffix="u" disabled={disabled || !sku}
              value={typed[r.id] ?? r.units}
              aria-label={`Units to send of ${r.sku}`}
              decrementLabel={r.step > 1 ? `One case less of ${r.sku}` : `One unit less of ${r.sku}`}
              incrementLabel={r.full ? `${noMoreLabel(from ?? '')} (${r.sku})` : r.step > 1 ? `One case more of ${r.sku}` : `One unit more of ${r.sku}`}
              ref={(el) => { if (el) inputs.current.set(r.id, el); else inputs.current.delete(r.id) }}
              onFocus={(e) => e.currentTarget.select()}
              onBlur={() => commitTyped(r.id)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commitTyped(r.id) } }}
              onChange={(n) => {
                if (!sku) return
                // Typing: kept as typed until Enter or leaving the field. A − / + press: one case at once.
                if (inputs.current.get(r.id) === document.activeElement) { setTyped((t) => ({ ...t, [r.id]: n })); return }
                if (n === r.units) return
                setLine(sku, steppedLine(form.lines[r.id], sku, n > r.units ? 1 : -1), true)
              }}
            />
            {r.notRead && <Tag tone="warning">{r.notRead}</Tag>}
            {r.cap && <Tag tone="warning">{r.cap}</Tag>}
            {/* + is held at the units free at From: the reason, unless the cap tag already says it. */}
            {!r.cap && r.full && <Tag tone="neutral">{r.full}</Tag>}
            {!r.cap && r.was !== null && <Tag tone="neutral">{`You · was ${n0(r.was)}`}</Tag>}
          </span>
        )
      },
    },
    { key: 'cartons', label: QTY_COPY.columns[5], width: 150, numeric: true, render: (r) => r.cartons },
    {
      key: 'why', label: QTY_COPY.columns[6], width: 90,
      render: (r) => {
        const open = openId === r.id
        return (
          <Button size="sm" variant="quiet" aria-expanded={open} aria-controls="fba-send-why" onClick={() => setWhyId(open ? null : r.id)}>
            {open ? <ChevronUp size={13} aria-hidden /> : <ChevronDown size={13} aria-hidden />} {QTY_COPY.why}
          </Button>
        )
      },
    },
  ]

  /* ── this month's capacity and the limit a SKU: the server's, for the draft as it was saved ───── */

  const fresh = useMemo(() => capacityFresh(plan.lines, new Map(Object.values(form.lines).map((l) => [l.productId, lineUnits(l)]))), [plan.lines, form.lines])
  const caps: SendCaps = { capacity: plan.capacity, fresh, skuUnitsLimit: plan.skuUnitsLimit }
  const bars = capacityBars(plan.capacity)

  const metrics: Metric[] = qtyMetrics(summary, rows, { read: plan.capacity, fresh }).map((m) => ({
    label: m.label, value: m.value, hint: m.hint || undefined, accent: m.alert ? 'var(--nds-danger)' : undefined,
  }))
  const ages = facts ? readAgesWords([...facts.rows.values()].filter((r) => skuOf.has(r.productId)), facts.fbaStockAt) : ''
  const changed = change ? changeWords(change, form.lines[change.productId], rows.find((r) => r.id === change.productId), plan.skuUnitsLimit) : null

  return (
    <div className={s.wrap}>
      {ages && <p className={s.ages}>{ages}</p>}
      <MetricStrip metrics={metrics} size="sm" />
      {factsError && (
        <Banner tone="warning" title={QTY_COPY.readFailed} action={<Button size="sm" onClick={() => setTick((t) => t + 1)}><RotateCcw size={13} aria-hidden /> Try again</Button>}>
          {factsError} The quantities still save; Need and Amazon says show “—”.
        </Banner>
      )}
      {changed && change && (
        <Banner tone="info" title={changed.title}
          action={<Button size="sm" heldReason={disabled ? 'Working…' : null} onClick={() => { const sku = skuOf.get(change.productId); if (sku) setLine(sku, change.prev, false) }}><RotateCcw size={13} aria-hidden /> {QTY_COPY.undo}</Button>}>
          {changed.text}
        </Banner>
      )}
      <SendRows label="How many to send" columns={columns} rows={rows} footer={['send', 'why']}
        emptyState={<p className={s.note}>No SKU in this draft yet: SKUs below adds them.</p>} />
      {openId && <WhyPanel row={rows.find((r) => r.id === openId) ?? null} facts={facts} line={form.lines[openId]} from={from ?? ''} now={now} caps={caps} />}
      {bars.length > 0 && (
        <div className={s.bars}>
          {bars.map((b) => (
            <div key={b.id} className={s.bar}>
              <p className={s.barTitle}>{b.title}</p>
              <StageBar variant="meter" size="sm" label={b.title} max={b.max}
                segments={[
                  { id: 'amazon', label: 'at Amazon', value: b.parts.atAmazon, tone: 'cat-1' },
                  { id: 'booked', label: 'booked', value: b.parts.booked, tone: 'good' },
                  { id: 'send', label: 'this send', value: b.parts.send, tone: b.over ? 'bad' : 'warn' },
                ]}
                words={<>{b.before}<b>{b.send}</b>{b.after}</>} wordsText={`${b.before}${b.send}${b.after}`} />
            </div>
          ))}
        </div>
      )}
      {bars.length > 0 && !fresh && <p className={s.note}>{QTY_COPY.capacitySaving}</p>}
      <p className={s.note}>
        <Info size={13} aria-hidden /> {[...capacityNotes(plan.capacity), QTY_COPY.capacityNote].join(' ')}{' '}
        <Link href={`${FBA_HOME}?view=rules&rule=settings`}>{QTY_COPY.change}</Link>
      </p>
    </div>
  )
}

function WhyPanel({ row, facts, line, from, now, caps: sendCaps }: { row: QtyRow | null; facts: Facts | null; line: FbaSendLine | undefined; from: string; now: number; caps: SendCaps }) {
  if (!row) return null
  const fact = facts?.rows.get(row.id) ?? null
  if (row.notRead || !facts || !fact) {
    return (
      <section id="fba-send-why" className={s.why} aria-label={whyTitle(row)}>
        <p className={s.note}>{row.notRead ? `${row.notRead}. So there is no need to show; you can still send by hand.` : facts ? 'No forecast numbers for this SKU: it may not be sold through FBA yet.' : 'Reading the forecast numbers…'}</p>
      </section>
    )
  }
  const n = skuNeed(fact, facts.settings, facts.saved.get(row.id) ?? 0)
  const steps = whySteps(fact, n, facts.settings, line, now)
  const caps = capLines(fact, n, facts.settings, from, row.units, sendCaps)
  const forecast = forecastWords(fact)
  return (
    <section id="fba-send-why" className={s.why} aria-label={whyTitle(row)}>
      <div className={s.side}>
        <h4 className={s.h4}>{whyTitle(row)}</h4>
        <Waterfall label={whyTitle(row)} steps={steps} format={n0} good={NEED_WATERFALL_GOOD} />
      </div>
      <div className={s.side}>
        <h4 className={s.h4}>{QTY_COPY.caps}</h4>
        <ul className={s.caps}>
          {caps.map((c) => (
            <li key={c.id} className={s.cap}>
              {c.capping === null ? <Info size={14} aria-hidden className={s.capIconLater} />
                : c.capping ? <CircleAlert size={14} aria-hidden className={s.capIconOn} /> : <CircleCheck size={14} aria-hidden className={s.capIcon} />}
              <span><span className={s.capTitle}>{c.title}</span> · {c.text}</span>
            </li>
          ))}
        </ul>
        <h4 className={s.h4}>{QTY_COPY.advice}</h4>
        <p className={s.note}>{adviceWords(fact, now)}</p>
        {forecast && <p className={s.note}><Info size={13} aria-hidden /> {forecast}</p>}
        <span><Link href={windowHref(SKU_WINDOW, REPL_ROOT, row.sku, undefined, 'forecast')}>{QTY_COPY.openForecast}</Link></span>
      </div>
    </section>
  )
}
