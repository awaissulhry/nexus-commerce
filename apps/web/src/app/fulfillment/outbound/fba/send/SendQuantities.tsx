'use client'

/**
 * Outbound › FBA send window — a draft: ONE list, one number per SKU (easy send; FBA v3 FW-28).
 *
 *   From · To · Ready                                             (filled in; each may be changed)
 *   one Banner per kind of whole-send problem (account, address, day, box)
 *   SKU · Supply · Need · Send − n u + · Check · Why · remove     (DS DataGrid; "Need 25 · Use 25" under a line below it)
 *   Add SKUs · "We prep and label" · the box of the loose units   (each with its Change; none is asked)
 *   4 SKUs · 36 units · 2 boxes · 68.4 kg                         (the shared `sendSummary`: what Amazon is told)
 *   › Numbers behind this send                                    (this month's storage limits, when each number was read)
 *
 * The quantities are the draft's own form (`useFbaDraftEditor`): an edit goes through its `onForm`, which saves the
 * draft as before (PATCH, 600 ms after the last change). Reads only here: GET /api/fulfillment/supply?ids= (the Supply
 * column). Nothing here changes an Amazon FBA quantity.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, CircleCheck, CircleAlert, Info, Plus, RotateCcw, X } from 'lucide-react'

import { FBA_SEND_COPY, lineUnits, type FbaPlanView, type FbaSendDraft, type FbaSendLine, type FbaSendSku, type FbaSendSummary } from '@nexus/shared/fba-send'
import type { CaseOwner } from '@nexus/shared/stock-cases'
import type { SupplyStatus } from '@nexus/shared/supply-status'

import { StageBar } from '@/design-system/charts/stage-bar'
import { Waterfall } from '@/design-system/charts/waterfall'
import { Banner, DateField, Disclosure, Field, Listbox } from '@/design-system/components'
import { IdentityCell } from '@/design-system/grid'
import type { Column } from '@/design-system/grid/datagrid'
import { Button, NumberStepper, Pill, SegmentedControl, Tag, ToolbarButton } from '@/design-system/primitives'
import { SupplyLevelPill } from '@/design-system/viz/supply'
import { getBackendUrl } from '@/lib/backend-url'
import Link from '@/lib/workspaces/Link'

import { OWNER_OPTIONS, locationOption, marketOption, ownersAsked, problemBanners, skuCheck, summaryLine, type SendForm } from '@/app/products/[id]/edit/_studio/matrix/fba/sendToFba'
import { windowHref } from '../../../_area/window/windowParam'
import { SKU_WINDOW } from '../../../replenishment/_lib/replParams'
import { REPL_ROOT } from '../../../replenishment/_lib/replRoutes'
import { supplyIdsUrl, type SupplyListAnswer } from '../../../_area/supply/stockSupplyModel'
import { FBA_HOME } from '../../_lib/fbaLegacyRedirect'
import { NEED_WATERFALL_GOOD } from '../views/fbaWaterfall'
import {
  QTY_COPY, adviceWords, capLines, capacityBars, capacityFresh, capacityHint, capacityNotes, changeWords, forecastWords, noMoreLabel, ownersWords, qtyRows, readAgesWords, skuNeed, steppedLine,
  typedLine, whySteps, whyTitle, type QtyChange, type QtyRow, type SendCaps,
} from './sendQuantitiesModel'
import { BoxSizePicker } from './BoxSizePicker'
import { SendRows } from './SendRows'
import { SendUnitWeight, type SendUnitWeightParts } from './SendUnitWeight'
import { addressLinks } from './unitWeightModel'
import type { NeedFacts, NeedRead } from './useNeedFacts'
import s from './sendQuantities.module.css'

export interface SendQuantitiesParts {
  draft: FbaSendDraft
  form: SendForm
  summary: FbaSendSummary | null
  reading: boolean
  /** Sending or deleting: the steppers are held. */
  disabled: boolean
  onForm: (change: (form: SendForm) => SendForm) => void
  /** The SKUs whose product has no unit weight. */
  weights: SendUnitWeightParts
  /** The need of From and the market (`useNeedFacts`). */
  need: NeedRead
  onFrom: (code: string) => void
  onMarket: (code: string) => void
  onAdd: () => void
  onRemove: (sku: FbaSendSku) => void
}

const n0 = (n: number) => Math.round(n).toLocaleString('en-GB')

async function readBody(path: string, signal: AbortSignal): Promise<{ status: number; body: unknown }> {
  const res = await fetch(`${getBackendUrl()}${path}`, { cache: 'no-store', signal })
  return { status: res.status, body: await res.json().catch(() => null) }
}

export function SendQuantities({ plan, parts, now }: { plan: FbaPlanView; parts: SendQuantitiesParts; now: number }) {
  const { draft, form, summary, disabled, onForm, need } = parts
  const { facts, error: factsError } = need
  /** "…" while the forecast numbers are read; "—" only when there is no number. */
  const needReading = !facts && !factsError
  const from = draft.from?.code ?? null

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
  }, [idsKey])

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

  /** "Need 25 · Use 25": the whole line that fills the need, in one press. */
  const fillNeed = (r: QtyRow) => {
    const sku = skuOf.get(r.id)
    if (!sku || !r.use) return
    setLine(sku, r.use.line, true)
    // The button is gone after its press: the number it wrote keeps the keyboard's place.
    inputs.current.get(r.id)?.focus()
  }

  /* ── the Why panel: closed until a SKU's Why is pressed ───────────────────────────────────────── */

  const [openId, setWhyId] = useState<string | null>(null)
  useEffect(() => { setWhyId(null) }, [plan.id])
  const addRef = useRef<HTMLButtonElement>(null)

  const columns: Column<QtyRow>[] = [
    {
      key: 'sku', label: QTY_COPY.columns.sku, width: 280,
      render: (r) => <IdentityCell image={r.imageUrl} title={r.name || r.sku} sub={<span className="nds-cell-sku">{r.sku}</span>} />,
    },
    {
      key: 'supply', label: QTY_COPY.columns.supply, width: 150,
      render: (r) => (r.supply ? <span className={s.line}><SupplyLevelPill level={r.supply.level} /> {r.supply.words}</span> : needReading ? '…' : '—'),
    },
    { key: 'need', label: QTY_COPY.columns.need, width: 80, numeric: true, render: (r) => (r.need !== null ? n0(r.need) : needReading ? '…' : '—') },
    {
      key: 'send', label: QTY_COPY.columns.send, width: 200,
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
            {r.cartons && <span className={s.note}>{r.cartons}</span>}
            {r.use && <Button size="sm" heldReason={disabled ? 'Working…' : null} aria-label={`${r.use.words} of ${r.sku}`} onClick={() => fillNeed(r)}>{r.use.words}</Button>}
            {r.notRead && <Tag tone="warning">{r.notRead}</Tag>}
            {r.cap && <Tag tone="warning">{r.cap}</Tag>}
            {/* + is held at the units free at From: the reason, unless the cap tag already says it. */}
            {!r.cap && r.full && <Tag tone="neutral">{r.full}</Tag>}
            {!r.cap && r.was !== null && <Tag tone="neutral">{`You · was ${n0(r.was)}`}</Tag>}
          </span>
        )
      },
    },
    {
      key: 'check', label: QTY_COPY.columns.check, width: 170,
      render: (r) => {
        const check = summary ? skuCheck(summary, r.id, form.lines[r.id]) : null
        return check ? <Pill tone={check.tone}>{check.text}</Pill> : '—'
      },
    },
    {
      key: 'why', label: '', width: 130,
      render: (r) => {
        const open = openId === r.id
        const sku = skuOf.get(r.id)
        return (
          <span className={s.rowActions}>
            <Button size="sm" variant="quiet" aria-label={`${QTY_COPY.why} ${n0(r.units)} of ${r.sku}`} aria-expanded={open} aria-controls="fba-send-why" onClick={() => setWhyId(open ? null : r.id)}>
              {open ? <ChevronUp size={13} aria-hidden /> : <ChevronDown size={13} aria-hidden />} {QTY_COPY.why}
            </Button>
            {sku && <ToolbarButton label={FBA_SEND_COPY.removeSku(r.sku)} icon={<X size={14} />} tooltipAlign="end" disabled={disabled}
              onClick={() => { parts.onRemove(sku); addRef.current?.focus() }} />}
          </span>
        )
      },
    },
  ]

  /* ── this month's capacity and the limit a SKU: the server's, for the draft as it was saved ───── */

  const fresh = useMemo(() => capacityFresh(plan.lines, new Map(Object.values(form.lines).map((l) => [l.productId, lineUnits(l)]))), [plan.lines, form.lines])
  const caps: SendCaps = { capacity: plan.capacity, fresh, skuUnitsLimit: plan.skuUnitsLimit }
  const bars = capacityBars(plan.capacity)

  const ages = facts ? readAgesWords([...facts.rows.values()].filter((r) => skuOf.has(r.productId)), facts.fbaStockAt) : ''
  const changed = change ? changeWords(change, form.lines[change.productId], rows.find((r) => r.id === change.productId), plan.skuUnitsLimit) : null

  const asked = ownersAsked(draft)
  // A missing unit weight has its own field, in place of a banner.
  const banners = summary ? problemBanners(summary.problems).filter((b) => b.code !== 'NO_UNIT_WEIGHT') : []
  const bannersOf = (whole: boolean) => banners.filter((b) => b.whole === whole).map((b) => (
    <Banner key={b.code} tone={b.tone} title={b.title}
      action={b.code === 'NO_ADDRESS'
        ? <span className={s.line}>{addressLinks(draft.address.missing).map((l) => <Button key={l.href} size="sm" asChild><Link href={l.href} target="_blank">{l.label}</Link></Button>)}</span>
        : undefined}>
      {b.messages.join(' · ')}
    </Banner>
  ))
  const working = disabled ? 'Working…' : null

  return (
    <div className={s.wrap}>
      <div className={s.where}>
        <Field label={FBA_SEND_COPY.from}>
          <Listbox options={draft.locations.map(locationOption)} value={draft.from?.code} placeholder="Choose a warehouse" disabled={disabled} onChange={parts.onFrom} />
        </Field>
        <Field label={FBA_SEND_COPY.to}>
          <Listbox options={draft.markets.map(marketOption)} value={draft.markets.some((m) => m.code === draft.market) ? draft.market : undefined}
            placeholder={draft.market} disabled={disabled} onChange={parts.onMarket} />
        </Field>
        <Field label={FBA_SEND_COPY.ready}>
          <DateField value={form.readyToShipOn} min={draft.today || undefined} disabled={disabled} onChange={(day) => onForm((f) => ({ ...f, readyToShipOn: day }))} />
        </Field>
      </div>
      {bannersOf(true)}
      {factsError && (
        <Banner tone="warning" title={QTY_COPY.readFailed} action={<Button size="sm" onClick={need.again}><RotateCcw size={13} aria-hidden /> Try again</Button>}>
          {factsError} The quantities still save; Need shows “—”.
        </Banner>
      )}
      {changed && change && (
        <Banner tone="info" title={changed.title}
          action={<Button size="sm" heldReason={working} onClick={() => { const sku = skuOf.get(change.productId); if (sku) setLine(sku, change.prev, false) }}><RotateCcw size={13} aria-hidden /> {QTY_COPY.undo}</Button>}>
          {changed.text}
        </Banner>
      )}
      {/* Above the rows: on a phone the rows are long cards, and the missing weight is what holds the button. */}
      <SendUnitWeight parts={parts.weights} disabled={disabled} />
      <div aria-busy={parts.reading || undefined}>
        <SendRows label={QTY_COPY.list} columns={columns} rows={rows} footer={['send', 'why']} emptyState={<p className={s.note}>{QTY_COPY.empty}</p>} />
      </div>
      {openId && <WhyPanel row={rows.find((r) => r.id === openId) ?? null} facts={facts} line={form.lines[openId]} from={from ?? ''} now={now} caps={caps} />}
      {bannersOf(false)}
      <div className={s.options}>
        <Button ref={addRef} size="sm" heldReason={working} onClick={parts.onAdd}><Plus size={14} aria-hidden /> {FBA_SEND_COPY.addSkus}</Button>
        {summary && <p className={s.totals} role="status">{summaryLine(summary)}</p>}
      </div>
      {summary && summary.looseUnits > 0 && (
        <Disclosure summary={summary.mixedLine ?? FBA_SEND_COPY.changeBox}>
          <BoxSizePicker box={form.mixedBox} disabled={disabled} onBox={(mixedBox) => onForm((f) => ({ ...f, mixedBox }))} />
        </Disclosure>
      )}
      {asked && (
        <Disclosure summary={ownersWords(form.owners)}>
          <div className={s.owners}>
            {(['prepOwner', 'labelOwner'] as const).map((key) => (
              <Field key={key} label={key === 'prepOwner' ? FBA_SEND_COPY.prepBy : FBA_SEND_COPY.labelsBy}>
                <SegmentedControl ariaLabel={key === 'prepOwner' ? FBA_SEND_COPY.prepBy : FBA_SEND_COPY.labelsBy} size="sm" value={form.owners[key]} disabled={disabled}
                  options={OWNER_OPTIONS.map((o) => ({ value: o.value, label: o.label }))} onChange={(v) => onForm((f) => ({ ...f, owners: { ...f.owners, [key]: v as CaseOwner } }))} />
              </Field>
            ))}
            <span className={s.note}>{FBA_SEND_COPY.ownersHint}</span>
          </div>
        </Disclosure>
      )}
      {fresh && plan.capacity?.fits === false && <Banner tone="warning" title={`This send is ${capacityHint(plan.capacity, fresh)}`}>{plan.capacity.words}</Banner>}
      <Disclosure summary={`${QTY_COPY.capacityTitle} · ${capacityHint(plan.capacity, fresh)}`}>
        <div className={s.wrap}>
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
          {ages && <p className={s.note}>{ages}</p>}
        </div>
      </Disclosure>
    </div>
  )
}

function WhyPanel({ row, facts, line, from, now, caps: sendCaps }: { row: QtyRow | null; facts: NeedFacts | null; line: FbaSendLine | undefined; from: string; now: number; caps: SendCaps }) {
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
