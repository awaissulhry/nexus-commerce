'use client'

/**
 * Outbound › FBA send window — step 2 "Cartons" (FBA v3 FW-29, board F51FbaSendCartons): a draft's Now part after
 * "Next: cartons".
 *
 *   Boxes (parcel) | Pallets                                                   (DS SegmentedControl, a view only)
 *   Boxes · Weight · Volume · Heavy (> 15 kg) · Over a limit                   (DS MetricStrip)
 *   SKU · Units · Case template · Whole cases · Loose · Box limits · Edit      (DS DataGrid)
 *   Mixed box builder · n loose units: the box's lines │ volume, weight, longest side bars
 *   Pallets: one card per pallet (the boxes on it, weight of 500 kg, height of 1.80 m)
 *   Edit → "Case template · SKU" (DS Modal): units, kg, cm → PUT /api/fba/case-packs/:productId (keyed, sendCommand)
 *
 * Reads: GET /api/fba/case-packs (the templates), POST /api/fba/case-packs/plan (the shared `buildCartons` on the
 * server: boxes, kg, pallets — it writes nothing), GET /api/fba/inbound/settings/markets (is the pallet confirmed for
 * this market). The only write is a template save. Nothing here changes an Amazon FBA quantity or calls Amazon.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Boxes, Info, Layers, Pencil, Plus, RotateCcw } from 'lucide-react'

import { FBA_BOX_RULES, FBA_PALLET, type CartonPlan } from '@nexus/shared/fba-cartons'
import type { FbaMixedBox, FbaPlanView, FbaSendSku } from '@nexus/shared/fba-send'

import { Banner, Field, MetricStrip, Modal, ProgressBar, type Metric } from '@/design-system/components'
import { IdentityCell } from '@/design-system/grid'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'
import { Button, Input, SegmentedControl, Tag } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandConflictMessage, commandKeyFor, sendCommand } from '@/lib/command-key'

import { errorSentence } from '@/app/products/[id]/edit/_studio/matrix/fba/sendToFba'
import { NOTICES, writeOutcome } from '../fbaShipments'
import type { SendQuantitiesParts } from './SendQuantities'
import {
  CARTONS_COPY, CARTON_PLAN_PATH, boxKgWords, boxMetrics, cartonRows, casePacksUrl, copySource, fillWords, mixedBoxes, mixedTitle,
  palletHeightWords, palletKgWords, palletLayersWords, palletMetrics, palletTitle, palletViews, planRequest, readCartonPlan, readCasePacks,
  sideWords, templateCheck, templateForm, templateWarning, type CartonMetric, type CartonRow, type CasePack, type MixedBoxView, type TemplateForm,
} from './sendCartonsModel'
import { BoxSizePicker } from './BoxSizePicker'
import { SendRows } from './SendRows'
import s from './sendCartons.module.css'

export type CartonView = 'boxes' | 'pallets'

export interface CartonState {
  plan: CartonPlan | null
  packs: Map<string, CasePack> | null
  error: string | null
  packsError: string | null
  /** Pallet confirmed for this market (Settings › FBA); null = not read. */
  palletConfirmed: boolean | null
  reload: () => void
}

const TONE: Record<CartonMetric['tone'], string | undefined> = {
  neutral: undefined, warning: 'var(--nds-warning)', danger: 'var(--nds-danger)', success: 'var(--nds-success)',
}

async function readJson(path: string, init: RequestInit & { signal: AbortSignal }): Promise<{ status: number; body: unknown }> {
  const res = await fetch(`${getBackendUrl()}${path}`, { cache: 'no-store', ...init })
  return { status: res.status, body: await res.json().catch(() => null) }
}

/**
 * The carton plan of what is typed now (read again 300 ms after the units or the box change) and the SKUs' templates.
 * `parts` null = not on the Cartons step: nothing is read.
 */
export function useCartonPlan(parts: SendQuantitiesParts | null): CartonState {
  const [plan, setPlan] = useState<CartonPlan | null>(null)
  const [packs, setPacks] = useState<Map<string, CasePack> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [packsError, setPacksError] = useState<string | null>(null)
  const [palletConfirmed, setPalletConfirmed] = useState<boolean | null>(null)
  const [tick, setTick] = useState(0)
  const reload = useCallback(() => setTick((t) => t + 1), [])

  const request = parts ? planRequest(parts.draft.skus, parts.form.lines, parts.form.mixedBox) : null
  const requestKey = request ? JSON.stringify(request) : ''
  const idsKey = parts ? parts.draft.skus.map((x) => x.productId).slice(0, 200).join(',') : ''
  const market = parts?.draft.market ?? null

  useEffect(() => {
    if (!idsKey) { setPacks(null); return }
    const ac = new AbortController()
    setPacksError(null)
    readJson(casePacksUrl(idsKey.split(',')), { signal: ac.signal })
      .then(({ status, body }) => {
        const read = readCasePacks(status, body)
        if (read.ok) setPacks(read.packs)
        else setPacksError(read.message)
      })
      .catch((e: unknown) => { if (!ac.signal.aborted) setPacksError(e instanceof Error ? e.message : String(e)) })
    return () => ac.abort()
  }, [idsKey, tick])

  useEffect(() => {
    if (!requestKey) { setPlan(null); setError(null); return }
    const ac = new AbortController()
    const t = setTimeout(() => {
      readJson(CARTON_PLAN_PATH, { method: 'POST', headers: { 'content-type': 'application/json' }, body: requestKey, signal: ac.signal })
        .then(({ status, body }) => {
          const read = readCartonPlan(status, body)
          if (read.ok) { setPlan(read.plan); setError(null) } else setError(read.message)
        })
        .catch((e: unknown) => { if (!ac.signal.aborted) setError(e instanceof Error ? e.message : String(e)) })
    }, 300)
    return () => { ac.abort(); clearTimeout(t) }
  }, [requestKey, tick])

  useEffect(() => {
    if (!market) return
    const ac = new AbortController()
    readJson('/api/fba/inbound/settings/markets', { signal: ac.signal })
      .then(({ status, body }) => {
        const list = status >= 200 && status < 300 && body && typeof body === 'object' ? (body as { markets?: unknown }).markets : null
        const row = Array.isArray(list) ? (list as Array<{ marketplace?: unknown; palletPcpConfirmed?: unknown }>).find((m) => m.marketplace === market) : undefined
        setPalletConfirmed(row && typeof row.palletPcpConfirmed === 'boolean' ? row.palletPcpConfirmed : null)
      })
      .catch(() => {})
    return () => ac.abort()
  }, [market])

  return { plan: request ? plan : null, packs, error, packsError, palletConfirmed, reload }
}

const n0 = (n: number) => Math.round(n).toLocaleString('en-GB')
const n1 = (n: number | null) => (n === null ? '—' : (Math.round(n * 10) / 10).toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 }))

export function SendCartons({ plan: sendPlan, parts, cartons, view, onView, now }: {
  plan: FbaPlanView
  parts: SendQuantitiesParts
  cartons: CartonState
  view: CartonView
  onView: (view: CartonView) => void
  now: number
}) {
  const { draft, form, disabled, onForm } = parts
  const { plan, packs } = cartons
  const images = useMemo(() => new Map(sendPlan.lines.map((l) => [l.productId, l.imageUrl ?? null])), [sendPlan.lines])
  const rows = useMemo(() => cartonRows({ skus: draft.skus, lines: form.lines, packs, plan, images, now }), [draft.skus, form.lines, packs, plan, images, now])
  const skuOf = useMemo(() => new Map(draft.skus.map((x) => [x.productId, x])), [draft.skus])
  const [editing, setEditing] = useState<FbaSendSku | null>(null)
  useEffect(() => { setEditing(null) }, [sendPlan.id])

  const metrics: Metric[] = (view === 'pallets' ? palletMetrics(plan) : boxMetrics(plan)).map((m) => ({
    label: m.label, value: m.value, hint: m.hint || undefined, accent: TONE[m.tone],
  }))
  const editHeld = disabled ? 'Working…' : !packs ? (cartons.packsError ? CARTONS_COPY.packsFailed : 'Reading the template…') : null

  const columns: Column<CartonRow>[] = [
    {
      key: 'sku', label: CARTONS_COPY.columns[0], width: 250,
      render: (r) => <IdentityCell image={r.imageUrl} title={r.name || r.sku} sub={<span className="nds-cell-sku">{r.sku}</span>} />,
    },
    { key: 'units', label: CARTONS_COPY.columns[1], width: 80, numeric: true, render: (r) => n0(r.units) },
    {
      key: 'template', label: CARTONS_COPY.columns[2], width: 240,
      render: (r) => (
        <span className={s.stack}>
          <span>{r.template ?? '—'}</span>
          {r.note.warn ? <Tag tone="warning">{r.note.words}</Tag> : <span className={s.sub}>{r.note.words}</span>}
        </span>
      ),
    },
    { key: 'whole', label: CARTONS_COPY.columns[3], width: 110, numeric: true, render: (r) => (r.wholeCases === null ? '—' : n0(r.wholeCases)) },
    { key: 'loose', label: CARTONS_COPY.columns[4], width: 130, numeric: true, render: (r) => r.loose ?? '—' },
    {
      key: 'limits', label: CARTONS_COPY.columns[5], width: 200,
      render: (r) => (
        <span className={s.line}>
          {r.heavy && <Tag tone="warning">{`Heavy > ${FBA_BOX_RULES.heavyOverKg} kg`}</Tag>}
          {r.limits ? (r.limits.over ? <Tag tone="danger">{r.limits.words}</Tag> : <span>{r.limits.words}</span>) : '—'}
        </span>
      ),
    },
    {
      key: 'edit', label: CARTONS_COPY.columns[6], width: 90,
      render: (r) => {
        const sku = skuOf.get(r.id)
        return (
          <Button size="sm" variant="quiet" heldReason={editHeld} aria-label={`Edit the case template of ${r.sku}`} onClick={() => sku && setEditing(sku)}>
            <Pencil size={13} aria-hidden /> {CARTONS_COPY.edit}
          </Button>
        )
      },
    },
  ]

  const mixed = useMemo(() => mixedBoxes(plan, draft.skus, packs, form.mixedBox), [plan, draft.skus, packs, form.mixedBox])
  const pallets = useMemo(() => palletViews(plan), [plan])
  const marketName = draft.markets.find((m) => m.code === draft.market)?.name ?? draft.market

  return (
    <div className={s.wrap}>
      <div className={s.head}>
        <SegmentedControl ariaLabel="Ship as" size="sm" value={view} onChange={(v) => onView(v === 'pallets' ? 'pallets' : 'boxes')}
          options={[{ value: 'boxes', label: CARTONS_COPY.views.boxes }, { value: 'pallets', label: CARTONS_COPY.views.pallets }]} />
      </div>
      {cartons.error && (
        <Banner tone="danger" title={CARTONS_COPY.readFailed} action={<Button size="sm" onClick={cartons.reload}><RotateCcw size={13} aria-hidden /> Try again</Button>}>
          {cartons.error}
        </Banner>
      )}
      {cartons.packsError && !cartons.error && (
        <Banner tone="warning" title={CARTONS_COPY.packsFailed} action={<Button size="sm" onClick={cartons.reload}><RotateCcw size={13} aria-hidden /> Try again</Button>}>
          {cartons.packsError}
        </Banner>
      )}
      <MetricStrip metrics={metrics} size="sm" />
      {view === 'boxes' ? (
        <>
          <SendRows label="Cartons per SKU" columns={columns} rows={rows} footer={['edit']}
            emptyState={<p className={s.note}>{CARTONS_COPY.noUnits}</p>} />
          {mixed.length > 0 && <MixedBuilder boxes={mixed} title={mixedTitle(plan)} box={form.mixedBox} disabled={disabled} onBox={(mixedBox) => onForm((f) => ({ ...f, mixedBox }))} />}
        </>
      ) : (
        <>
          {pallets.map((p) => (
            <section key={p.no} className={s.card} aria-label={palletTitle(p)}>
              <div className={s.cardHead}>
                <h4 className={s.h4}><Layers size={14} aria-hidden /> {palletTitle(p)}</h4>
                {cartons.palletConfirmed === false && <Tag tone="warning">{`Not confirmed for ${marketName}`}</Tag>}
              </div>
              <div className={s.pallet}>
                <div className={s.top}>
                  <ul className={s.grid} aria-label={`Boxes on pallet ${p.no}`}>
                    {p.boxNos.map((no) => (
                      <li key={no} className={p.heavyNos.includes(no) ? s.cellHeavy : s.cell}>{no}</li>
                    ))}
                  </ul>
                  <p className={s.note}>{palletLayersWords(p)}</p>
                </div>
                <div className={s.bars}>
                  <Bar label="Weight" words={palletKgWords(p)} value={(p.kg / FBA_PALLET.maxKg) * 100} />
                  <Bar label="Height" words={palletHeightWords(p)} value={(p.heightCm / FBA_PALLET.maxHeightCm) * 100} />
                  <p className={s.note}><Info size={13} aria-hidden /> {CARTONS_COPY.palletNote}</p>
                </div>
              </div>
            </section>
          ))}
          {plan && pallets.length === 0 && <p className={s.note}>{CARTONS_COPY.noUnits}</p>}
        </>
      )}
      {editing && packs && (
        <TemplateDialog
          sku={editing}
          own={packs.get(editing.productId)?.template ?? null}
          copy={packs.get(editing.productId)?.template ? null : copySource(editing, draft.skus, packs)}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); cartons.reload() }}
        />
      )}
    </div>
  )
}

function Bar({ label, words, value }: { label: string; words: string; value: number }) {
  return (
    <div className={s.bar}>
      <span className={s.barLabel}>{label}</span>
      <ProgressBar ariaLabel={`${label}: ${words}`} value={Math.max(0, Math.min(100, Math.round(value)))} />
      <span className={s.note}>{words}</span>
    </div>
  )
}

function MixedBuilder({ boxes, title, box, disabled, onBox }: {
  boxes: MixedBoxView[]
  title: string
  box: FbaMixedBox
  disabled: boolean
  onBox: (box: FbaMixedBox) => void
}) {
  return (
    <section className={s.card} aria-label={title}>
      <div className={s.cardHead}>
        <h4 className={s.h4}><Boxes size={14} aria-hidden /> {title}</h4>
        <span className={s.line}>
          <span className={s.sub}>{CARTONS_COPY.box}</span>
          <BoxSizePicker box={box} disabled={disabled} onBox={onBox} />
          <Button size="sm" heldReason={CARTONS_COPY.coming}><Plus size={13} aria-hidden /> {CARTONS_COPY.addMixed}</Button>
        </span>
      </div>
      {boxes.map((m) => (
        <div key={m.no} className={s.mixed}>
          <div className={s.side}>
            <DataGrid ariaLabel={`In box ${m.no}`} size="sm" headerMenus={false} rowKey={(l) => l.productId} rows={m.lines}
              columns={[
                { key: 'sku', label: `In box ${m.no}`, width: 240, render: (l) => <IdentityCell title={l.name || l.sku} sub={<span className="nds-cell-sku">{l.sku}</span>} /> },
                { key: 'units', label: 'Units', width: 70, numeric: true, render: (l) => n0(l.units) },
                { key: 'kg', label: 'kg', width: 70, numeric: true, render: (l) => n1(l.kg) },
                { key: 'litres', label: 'Litres', width: 80, numeric: true, render: (l) => (l.litres === null ? '—' : n0(l.litres)) },
              ]} />
          </div>
          <div className={s.bars}>
            <Bar label="Volume" words={fillWords(m)} value={m.boxLitres ? (m.litres / m.boxLitres) * 100 : 0} />
            <Bar label="Weight" words={boxKgWords(m)} value={m.maxKg ? (m.kg / m.maxKg) * 100 : 0} />
            <Bar label="Longest side" words={sideWords(m)} value={(m.longestCm / FBA_BOX_RULES.maxSideCm) * 100} />
          </div>
        </div>
      ))}
      <p className={s.note}><Info size={13} aria-hidden /> {CARTONS_COPY.mixedNote}</p>
    </section>
  )
}

/** "Case template · SKU" (F51 dialog): saved per SKU through the case keeper; Amazon has no case-pack object. */
function TemplateDialog({ sku, own, copy, onClose, onSaved }: {
  sku: FbaSendSku
  own: CasePack['template']
  copy: CasePack | null
  onClose: () => void
  onSaved: () => void
}) {
  const [f, setF] = useState<TemplateForm>(() => templateForm(own, copy))
  const [tried, setTried] = useState(false)
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState<{ tone: 'danger' | 'warning'; title: string; text: string } | null>(null)
  const slot = useRef(commandKeyFor(`fba-case-template:${sku.productId}`))
  const check = templateCheck(f)
  const warning = templateWarning(f)
  const error = (key: keyof typeof check.errors) => (tried ? check.errors[key] : undefined)
  const set = (key: keyof TemplateForm) => (e: { currentTarget: { value: string } }) => { const v = e.currentTarget.value; setF((x) => ({ ...x, [key]: v })) }

  const save = useCallback(async () => {
    setTried(true)
    if (!check.body) return
    setSaving(true); setFailure(null)
    try {
      const { response, body, conflict } = await sendCommand(slot.current, `${getBackendUrl()}/api/fba/case-packs/${encodeURIComponent(sku.productId)}`, {
        method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(check.body),
      })
      const outcome = writeOutcome(response.status, body)
      if (outcome === 'ok') { onSaved(); return }
      if (outcome === 'unknown') {
        const n = NOTICES.unknown(CARTONS_COPY.save)
        setFailure({ tone: 'warning', title: n.title, text: n.description })
        return
      }
      setFailure({
        tone: 'danger', title: 'The template was not saved',
        text: conflict ? commandConflictMessage(conflict, 'template save') : errorSentence(body, response.status, 'The template was not saved'),
      })
    } catch {
      const n = NOTICES.unknown(CARTONS_COPY.save)
      setFailure({ tone: 'warning', title: n.title, text: n.description })
    } finally {
      setSaving(false)
    }
  }, [check.body, sku.productId, onSaved])

  const prep = sku.prepOwner === 'SELLER' ? 'We prep' : sku.prepOwner === 'AMAZON' ? 'Amazon preps' : 'not set'
  return (
    <Modal
      open
      onClose={() => { if (!saving) onClose() }}
      size="md"
      title={CARTONS_COPY.templateTitle(sku.sku)}
      subtitle={`${CARTONS_COPY.templateSub}${f.copiedFromSku ? ` New SKU: copied from ${f.copiedFromSku}.` : ''}`}
      footer={(
        <>
          <Button heldReason={saving ? 'Saving…' : null} onClick={onClose}>{CARTONS_COPY.cancel}</Button>
          <Button variant="primary" heldReason={saving ? 'Saving…' : null} onClick={() => void save()}>{CARTONS_COPY.save}</Button>
        </>
      )}
    >
      <div className={s.form}>
        {failure && <Banner tone={failure.tone} title={failure.title}>{failure.text}</Banner>}
        <div className={s.fields}>
          <Field label="Units a case" error={error('unitsPerCase')}>
            <Input inputMode="numeric" value={f.unitsPerCase} onChange={set('unitsPerCase')} suffix="u" />
          </Field>
          <Field label="Case weight" error={error('weightKg')}>
            <Input inputMode="decimal" value={f.weightKg} onChange={set('weightKg')} suffix="kg" />
          </Field>
          <Field label="Prep" hint="Set with the SKU’s prep owner in SKUs">
            <span className={s.readonly}>{prep}</span>
          </Field>
          <Field label="Length" error={error('lengthCm')}>
            <Input inputMode="decimal" value={f.lengthCm} onChange={set('lengthCm')} suffix="cm" />
          </Field>
          <Field label="Width" error={error('widthCm')}>
            <Input inputMode="decimal" value={f.widthCm} onChange={set('widthCm')} suffix="cm" />
          </Field>
          <Field label="Height" error={error('heightCm')}>
            <Input inputMode="decimal" value={f.heightCm} onChange={set('heightCm')} suffix="cm" />
          </Field>
        </div>
        {warning && <Banner tone="warning">{warning}</Banner>}
        <Banner tone="info" title={CARTONS_COPY.weighTitle}>{CARTONS_COPY.weighText}</Banner>
      </div>
    </Modal>
  )
}
