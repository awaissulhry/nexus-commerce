'use client'

/**
 * Replenishment › By supplier — the grid (board R07): one row per supplier, and under the open one (`?supplier=`) its
 * lines as real rows in the same columns (look/TABLE-RULES.md), then one full-width foot (container top-up, PO note,
 * Draft PO). Built once; every cell reads the page's state and verbs from `SupplierContext`, so an
 * edited quantity redraws the row's numbers without rebuilding the grid (and the stepper keeps its focus).
 *
 *   Supplier                 ▸ name · "CN · USD · sea · auto-PO off" (the opt-in, RP-3) · Call · E-mail · Supplier page
 *   Worst · SKUs             the worst supply status + "6 SKUs · 5 out or critical"
 *   To order · Value         the lines that go (not those a draft already covers), € in full euros
 *   MOQ                      MOQ met / Below MOQ + "60 a SKU · 20 short"
 *   Lead time · on time      seen ± spread (stated), on time %, POs; under 3 POs: too few to measure
 *   Container fill           the profile's fill (FCL/LCL, CBM + kg) or "No ship profile"
 *   a line                   photo · name · SKU; supply status; quantity; its value; case pack and MOQ; its order-by and cover
 *   Order by · Action        Draft PO · Add 2 lines to PO-2655 (an open draft: no second PO) · Raise PO-2655 1 → 22 ·
 *                            Open PO-2655 (nothing left to send) · Set suppliers
 */
import { createContext, useContext, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { Info, Package, Plus } from 'lucide-react'
import { DetailPopover } from '@/design-system/components'
import { actionsColumn, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Button, Input, Pill, Tag, Toggle } from '@/design-system/primitives'
import { SupplyLevelPill } from '@/design-system/viz/supply'
import Link from '@/lib/workspaces/Link'
import { RowIdentity } from '../../_ui/table/RowIdentity'
import type { ChildRowsControl } from '../../_ui/table/useChildRows'
import { PackStepper } from '../_lib/PackStepper'
import { eurUnitCents, foreignWords, rowValueCents, type SuggestionRow } from '../_suggestions/suggestionsModel'
import { levelOf } from '../_suggestions/supplyModel'
import {
  euros, fillPercent, fillShort, fillSkippedWords, leadTimeWords, lineNote, moqWords, orderByWords, poFootWords, sendingLines, supplierMeta, supplierStep,
  topUps, topUpWords, valueWords, worstWords, type FillAnswer, type Scorecard, type SupplierGroup, type SupplierInfo, type SupplierLine,
} from './supplierModel'
import s from './supplier.module.css'

/** What every cell, card and the open supplier read from the page. */
export interface SupplierVerbs {
  /** The groups as drawn now (with the person's quantities), by key. */
  groups: ReadonlyMap<string, SupplierGroup>
  /** Which supplier is open (`?supplier=`; the shared child rows). */
  tree: ChildRowsControl<SupplierDisplayRow>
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
  /** An address inside this business, for the action column's links. */
  scoped: (href: string) => string
  /** The address with this supplier's lines open (or closed, when open). */
  supplierHref: (key: string) => string
  /** Why the person may not draft or change (no permission); null = they may. */
  heldReason: string | null
}

export const SupplierContext = createContext<SupplierVerbs | null>(null)

export function useSupplierVerbs(): SupplierVerbs {
  const v = useContext(SupplierContext)
  if (!v) throw new Error('SupplierContext missing')
  return v
}

/** A supplier with what opens under it: its lines, then its foot (not for the SKUs with no supplier: nothing is drafted). */
export interface SupplierHeadRow { kind: 'supplier'; id: string; key: string; tickable: boolean; under: SupplierDisplayRow[] }
export type SupplierDisplayRow =
  | SupplierHeadRow
  /** `id` = the product: it stands under one supplier only. */
  | { kind: 'line'; id: string; key: string; tickable: boolean }
  | { kind: 'foot'; id: string; key: string; tickable: false; height: number }

const own = (e: MouseEvent) => e.stopPropagation()

const SUPPLIER_ROW = 66
const LINE_ROW = 58
export const rowHeightOf = (d: SupplierDisplayRow | undefined) => (d?.kind === 'foot' ? d.height : d?.kind === 'line' ? LINE_ROW : SUPPLIER_ROW)

/** The foot's height (AG needs it): the note line, the top-up box, the left-out note. */
export function footHeight(hasTopUpBox: boolean, hasSkipped: boolean): number {
  return 50 + (hasTopUpBox ? 92 : 0) + (hasSkipped ? 30 : 0)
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
      <DetailPopover trigger={`auto-PO ${on ? 'on' : 'off'}`} triggerLabel={`Auto-PO for ${info.name}: ${on ? 'on' : 'off'}`} label={`Auto-PO for ${info.name}`} triggerClassName={s.textLink} hoverDelay={0}>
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

/** Call · E-mail: small inline links (R07, R07P). With no phone or e-mail on file the word is held with the reason (R07b). */
export function ContactLinks({ info }: { info: SupplierInfo | null }) {
  const phone = info?.phone?.trim()
  const email = info?.email?.trim()
  const noPhone = `${info?.name ?? 'This supplier'} has no phone on file.`
  const noMail = `${info?.name ?? 'This supplier'} has no e-mail on file.`
  return (
    <>
      {phone ? <a className={s.textLink} href={`tel:${phone.replace(/\s+/g, '')}`} onClick={own}>Call</a> : <span className={s.textHeld} aria-disabled="true" title={noPhone}>Call</span>}
      <span aria-hidden>·</span>
      {email ? <a className={s.textLink} href={`mailto:${email}`} onClick={own}>E-mail</a> : <span className={s.textHeld} aria-disabled="true" title={noMail}>E-mail</span>}
    </>
  )
}

// ── cells ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

type Cell = ICellRendererParams<SupplierDisplayRow>

function useGroup(data: SupplierDisplayRow | undefined): [SupplierVerbs, SupplierGroup | null, SupplierLine | null] {
  const v = useSupplierVerbs()
  const g = data ? v.groups.get(data.key) ?? null : null
  return [v, g, data?.kind === 'line' ? g?.lines.find(l => l.row.productId === data.id) ?? null : null]
}

function SupplierCell({ data }: Cell) {
  const [v, g, l] = useGroup(data)
  if (!data || !g) return null
  if (data.kind === 'line') {
    if (!l) return null
    const r = l.row
    return (
      <RowIdentity
        tree={v.tree}
        row={data}
        image={r.thumbnailUrl}
        fallbackImage={r.parentThumbnailUrl}
        title={<Link href={v.windowHref(r.sku)} scroll={false} className="nds-cell-title-link" title={`Open ${r.name}`} onClick={own}>{r.name}</Link>}
        sku={r.sku}
        sub={channelTags(r)}
      />
    )
  }
  const meta = supplierMeta(g)
  return (
    <RowIdentity
      tree={v.tree}
      row={data}
      noPhoto
      title={<a href={v.supplierHref(g.key)} className={`nds-cell-title-link ${s.nameLink}`} title={g.name} onClick={e => { e.preventDefault(); own(e); v.toggle(g.key) }}>{g.name}</a>}
      sub={g.supplierId ? (
        <span className={s.supplierSub}>
          <span>{meta}{meta && g.info ? ' · ' : ''}{g.info && <AutoPoLink info={g.info} />}</span>
          <span className={s.textLinks}>
            <ContactLinks info={g.info} /><span aria-hidden>·</span><Link href="/fulfillment/suppliers" className={s.textLink} onClick={own}>Supplier page</Link>
          </span>
        </span>
      ) : <span>{g.lines.length} {g.lines.length === 1 ? 'SKU' : 'SKUs'} · set one on the product</span>}
    />
  )
}

function WorstCell({ data }: Cell) {
  const [, g, l] = useGroup(data)
  if (!g) return null
  if (l) return <div className={s.cellStack}><span><LevelPill r={l.row} /></span></div>
  return (
    <div className={s.cellStack}>
      <span><SupplyLevelPill level={g.worst} /></span>
      <span className={s.cellSub}>{worstWords(g)}</span>
    </div>
  )
}

/** A SKU's supply status, as on Suggestions: a supplier's line, a made SKU. */
export const LevelPill = ({ r }: { r: SuggestionRow }) => <SupplyLevelPill level={levelOf(r)} title={r.supply?.rule} />

/** The quantity of one line, with what the suggestion was (or why the line does not go). */
export function LineQty({ l, small }: { l: SupplierLine; small?: boolean }) {
  const v = useSupplierVerbs()
  const r = l.row
  return (
    <PackStepper size={small ? 'sm' : undefined} row={r} value={l.qty} zero muted={!!l.leftOut} disabled={!!v.heldReason} title={v.heldReason ?? undefined}
      onChange={n => v.setQty(r.productId, n)}
      aria-label={`Quantity of ${r.sku}`} decrementLabel={`Fewer ${r.sku}`} incrementLabel={`More ${r.sku}`} />
  )
}

function ToOrderCell({ data }: Cell) {
  const [, g, l] = useGroup(data)
  if (!g) return null
  if (l) {
    return (
      <div className={`${s.cellStack} ${s.num}`} title={l.leftOut ? `${l.leftOut}: left out` : undefined}>
        {g.supplierId && !l.leftOut ? <LineQty l={l} small /> : <span className={s.cellMain}>{l.qty.toLocaleString('en-GB')}</span>}
        {l.leftOut && g.supplierId
          ? <span className={s.lineWarn}>{l.leftOut.replace('already on', 'on')}</span>
          : <span className={s.cellSub}>{lineNote(l)}</span>}
      </div>
    )
  }
  return <div className={`${s.cellStack} ${s.num}`}><span className={s.cellMain}>{g.units.toLocaleString('en-GB')}</span>{g.onDraft > 0 && <span className={s.cellSub}>+{g.onDraft} on a draft</span>}</div>
}

function ValueCell({ data }: Cell) {
  const [, g, l] = useGroup(data)
  if (!g) return null
  if (l) {
    const value = rowValueCents(l.row, l.qty)
    const unit = unitWords(l.row)
    return (
      <div className={`${s.cellStack} ${s.num}`} title={unit ?? undefined}>
        <span className={s.cellMain}>{l.leftOut && g.supplierId ? '—' : value == null ? 'no cost' : euros(value)}</span>
        {unit && <span className={s.cellSub}>{unit}</span>}
      </div>
    )
  }
  return <div className={`${s.cellStack} ${s.num}`}><span className={s.cellMain}>{valueWords(g)}</span></div>
}

/** "MOQ 60 ✓" / "MOQ 60 · below", "case 12 · 5 cases". */
function LineMoq({ l }: { l: SupplierLine }) {
  const { moq, casePack } = l.row
  const below = !!moq && l.qty > 0 && l.qty < moq
  return (
    <div className={s.cellStack}>
      <span className={below ? s.lineWarn : undefined}>{moq ? `MOQ ${moq}${below ? ' · below' : ' ✓'}` : 'No MOQ'}</span>
      {casePack && casePack > 1 ? <span className={s.cellSub}>case {casePack} · {Math.ceil(l.qty / casePack)} {Math.ceil(l.qty / casePack) === 1 ? 'case' : 'cases'}</span> : null}
    </div>
  )
}

function MoqGridCell({ data }: Cell) {
  const [, g, l] = useGroup(data)
  if (!g) return null
  return l ? <LineMoq l={l} /> : <MoqCell g={g} />
}

function LeadCell({ data }: Cell) {
  const [v, g] = useGroup(data)
  if (!g || data?.kind === 'line') return null // the supplier's own number, said once on its row
  if (!g.supplierId) return <span>—</span>
  return <LeadTime g={g} card={v.scorecards[g.supplierId]} />
}

function FillCell({ data }: Cell) {
  const [v, g] = useGroup(data)
  if (!g || data?.kind === 'line') return null
  return <Fill g={g} read={v.fills[g.key]} />
}

function OrderByCell({ data }: Cell) {
  const [, g, l] = useGroup(data)
  if (!g) return null
  const o = orderByWords(l ? { orderByInDays: l.row.orderByInDays ?? null, orderByDate: l.row.orderByDate ?? null } : g)
  return (
    <div className={s.cellStack}>
      <span className={o.late ? s.late : undefined}>{o.words}</span>
      {l && l.row.daysOfStockLeft != null && <span className={s.cellSub}>cover {l.row.daysOfStockLeft} d</span>}
    </div>
  )
}

const poHref = (id: string) => `/fulfillment/purchase-orders/${encodeURIComponent(id)}`
const NO_LINE = 'No line to order: every quantity is 0'
const SET_SUPPLIERS = '/fulfillment/replenishment?preset=no-supplier'

/** The phone card's action, 44 px (the grid's is `actionColumn`). */
export function SupplierAction({ g }: { g: SupplierGroup }) {
  const v = useSupplierVerbs()
  const step = supplierStep(g)
  if (step.kind === 'set') return <Button touch asChild><Link href={SET_SUPPLIERS}>Set suppliers</Link></Button>
  if (step.kind === 'open') {
    return (
      <div className={s.actionCell}>
        <Button touch asChild><Link href={poHref(step.draft.purchaseOrderId)}>Open {step.draft.poNumber}</Link></Button>
        <span className={s.cellSub}>{step.draft.poNumber} draft · {g.onDraft} {g.onDraft === 1 ? 'SKU' : 'SKUs'}</span>
      </div>
    )
  }
  return <Button touch block variant="primary" heldReason={v.heldReason ?? (sendingLines(g).length ? null : NO_LINE)} onClick={() => v.draft([g.key])}>{step.label}</Button>
}

/** The last column, fixed right. It keeps its id, so saved views and Columns still work. */
const actionColumn = (verbs: RefObject<SupplierVerbs>): ColDef<SupplierDisplayRow> => ({
  ...actionsColumn<SupplierDisplayRow>({
    primary: (d) => {
      const v = verbs.current
      const g = d.kind === 'supplier' ? v?.groups.get(d.key) : null
      if (!v || !g) return []
      const step = supplierStep(g)
      if (step.kind === 'set') return [{ id: 'set', label: 'Set suppliers', href: () => v.scoped(SET_SUPPLIERS) }]
      if (step.kind === 'open') return [{ id: 'open', label: `Open ${step.draft.poNumber}`, href: () => v.scoped(poHref(step.draft.purchaseOrderId)) }]
      return [{
        id: 'draft', label: step.label, tone: 'primary', ariaLabel: () => `${step.label} for ${g.name}`, onClick: () => v.draft([g.key]),
        disabled: () => v.heldReason ?? (sendingLines(g).length ? null : NO_LINE),
      }]
    },
  }),
  colId: 'action',
  headerName: 'Action',
})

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

/** The open supplier's foot, after its lines: container top-up, left-out note, PO note and its Draft PO (R07). */
export function SupplierFoot({ data }: Cell) {
  const [v, g] = useGroup(data)
  if (!g) return null
  const read = v.fills[g.key] ?? null
  const shownFill = read ? { ...read, supplierId: g.supplierId ?? '', supplierName: g.name } : g.fill
  const list = topUps({ fill: shownFill, lines: g.lines })
  const skipped = read ? fillSkippedWords(read.skipped) : null
  const firstSkipped = read?.skipped.find(x => x.reason === 'NO_SIZE_OR_WEIGHT')
  const held = v.heldReason
  const go = sendingLines(g).length
  const card = g.supplierId ? v.scorecards[g.supplierId] : null
  const seen = leadTimeWords(g.info, card, g.leadTimeDays).seen
  const step = supplierStep(g, `Draft PO for ${g.name}`)
  return (
    <div className={s.detail} onClick={own}>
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
          {step.kind === 'open' && <Button size="sm" asChild><Link href={poHref(step.draft.purchaseOrderId)}>Open {step.draft.poNumber}</Link></Button>}
          {step.kind === 'draft' && <Button size="sm" variant="primary" heldReason={held ?? (go ? null : NO_LINE)} onClick={() => v.draft([g.key])}>{step.label}</Button>}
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

/** The cells that read the page through a ref (redrawn when it changes); the others read it from the context. */
export const REF_COLUMNS = ['action']

export function supplierColumns(verbs: RefObject<SupplierVerbs>): ColDef<SupplierDisplayRow>[] {
  return [
    { colId: 'supplier', headerName: 'Supplier', minWidth: 305, flex: 1.6, pinned: 'left', lockPinned: true, cellRenderer: SupplierCell, sortable: false },
    { colId: 'worst', headerName: 'Worst · SKUs', width: 156, cellRenderer: WorstCell, sortable: false },
    { colId: 'units', headerName: 'To order', width: 155, cellRenderer: ToOrderCell, sortable: false, headerClass: 'ag-right-aligned-header' },
    { colId: 'value', headerName: 'Value', width: 100, cellRenderer: ValueCell, sortable: false, headerClass: 'ag-right-aligned-header' },
    { colId: 'moq', headerName: 'MOQ', width: 110, cellRenderer: MoqGridCell, sortable: false },
    { colId: 'lead', headerName: 'Lead time · on time', minWidth: 180, flex: 1, // takes the free room: the two edges are fixed
      cellRenderer: LeadCell, sortable: false },
    { colId: 'fill', headerName: 'Container fill', width: 120, cellRenderer: FillCell, sortable: false },
    { colId: 'orderBy', headerName: 'Order by', width: 95, cellRenderer: OrderByCell, sortable: false },
    actionColumn(verbs),
  ]
}

