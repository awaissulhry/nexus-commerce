'use client'

/**
 * Replenishment › By supplier — the grid (board R07): one row per supplier, and under the open one (`?supplier=`) a
 * full-width row with its lines. Built once; every cell reads the page's state and verbs from `SupplierContext`, so an
 * edited quantity redraws the row's numbers without rebuilding the grid (and the stepper keeps its focus).
 *
 *   Supplier                 ▸ name · "CN · USD · sea · auto-PO off" (the opt-in, RP-3) · Call · E-mail · Supplier page
 *   Worst · SKUs             the worst urgency + "6 SKUs · 2 crit. · 3 high"
 *   To order · Value         the lines that go (not those already on the open draft), € in full euros
 *   MOQ                      MOQ met / Below MOQ + "60 a SKU · 20 short"
 *   Lead time · on time      seen ± spread (stated), on time %, POs; under 3 POs: too few to measure
 *   Container fill           the profile's fill (FCL/LCL, CBM + kg) or "No ship profile"
 *   Order by · Action        Draft PO · Open PO-2655 (an open draft: its lines are added to it, no second PO) · Set suppliers
 */
import { createContext, useContext, type MouseEvent, type ReactNode } from 'react'
import { AlertTriangle, ChevronDown, ChevronRight, Info, Package, Plus } from 'lucide-react'
import { DetailPopover, SummaryTable } from '@/design-system/components'
import { IdentityCell, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Button, Input, NumberStepper, Pill, Tag, Toggle } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { stepOf, stepQty } from '../_suggestions/bulkModel'
import { URGENCY_TONE, URGENCY_WORDS, eurUnitCents, foreignWords, rowValueCents, type SuggestionRow } from '../_suggestions/suggestionsModel'
import {
  euros, fillPercent, fillShort, fillSkippedWords, leadTimeWords, moqWords, orderByWords, poFootWords, sendingLines, supplierMeta,
  topUps, topUpWords, valueWords, worstWords, type FillAnswer, type Scorecard, type SupplierGroup, type SupplierInfo,
} from './supplierModel'
import s from './supplier.module.css'

/** What every cell, card and the open supplier read from the page. */
export interface SupplierVerbs {
  /** The groups as drawn now (with the person's quantities), by key. */
  groups: ReadonlyMap<string, SupplierGroup>
  /** The open supplier's key (`?supplier=`), or null. */
  open: string | null
  toggle: (key: string) => void
  setQty: (productId: string, qty: number) => void
  setQtys: (next: Record<string, number>) => void
  notes: Readonly<Record<string, string>>
  setNote: (key: string, words: string) => void
  /** Opens Draft & send (R10) for these suppliers. */
  draft: (keys: readonly string[]) => void
  /** POST …/container-fill for the group as it stands (Fill container…). */
  fill: (g: SupplierGroup) => void
  /** The last fill read per supplier key (replaces the list's fill), and one running. */
  fills: Readonly<Record<string, FillAnswer>>
  filling: ReadonlySet<string>
  scorecards: Readonly<Record<string, Scorecard | null>>
  /** Turns a supplier's auto-PO opt-in on or off (RP-3). */
  autoPo: (info: SupplierInfo, next: boolean) => Promise<void>
  savingAutoPo: ReadonlySet<string>
  windowHref: (sku: string, tab?: string) => string
  /** Why the person may not draft or change (no permission); null = they may. */
  heldReason: string | null
}

export const SupplierContext = createContext<SupplierVerbs | null>(null)

export function useSupplierVerbs(): SupplierVerbs {
  const v = useContext(SupplierContext)
  if (!v) throw new Error('SupplierContext missing')
  return v
}

export type SupplierDisplayRow =
  | { kind: 'supplier'; id: string; key: string }
  | { kind: 'detail'; id: string; key: string; height: number }

const own = (e: MouseEvent) => e.stopPropagation()

export const SUPPLIER_ROW_HEIGHT = 64

/** The open supplier's row height (AG needs it): header, the lines, the top-up box, the left-out note, the foot. */
export function detailHeight(g: SupplierGroup, hasTopUpBox: boolean, hasSkipped: boolean): number {
  return 18 + 36 + g.lines.length * 52 + (hasTopUpBox ? 92 : 0) + (hasSkipped ? 30 : 0) + 52 + 30
}

// ── small parts ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** A bar of parts (lead time: stated + the extra seen; fill: the share). The words beside it say the numbers. */
export function MiniBar({ parts, label }: { parts: Array<{ pct: number; tone: 'info' | 'warn' | 'good' }>; label: string }) {
  const toneClass = { info: s.toneInfo, warn: s.toneWarn, good: s.toneGood }
  return (
    <span className={s.miniBar} role="img" aria-label={label}>
      {parts.filter(p => p.pct > 0).map((p, i) => <span key={i} className={toneClass[p.tone]} style={{ width: `${Math.min(100, p.pct)}%` }} />)}
    </span>
  )
}

export function LeadTime({ g, card }: { g: SupplierGroup; card: Scorecard | null | undefined }) {
  const lt = leadTimeWords(g.info, card, g.leadTimeDays)
  const top = Math.max(lt.seen ?? 0, lt.stated ?? 0, 1) * 1.25
  const parts = lt.seen != null && lt.stated != null
    ? [{ pct: (Math.min(lt.seen, lt.stated) / top) * 100, tone: 'info' as const }, { pct: (Math.abs(lt.seen - lt.stated) / top) * 100, tone: 'warn' as const }]
    : [{ pct: ((lt.stated ?? 0) / top) * 100, tone: 'info' as const }]
  return (
    <div className={s.cellStack}>
      {(lt.seen != null || lt.stated != null) && <MiniBar parts={parts} label={`Lead time ${lt.main}`} />}
      <span className={s.cellMain}><b>{lt.main.split(' (')[0]}</b>{lt.main.includes(' (') ? ` (${lt.main.split(' (')[1]}` : ''}</span>
      {lt.sub && <span className={s.cellSub}>{lt.sub}</span>}
    </div>
  )
}

export function Fill({ g, read }: { g: SupplierGroup; read?: FillAnswer | null }) {
  const f = read ?? g.fill
  const pct = fillPercent(f)
  if (!f) return <span className={s.cellSub}>No ship profile</span>
  return (
    <div className={s.cellStack}>
      {pct != null && <MiniBar parts={[{ pct, tone: pct >= 90 ? 'good' : 'warn' }]} label={`Container fill ${Math.round(pct)} %`} />}
      <span className={s.cellMain}>{fillShort({ ...f, supplierId: g.supplierId ?? '', supplierName: g.name })}</span>
    </div>
  )
}

export function MoqCell({ g }: { g: SupplierGroup }) {
  if (!g.supplierId) return <span>—</span>
  const m = moqWords(g.moq)
  return (
    <div className={s.cellStack}>
      {m.label && <span><Pill tone={g.moq.kind === 'met' ? 'success' : 'warning'}>{m.label}</Pill></span>}
      <span className={s.cellSub}>{m.sub}</span>
    </div>
  )
}

/** "auto-PO off": the supplier's opt-in (RP-3). The business switch itself is never offered here: it stays off. */
export function AutoPoLink({ info }: { info: SupplierInfo }) {
  const v = useSupplierVerbs()
  const on = !!info.autoTriggerEnabled
  const saving = v.savingAutoPo.has(info.id)
  return (
    <span onClick={own}>
      <DetailPopover trigger={`auto-PO ${on ? 'on' : 'off'}`} triggerLabel={`Auto-PO for ${info.name}: ${on ? 'on' : 'off'}`} label={`Auto-PO for ${info.name}`} triggerClassName="nds-btn xs link" hoverDelay={0}>
        <div className={s.popBody}>
          <div className={s.popRow}>
            <b>Auto-PO for {info.name}</b>
            <Toggle
              size="sm"
              checked={on}
              aria-label={`Auto-PO for ${info.name}`}
              disabled={!!v.heldReason || saving || !info.updatedAt}
              title={v.heldReason ?? (saving ? 'Saving…' : undefined)}
              onChange={next => void v.autoPo(info, next)}
            />
          </div>
          <span>{on ? 'This supplier is marked for auto-PO.' : 'This supplier is not marked for auto-PO.'}</span>
          <span className={s.cardSub}>
            Auto-PO itself stays off for this business: it is switched on only on the server, never from a page. While it
            is off, nothing is ordered by itself; a person drafts every PO here. When it is on, a marked supplier gets draft
            POs only, within its limits.
          </span>
          {v.heldReason && <span className={s.cardSub}>{v.heldReason}</span>}
        </div>
      </DetailPopover>
    </span>
  )
}

/** Call · E-mail · Supplier page. With no phone or e-mail on file the link is held with the reason (R07b). */
export function ContactLinks({ info, touch }: { info: SupplierInfo | null; touch?: boolean }) {
  const phone = info?.phone?.trim()
  const email = info?.email?.trim()
  const size = touch ? undefined : ('xs' as const)
  const variant = touch ? undefined : ('link' as const)
  const noPhone = `${info?.name ?? 'This supplier'} has no phone on file.`
  const noMail = `${info?.name ?? 'This supplier'} has no e-mail on file.`
  return (
    <>
      {phone ? <Button size={size} variant={variant} touch={touch} asChild><a href={`tel:${phone.replace(/\s+/g, '')}`} onClick={own}>Call</a></Button> : <Button size={size} variant={variant} touch={touch} heldReason={noPhone}>Call</Button>}
      {email ? <Button size={size} variant={variant} touch={touch} asChild><a href={`mailto:${email}`} onClick={own}>E-mail</a></Button> : <Button size={size} variant={variant} touch={touch} heldReason={noMail}>E-mail</Button>}
    </>
  )
}

// ── cells ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

type Cell = ICellRendererParams<SupplierDisplayRow>

function useGroup(data: SupplierDisplayRow | undefined): [SupplierVerbs, SupplierGroup | null] {
  const v = useSupplierVerbs()
  return [v, data ? v.groups.get(data.key) ?? null : null]
}

function SupplierCell({ data }: Cell) {
  const [v, g] = useGroup(data)
  if (!g) return null
  const open = v.open === g.key
  const meta = supplierMeta(g)
  return (
    <div className={s.supplierCell}>
      <Button size="xs" variant="quiet" className="icon" aria-expanded={open} aria-label={`${open ? 'Close' : 'Open'} the lines of ${g.name}`} onClick={e => { own(e); v.toggle(g.key) }}>
        {open ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
      </Button>
      <div className={s.cellStack}>
        <Button size="sm" variant="link" className={s.strong} onClick={e => { own(e); v.toggle(g.key) }}>{g.name}</Button>
        {g.supplierId ? (
          <span className={s.cellSub}>{meta}{meta && g.info ? ' · ' : ''}{g.info && <AutoPoLink info={g.info} />}</span>
        ) : (
          <span className={s.cellSub}>{g.lines.length} {g.lines.length === 1 ? 'SKU' : 'SKUs'} · set one on the product</span>
        )}
        {g.supplierId && (
          <span className={s.links}>
            <ContactLinks info={g.info} />·<Button size="xs" variant="link" asChild><Link href="/fulfillment/suppliers" onClick={own}>Supplier page</Link></Button>
          </span>
        )}
      </div>
    </div>
  )
}

function WorstCell({ data }: Cell) {
  const [, g] = useGroup(data)
  if (!g) return null
  return (
    <div className={s.cellStack}>
      <span><Pill tone={URGENCY_TONE[g.worst]} dot>{URGENCY_WORDS[g.worst]}</Pill></span>
      <span className={s.cellSub}>{worstWords(g)}</span>
    </div>
  )
}

function ToOrderCell({ data }: Cell) {
  const [, g] = useGroup(data)
  if (!g) return null
  return <div className={`${s.cellStack} ${s.num}`}><span className={s.cellMain}>{g.units.toLocaleString('en-GB')}</span>{g.onDraft > 0 && <span className={s.cellSub}>+{g.onDraft} on a draft</span>}</div>
}

function ValueCell({ data }: Cell) {
  const [, g] = useGroup(data)
  if (!g) return null
  return <div className={`${s.cellStack} ${s.num}`}><span className={s.cellMain}>{valueWords(g)}</span></div>
}

function MoqGridCell({ data }: Cell) {
  const [, g] = useGroup(data)
  return g ? <MoqCell g={g} /> : null
}

function LeadCell({ data }: Cell) {
  const [v, g] = useGroup(data)
  if (!g) return null
  if (!g.supplierId) return <span>—</span>
  return <LeadTime g={g} card={v.scorecards[g.supplierId]} />
}

function FillCell({ data }: Cell) {
  const [v, g] = useGroup(data)
  if (!g) return null
  return <Fill g={g} read={v.fills[g.key]} />
}

function OrderByCell({ data }: Cell) {
  const [, g] = useGroup(data)
  if (!g) return null
  const o = orderByWords(g)
  return <span className={o.late ? s.late : undefined}>{o.words}</span>
}

export function SupplierAction({ g, touch }: { g: SupplierGroup; touch?: boolean }) {
  const v = useSupplierVerbs()
  if (!g.supplierId) {
    return <Button size={touch ? undefined : 'sm'} touch={touch} asChild><Link href="/fulfillment/replenishment?preset=no-supplier" onClick={own}>Set suppliers</Link></Button>
  }
  if (g.openDraft) {
    return (
      <div className={s.actionCell}>
        <Button size={touch ? undefined : 'sm'} touch={touch} asChild>
          <Link href={`/fulfillment/purchase-orders/${encodeURIComponent(g.openDraft.purchaseOrderId)}`} onClick={own}>Open {g.openDraft.poNumber}</Link>
        </Button>
        <span className={s.cellSub}>{g.openDraft.poNumber} draft · {g.onDraft} {g.onDraft === 1 ? 'SKU' : 'SKUs'}</span>
      </div>
    )
  }
  const lines = sendingLines(g).length
  return (
    <Button size={touch ? undefined : 'sm'} touch={touch} block={touch} variant="primary" heldReason={v.heldReason ?? (lines ? null : 'No line to order: every quantity is 0')} onClick={e => { own(e); v.draft([g.key]) }}>
      Draft PO
    </Button>
  )
}

function ActionCell({ data }: Cell) {
  const [, g] = useGroup(data)
  if (!g) return null
  return <div className={s.actionCell}><SupplierAction g={g} /></div>
}

// ── the open supplier ─────────────────────────────────────────────────────────────────────────────────────────────────

function unitWords(r: SuggestionRow): string | null {
  const unit = eurUnitCents(r)
  if (unit == null) return null
  return `€${(unit / 100).toFixed(2)} a unit${foreignWords(r) ? ` ${foreignWords(r)}` : ''}`
}

function channelTags(r: SuggestionRow): ReactNode {
  const m = r.fulfillmentMethod
  if (!m) return null
  return (
    <>
      {(m === 'FBA' || m === 'BOTH') && <Tag>FBA</Tag>}
      {(m === 'FBM' || m === 'BOTH') && <Tag>FBM</Tag>}
    </>
  )
}

/** The open supplier's lines, top-up, left-out note, PO note and its Draft PO (R07, under Shenzhen Ridewear Co.). */
export function SupplierDetail({ data }: Cell) {
  const [v, g] = useGroup(data)
  if (!g) return null
  return <SupplierLines g={g} v={v} />
}

export function SupplierLines({ g, v }: { g: SupplierGroup; v: SupplierVerbs }) {
  const read = v.fills[g.key] ?? null
  const shownFill = read ? { ...read, supplierId: g.supplierId ?? '', supplierName: g.name } : g.fill
  const list = topUps({ fill: shownFill, lines: g.lines })
  const skipped = read ? fillSkippedWords(read.skipped) : null
  const firstSkipped = read?.skipped.find(x => x.reason === 'NO_SIZE_OR_WEIGHT')
  const held = v.heldReason
  const go = sendingLines(g).length
  const card = g.supplierId ? v.scorecards[g.supplierId] : null
  const seen = leadTimeWords(g.info, card, g.leadTimeDays).seen
  const draftWords = g.openDraft ? `Add ${go} ${go === 1 ? 'line' : 'lines'} to ${g.openDraft.poNumber}` : `Draft PO for ${g.name}`
  return (
    <div className={s.detail} onClick={own}>
      <SummaryTable
        label={`Lines for ${g.name}`}
        density="roomy"
        columns={['Product', 'Urgency', 'Cover', 'Case pack', 'Order qty', 'Line value']}
        align={['left', 'left', 'right', 'left', 'left', 'right']}
        widths={[undefined, '120px', '70px', '130px', '200px', '190px']}
        rows={g.lines.map(l => {
          const r = l.row
          const step = stepOf(r)
          const value = rowValueCents(r, l.qty)
          const unit = unitWords(r)
          return {
            id: r.productId,
            cells: [
              <IdentityCell key="p" image={r.thumbnailUrl} title={<Link href={v.windowHref(r.sku)} scroll={false} className="nds-cell-title-link">{r.name}</Link>} sub={<span className={s.links}><span className={s.mono}>{r.sku}</span>{channelTags(r)}</span>} />,
              <Pill key="u" tone={URGENCY_TONE[r.urgency]} dot>{URGENCY_WORDS[r.urgency]}</Pill>,
              <span key="c">{r.daysOfStockLeft == null ? '—' : `${r.daysOfStockLeft} d`}</span>,
              <span key="k">{r.casePack && r.casePack > 1 ? `case ${r.casePack} · ${Math.ceil(l.qty / r.casePack)} cases` : '—'}</span>,
              <div key="q" className={s.lineQty}>
                <NumberStepper size="sm" value={l.qty} min={0} step={step} suffix="u" muted={!!l.leftOut || !!held}
                  onChange={n => v.setQty(r.productId, n <= 0 ? 0 : stepQty(r, n))}
                  decrementLabel={`Fewer ${r.sku}`} incrementLabel={`More ${r.sku}`} />
                {l.leftOut
                  ? <span className={s.lineWarn}><AlertTriangle size={12} aria-hidden /> {l.leftOut.replace('already on', `${l.row.sku} is already on`)}: left out</span>
                  : <span className={s.cellSub}>Suggested {r.reorderQuantity}</span>}
              </div>,
              <div key="v" className={`${s.cellStack} ${s.num}`}>
                <span className={s.strong}>{l.leftOut ? '—' : value == null ? 'no cost' : euros(value)}</span>
                {unit && <span className={s.cellSub}>{unit}</span>}
              </div>,
            ],
          }
        })}
      />
      {shownFill && (
        <div className={s.topUp}>
          <div className={s.topUpRow}>
            <span className={s.links}>
              <Package size={14} aria-hidden />
              {list.length
                ? <b>Top up the container: {topUpWords(list)}. Capped at 90 days of sales; a SKU with no sales gets no top-up.</b>
                : <span>{fillShort(shownFill)}: no top-up. Capped at 90 days of sales; a SKU with no sales gets no top-up.</span>}
            </span>
            {list.length > 0 && (
              <Button size="sm" heldReason={held} onClick={() => v.setQtys(Object.fromEntries(list.map(t => [t.productId, (g.lines.find(l => l.row.productId === t.productId)?.qty ?? 0) + t.add])))}>
                <Plus size={13} aria-hidden /> Add the top-up
              </Button>
            )}
          </div>
          <span>
            <Button size="sm" variant="link" heldReason={v.filling.has(g.key) ? 'Reading the fill…' : go ? null : 'No line to fill'} onClick={() => v.fill(g)}>Fill container…</Button>
          </span>
        </div>
      )}
      {skipped && (
        <span className={s.skipNote}>
          <Info size={13} aria-hidden /> {skipped}
          {firstSkipped && <Link href={`/products/${encodeURIComponent(firstSkipped.productId)}/edit`} className="nds-cell-title-link">Add dimensions</Link>}
        </span>
      )}
      <div className={s.poFoot}>
        <label className={s.noteField}>
          <span className={s.noteLabel}>Note for the PO</span>
          <Input size="sm" aria-label={`Note for the PO to ${g.name}`} placeholder="Why you changed a quantity (kept on the PO line)" value={v.notes[g.key] ?? ''} onChange={e => v.setNote(g.key, e.target.value)} />
        </label>
        <span className={s.footRight}>
          <span>{poFootWords(g, seen)}</span>
          {g.supplierId && (
            <Button size="sm" variant="primary" heldReason={held ?? (go ? null : 'No line to order: every quantity is 0')} onClick={() => v.draft([g.key])}>{draftWords}</Button>
          )}
        </span>
      </div>
    </div>
  )
}

// ── columns ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export const COLUMN_SPECS = [
  { key: 'supplier', label: 'Supplier', locked: true },
  { key: 'worst', label: 'Worst · SKUs' },
  { key: 'units', label: 'To order' },
  { key: 'value', label: 'Value' },
  { key: 'moq', label: 'MOQ' },
  { key: 'lead', label: 'Lead time · on time' },
  { key: 'fill', label: 'Container fill' },
  { key: 'orderBy', label: 'Order by' },
  { key: 'action', label: 'Action', locked: true },
] as const

export const DEFAULT_VISIBLE = COLUMN_SPECS.map(c => c.key as string)

export function supplierColumns(): ColDef<SupplierDisplayRow>[] {
  return [
    { colId: 'supplier', headerName: 'Supplier', minWidth: 220, flex: 1.6, cellRenderer: SupplierCell, sortable: false },
    { colId: 'worst', headerName: 'Worst · SKUs', width: 160, cellRenderer: WorstCell, sortable: false },
    { colId: 'units', headerName: 'To order', width: 95, cellRenderer: ToOrderCell, sortable: false, headerClass: 'ag-right-aligned-header' },
    { colId: 'value', headerName: 'Value', width: 110, cellRenderer: ValueCell, sortable: false, headerClass: 'ag-right-aligned-header' },
    { colId: 'moq', headerName: 'MOQ', width: 130, cellRenderer: MoqGridCell, sortable: false },
    { colId: 'lead', headerName: 'Lead time · on time', width: 210, cellRenderer: LeadCell, sortable: false },
    { colId: 'fill', headerName: 'Container fill', width: 150, cellRenderer: FillCell, sortable: false },
    { colId: 'orderBy', headerName: 'Order by', width: 105, cellRenderer: OrderByCell, sortable: false },
    { colId: 'action', headerName: 'Action', width: 150, cellRenderer: ActionCell, sortable: false },
  ]
}

