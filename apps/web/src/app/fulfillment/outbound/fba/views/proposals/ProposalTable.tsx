'use client'

/**
 * FBA home › Proposals — the table (look/TABLE-RULES.md F7, F8). One row per proposal: tick · chevron · From → To · worst
 * band · units · Skip and Approve last. Open, its SKU lines stand under it in the same columns with their own photo; a
 * line's name opens its Why right under it. Below 720 px the same rows are cards.
 * Ticks are for Skip only (the one action that takes them, with or without a snooze): a whole proposal, some of its SKUs, or both.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, Check, ChevronDown, Undo2, X } from 'lucide-react'

import {
  GridCard, GridSelectionActions, NexusGrid, keepFromGrid, rendererOwnsKeyboard,
  type ColDef, type GridApi, type ICellRendererParams, type NexusGridProps,
} from '@/design-system/grid'
import { GridCardList, type CardFieldOverride } from '@/design-system/grid/card-list'
import { GridToolbar } from '@/design-system/patterns'
import { Button, Pill } from '@/design-system/primitives'

import { RowIdentity } from '../../../../_ui/table/RowIdentity'
import { childRowSelection, useChildRows, type ChildRowsControl } from '../../../../_ui/table/useChildRows'
import { PanelDraw, usePanelRows } from '../panelRows'
import { AmazonMeter, BandPill, CardBand, CoverCell, LineBand, OtherReason, OursCell, RunwayCell, SkipMenu, Subline, skipItems } from './ProposalCard'
import { canTick, cardRows, lineId, skipTargets, skipWords, underCard, type ProposalRow, type SkipTarget } from './proposalRows'
import {
  COPY, STATUS_TONE, STATUS_WORDS, activeLines, approvedWords, cardSubline, cardTitle, changedLines, editedTotal, isWaiting, observedSubline, tableLines,
  waitsWords, type ApproveOutcome, type Edits, type LineEdit, type OpenDraft, type Proposal, type ProposalLine,
} from './proposalsModel'
import { snoozedCardWords, snoozeLines } from './snoozeModel'
import s from './proposals.module.css'

const n = (v: number) => Math.round(v).toLocaleString('en-GB')

export interface ProposalTableProps {
  cards: readonly Proposal[]
  open: ReadonlySet<string>
  onToggle: (card: Proposal, open: boolean) => void
  /** The card the keys A, E and X act on. */
  currentId: string | null
  phone: boolean
  timeZone: string
  /** The clock a snooze ends on (the business's). */
  snoozeZone: string
  heldReason: string | null
  /** A write runs. */
  busy: boolean
  edits: { id: string; edits: Edits } | null
  /** The card whose Skip menu is open. */
  skipOpen: string | null
  onSkipOpen: (id: string | null) => void
  outcomes: Readonly<Record<string, ApproveOutcome | null>>
  draftOf: (card: Proposal) => OpenDraft | null
  /** `newDraft`: into a new draft beside the open one. */
  onApprove: (card: Proposal, newDraft?: boolean) => void
  onSkip: (targets: SkipTarget[], reason: string) => void
  /** "Skip and snooze … 7 days": the view asks why in a window. */
  onSnooze: (targets: SkipTarget[]) => void
  onUndo: (card: Proposal) => void
  onEdit: (card: Proposal) => void
  onCancelEdit: () => void
  onSetEdit: (productId: string, change: Partial<LineEdit>) => void
  onOpenDraft: (planId: string) => void
}

/** "Other…" is asked under the card, under the line, or (ticks) over the table. */
type OtherFor = { id: string } | { ticks: true }

interface Shared extends ProposalTableProps {
  tree: ChildRowsControl<ProposalRow>
  rowOf: (row: ProposalRow) => ProposalRow
  why: ReadonlySet<string>
  toggleWhy: (id: string) => void
  ask: (other: OtherFor | null) => void
}
const Ctx = createContext<Shared | null>(null)

const rowIdOf = (r: ProposalRow) => r.id
const isPanel = (r: ProposalRow) => r.kind === 'panel'
const hasLines = (r: ProposalRow) => r.kind === 'card' && tableLines(r.card).length > 0
const photoOf = (r: ProposalRow) => (r.kind === 'line' ? { src: r.line.imageUrl } : null)
const SELECTION = childRowSelection<ProposalRow>({ selectAll: 'all', canTick })
const pending = (c: Proposal) => c.status === 'PENDING'

const editsOf = (c: Shared, card: Proposal): Edits | null => (c.edits?.id === card.id ? c.edits.edits : null)
const valueOf = (c: Shared, card: Proposal, line: ProposalLine): number => editsOf(c, card)?.[line.productId]?.units ?? line.units

/* ── the words of a card row ── */

/** The end of a snooze comes first: it is what a cut line must still say. */
function skippedWords(card: Proposal, snoozeZone: string): string {
  const reason = card.skipReason ? `Reason: ${card.skipReason}.` : ''
  const snoozed = snoozedCardWords(card, snoozeZone)
  return (snoozed ? [snoozed, reason] : [reason, 'Tomorrow\'s run proposes again unless a rule changes.']).filter(Boolean).join(' ')
}

function words(c: Shared, card: Proposal): { title: string; sub: ReactNode } {
  if (card.status === 'SKIPPED') return { title: `Skipped · ${cardTitle(card)}`, sub: skippedWords(card, c.snoozeZone) }
  if (card.status === 'APPROVED') {
    const draft = c.draftOf(card)
    const w = approvedWords(card, c.outcomes[card.id] ?? null, draft && draft.id === card.planId ? draft : null, c.timeZone, card.decidedBy ?? 'you')
    return { title: w.title, sub: w.line }
  }
  return { title: cardTitle(card), sub: card.status === 'OBSERVED' ? observedSubline(card) : c.phone ? <Subline proposal={card} text={cardSubline(card, c.timeZone, true)} /> : cardSubline(card, c.timeZone) }
}

/* ── the cells ── */

/** A row's cell: the newest row by its id (the grid skips a cell whose value did not change), and the table's state. */
function useRow(p: ICellRendererParams<ProposalRow>): { c: Shared; row: ProposalRow } | null {
  const c = useContext(Ctx)
  return c && p.data ? { c, row: c.rowOf(p.data) } : null
}

function WhyButton({ c, row }: { c: Shared; row: Extract<ProposalRow, { kind: 'line' }> }) {
  const on = c.why.has(row.id)
  return (
    <Button
      variant="link" inline className={`nds-cell-title-link ${s.lineName}`} aria-expanded={on}
      aria-label={`${on ? 'Hide' : 'Show'} why ${n(valueOf(c, row.card, row.line))} units · ${row.line.sku}`}
      title={row.line.name ?? row.line.sku}
      onClickCapture={keepFromGrid}
      onClick={() => c.toggleWhy(row.id)}
    >
      {row.line.name ?? row.line.sku}
    </Button>
  )
}

function ProductCell(p: ICellRendererParams<ProposalRow>) {
  const at = useRow(p)
  if (!at || at.row.kind === 'panel') return null
  const { c, row } = at
  if (row.kind === 'line') return <RowIdentity tree={c.tree} row={row} image={row.line.imageUrl} title={<WhyButton c={c} row={row} />} sku={row.line.sku} />
  const w = words(c, row.card)
  const current = row.card.id === c.currentId
  return (
    <RowIdentity
      tree={c.tree}
      row={row}
      noPhoto
      title={<b className={s.cardTitle} data-proposal={row.card.id} data-current={current || undefined} aria-current={current || undefined} title={w.title}>{w.title}</b>}
      sub={<span className={s.cardSub} title={typeof w.sub === 'string' ? w.sub : cardSubline(row.card, c.timeZone)}>{w.sub}</span>}
    />
  )
}

function StatusPills({ card }: { card: Proposal }) {
  return (
    <span className={s.pills}>
      {card.worstBand && card.status === 'PENDING' && <BandPill band={card.worstBand} />}
      {/* Pending needs no pill: its row has Skip and Approve. */}
      {!pending(card) && <Pill tone={STATUS_TONE[card.status]}>{STATUS_WORDS[card.status]}</Pill>}
    </span>
  )
}

function BandCell(p: ICellRendererParams<ProposalRow>) {
  const at = useRow(p)
  if (!at || at.row.kind === 'panel') return null
  if (at.row.kind === 'card') return <StatusPills card={at.row.card} />
  const band = at.row.line.snapshot?.band
  return band ? <BandPill band={band} /> : <span className={s.muted}>—</span>
}

const lineCell = (draw: (c: Shared, card: Proposal, line: ProposalLine) => ReactNode, ofCard?: (c: Shared, card: Proposal) => ReactNode) =>
  function LineCell(p: ICellRendererParams<ProposalRow>) {
    const at = useRow(p)
    if (!at || at.row.kind === 'panel') return null
    return <>{at.row.kind === 'line' ? draw(at.c, at.row.card, at.row.line) : ofCard?.(at.c, at.row.card)}</>
  }

const Cover = lineCell((c, card, line) => <CoverCell line={line} value={valueOf(c, card, line)} />)
const Runway = lineCell((c, card, line) => <RunwayCell line={line} value={valueOf(c, card, line)} proposal={card} phone={false} />, (_c, card) => {
  // Whose send waits for own stock: said on the closed row too.
  const waits = card.status === 'PENDING' ? waitsWords(card) : null
  return waits && <span className={s.waits} title={waits}>{waits}</span>
})
const Ours = lineCell(
  (c, card, line) => <span onClickCapture={keepFromGrid}>{oursOf(c, card, line)}</span>,
  (c, card) => (card.status === 'PENDING' || card.status === 'OBSERVED' ? <span className={s.oursN}>{n(totalOf(c, card))}</span> : null),
)
const Amazon = lineCell((c, card, line) => <AmazonMeter line={line} value={valueOf(c, card, line)} inRow />)

function oursOf(c: Shared, card: Proposal, line: ProposalLine) {
  return <OursCell line={line} value={valueOf(c, card, line)} onUnits={editsOf(c, card) ? (units) => c.onSetEdit(line.productId, { units }) : null} />
}
const totalOf = (c: Shared, card: Proposal): number => { const e = editsOf(c, card); return e ? editedTotal(card, e) : card.units }

/** Why Approve waits: a write runs, the person may not, or a changed number has no reason yet. Both ways to approve keep to it. */
function approveHeld(c: Shared, card: Proposal): string | null {
  const edits = editsOf(c, card)
  return c.heldReason ?? (c.busy ? 'Working…' : null) ?? (edits && changedLines(card, edits).some((x) => !x.reason) ? COPY.reasonNeeded : null)
}

/** A card's buttons: Skip and Approve; decided here: Undo and its draft. */
function CardButtons({ c, card }: { c: Shared; card: Proposal }) {
  const working = c.heldReason ?? (c.busy ? 'Working…' : null)
  if (card.status === 'OBSERVED') return <Button variant="secondary" size="sm" touch={c.phone} heldReason={COPY.observedHeld}>{COPY.approveObserved}</Button>
  if (!pending(card)) {
    return (
      <>
        <Button variant="secondary" size="sm" touch={c.phone} onClick={() => c.onUndo(card)} heldReason={working}><Undo2 size={14} aria-hidden /> {COPY.undo}</Button>
        {card.status === 'APPROVED' && card.planId && <Button variant="primary" size="sm" touch={c.phone} onClick={() => c.onOpenDraft(card.planId!)}><ArrowRight size={14} aria-hidden /> {COPY.open}</Button>}
      </>
    )
  }
  const total = totalOf(c, card)
  return (
    <>
      <SkipMenu
        label={<><ChevronDown size={14} aria-hidden /> {COPY.skip}</>}
        ariaLabel={`Skip ${cardTitle(card)}`}
        items={skipItems((r) => c.onSkip([{ card, productIds: null }], r), () => c.ask({ id: card.id }), { skus: activeLines(card).length, ask: () => c.onSnooze([{ card, productIds: null }]) })}
        open={c.skipOpen === card.id}
        onOpenChange={(o) => c.onSkipOpen(o ? card.id : null)}
        phone={c.phone}
      />
      <Button variant="primary" size="sm" touch={c.phone} onClick={() => c.onApprove(card)} heldReason={approveHeld(c, card)}>
        <Check size={14} aria-hidden /> {c.phone ? COPY.approvePhone(total) : COPY.approveShort(total)}
      </Button>
    </>
  )
}

function LineSkip({ c, row }: { c: Shared; row: Extract<ProposalRow, { kind: 'line' }> }) {
  if (!pending(row.card)) return null
  const target = { card: row.card, productIds: [row.line.productId] }
  return (
    <SkipMenu
      label={<X size={14} aria-hidden />}
      icon
      ariaLabel={COPY.skipLine(row.line.sku)}
      items={skipItems((r) => c.onSkip([target], r), () => c.ask({ id: row.id }), { skus: 1, ask: () => c.onSnooze([target]) })}
      phone={c.phone}
    />
  )
}

function ActionCell(p: ICellRendererParams<ProposalRow>) {
  const at = useRow(p)
  if (!at || at.row.kind === 'panel') return null
  return <span className={s.rowActions} data-card-actions={at.row.kind === 'card' ? at.row.card.id : undefined} onClickCapture={keepFromGrid}>{at.row.kind === 'card' ? <CardButtons c={at.c} card={at.row.card} /> : <LineSkip c={at.c} row={at.row} />}</span>
}

const COLUMNS: ColDef<ProposalRow>[] = [
  { colId: 'product', headerName: 'Proposal', minWidth: 270, flex: 3, cellRenderer: ProductCell },
  { colId: 'band', headerName: 'Band', width: 104, cellRenderer: BandCell },
  { colId: 'cover', headerName: 'Cover now → after', width: 128, cellRenderer: Cover },
  { colId: 'runway', headerName: 'Runway (days from today)', minWidth: 168, flex: 1, cellRenderer: Runway },
  { colId: 'ours', headerName: 'Ours', width: 150, cellRenderer: Ours, suppressKeyboardEvent: rendererOwnsKeyboard },
  { colId: 'amazon', headerName: 'Amazon says vs ours', minWidth: 160, flex: 2, cellRenderer: Amazon },
  { colId: 'actions', headerName: '', width: 286, pinned: 'right', lockPinned: true, resizable: false, cellRenderer: ActionCell },
]
const DEFAULT_COL: ColDef<ProposalRow> = { sortable: false, suppressHeaderMenuButton: true, suppressMovable: true, valueGetter: (p) => p.data?.id }

const CARD_COLUMNS: ColDef<ProposalRow>[] = [
  { colId: 'title', headerName: 'Proposal', valueGetter: (p) => (p.data?.kind === 'line' ? p.data.line.name ?? p.data.line.sku : p.data ? cardTitle(p.data.card) : '') },
  { colId: 'status', headerName: '' },
  { colId: 'sub', headerName: 'SKU' },
  { colId: 'numbers', headerName: 'Units' },
  { colId: 'foot', headerName: '' },
]

export function ProposalTable(props: ProposalTableProps) {
  const { cards, open, onToggle, phone, edits, onSkip } = props
  const [why, setWhy] = useState<ReadonlySet<string>>(new Set())
  const [other, setOther] = useState<OtherFor | null>(null)
  const [ticked, setTicked] = useState<readonly string[]>([])
  const grid = useRef<GridApi<ProposalRow> | null>(null)
  const toggleWhy = useCallback((id: string) => setWhy((w) => { const next = new Set(w); if (!next.delete(id)) next.add(id); return next }), [])

  const otherId = other && 'id' in other ? other.id : null
  const rows = useMemo<ProposalRow[]>(() => cardRows(cards), [cards])
  const changed = useMemo(() => {
    const card = edits && cards.find((c) => c.id === edits.id)
    return new Map(card ? changedLines(card, edits.edits).map((x) => [lineId(card.id, x.line.productId), x.units] as const) : [])
  }, [edits, cards])
  const changedIds = [...changed.keys()].join(' ')
  const childrenOf = useCallback((r: ProposalRow) => {
    const under = new Set(changedIds.split(' '))
    return underCard(r.card, {
      band: pending(r.card) || r.card.status === 'OBSERVED',
      panelOf: (l) => { const id = lineId(r.card.id, l.productId); return why.has(id) || under.has(id) || otherId === id },
    })
  }, [why, changedIds, otherId])
  const tree = useChildRows<ProposalRow>({
    rows, rowId: rowIdOf, hasChildren: hasLines, childrenOf, open,
    onToggle: (r, next) => onToggle(r.card, next),
    linesWords: (r) => { const k = tableLines(r.card).length; return `${k} SKU${k === 1 ? '' : 's'}` },
    nameOf: (r) => cardTitle(r.card),
  })
  const gridProps = usePanelRows(tree.gridProps, isPanel)
  const byId = useMemo(() => new Map(tree.list.map((r) => [r.id, r])), [tree.list])
  const c: Shared = { ...props, tree: tree.control, rowOf: (r) => byId.get(r.id) ?? r, why, toggleWhy, ask: setOther }

  // The ticks: only rows on the screen count, so a filter, a closed card or a newer read never skips what is not seen.
  const tickedSet = useMemo(() => new Set(ticked), [ticked])
  const targets = skipTargets(tree.data, tickedSet)
  const clear = useCallback(() => { grid.current?.deselectAll(); setTicked([]); setOther(null) }, [])
  const asksTicks = !!other && 'ticks' in other
  useEffect(() => { if (asksTicks && targets.length === 0) setOther(null) }, [asksTicks, targets.length])
  const working = props.heldReason ?? (props.busy ? 'Working…' : null)
  const skipTicked = (reason: string) => { onSkip(targets, reason); clear() }
  const bulk = targets.length > 0 && (
    working
      ? <Button size="sm" touch={phone} heldReason={working}><ChevronDown size={14} aria-hidden /> {COPY.skip}</Button>
      : <SkipMenu label={<><ChevronDown size={14} aria-hidden /> {COPY.skip} {skipWords(targets)}</>} items={skipItems(skipTicked, () => setOther({ ticks: true }), { skus: snoozeLines(targets).length, ask: () => props.onSnooze(targets) })} phone={phone} />
  )
  const askTicks = asksTicks && targets.length > 0 && (
    <div className={s.askTicks}><OtherReason question={`Why skip ${skipWords(targets)}?`} heldReason={working} onSkip={skipTicked} onCancel={() => setOther(null)} /></div>
  )

  const otherAsk = (target: SkipTarget, question: string) => (
    <OtherReason question={question} heldReason={working} onSkip={(r) => { setOther(null); onSkip([target], r) }} onCancel={() => setOther(null)} />
  )
  const drawPanel = (id: string): ReactNode => {
    const r = byId.get(id)
    if (!r || r.kind !== 'panel') return null
    const { card, line } = r
    const mine = editsOf(c, card)
    if (!line) {
      return (
        <CardBand
          proposal={card} draft={props.draftOf(card)} phone={phone} heldReason={props.heldReason} editing={!!mine}
          onEdit={() => props.onEdit(card)} onCancelEdit={props.onCancelEdit} onOpenDraft={props.onOpenDraft}
          onNewDraft={() => props.onApprove(card, true)} newDraftHeld={approveHeld(c, card)}
          other={otherId === card.id ? otherAsk({ card, productIds: null }, 'Why skip?') : null}
        />
      )
    }
    const key = lineId(card.id, line.productId)
    const units = changed.get(key)
    const edit = mine?.[line.productId]
    return (
      <LineBand
        proposal={card} line={line} timeZone={props.timeZone} phone={phone}
        changed={units != null && edit ? { units, edit } : null}
        onEdit={(change) => props.onSetEdit(line.productId, change)}
        why={why.has(key)}
        edited={edit?.units ?? null}
        other={otherId === key ? otherAsk({ card, productIds: [line.productId] }, `Why take ${line.sku} out?`) : null}
      />
    )
  }

  const count = <><b>{cards.length}</b> {cards.length === 1 ? 'proposal' : 'proposals'}</>
  const onGridReady = useCallback<NonNullable<NexusGridProps<ProposalRow>['onGridReady']>>((e) => { grid.current = e.api; e.api.setGridAriaProperty('label', 'Proposals') }, [])
  const onSelectionChanged = useCallback<NonNullable<NexusGridProps<ProposalRow>['onSelectionChanged']>>((e) => setTicked(e.api.getSelectedRows().map((r) => r.id)), [])
  const onRowClicked = useCallback<NonNullable<NexusGridProps<ProposalRow>['onRowClicked']>>((e) => { if (e.data?.kind === 'line') toggleWhy(e.data.id) }, [toggleWhy])

  if (phone) {
    const fields: Record<string, CardFieldOverride<ProposalRow>> = {
      title: { role: 'title', draw: (r) => (r.kind === 'line' ? <WhyButton c={c} row={r} /> : <b data-proposal={r.card.id}>{words(c, r.card).title}</b>) },
      status: { role: 'aside', draw: (r) => (r.kind === 'card' ? <StatusPills card={r.card} /> : null) },
      sub: { role: 'subtitle', draw: (r) => <span className="nds-cell-sub">{r.kind === 'line' ? r.line.sku : words(c, r.card).sub}</span> },
      numbers: {
        role: 'subtitle',
        draw: (r) => (r.kind !== 'line' ? null : (
          <span className={s.phoneLine}>
            <span className={s.phoneLineTop}>{oursOf(c, r.card, r.line)}{r.line.snapshot?.band && <BandPill band={r.line.snapshot.band} />}<span>Cover <CoverCell line={r.line} value={valueOf(c, r.card, r.line)} /></span></span>
            {!(editsOf(c, r.card) && !isWaiting(r.line)) && <RunwayCell line={r.line} value={valueOf(c, r.card, r.line)} proposal={r.card} phone />}
            <AmazonMeter line={r.line} value={valueOf(c, r.card, r.line)} />
          </span>
        )),
      },
      foot: { role: 'footer', hideWhileSelecting: true, draw: (r) => <span className={s.rowActions} data-card-actions={r.kind === 'card' ? r.card.id : undefined}>{r.kind === 'card' ? <CardButtons c={c} card={r.card} /> : r.kind === 'line' ? <LineSkip c={c} row={r} /> : null}</span> },
    }
    return (
      <Ctx.Provider value={c}>
        {askTicks}
        <GridCardList<ProposalRow>
          touch
          label="Proposals"
          count={count}
          rows={tree.list}
          rowId={rowIdOf}
          columns={CARD_COLUMNS}
          fields={fields}
          photo={photoOf}
          tree={{ ...tree.cardTree, note: (r) => (isPanel(r) ? drawPanel(r.id) : tree.cardTree.note(r)) }}
          selection={cards.some(pending) ? { selected: ticked, onChange: setTicked, actions: bulk } : undefined}
          isRowSelectable={(r) => (canTick(r) ? null : 'Only a pending proposal can be skipped')}
        />
      </Ctx.Provider>
    )
  }

  return (
    <Ctx.Provider value={c}>
      <PanelDraw value={drawPanel}>
        <GridCard>
          {targets.length > 0 ? (
            <GridToolbar count={<><b>{skipWords(targets)}</b> ticked</>} right={<Button size="sm" variant="quiet" onClick={clear}>Clear</Button>}>
              <GridSelectionActions>{bulk}</GridSelectionActions>
            </GridToolbar>
          ) : <GridToolbar count={count} />}
          {askTicks}
          <NexusGrid<ProposalRow>
            density="compact"
            rows="two-line"
            domLayout="autoHeight"
            suppressCellFocus={false}
            columnDefs={COLUMNS}
            defaultColDef={DEFAULT_COL}
            rowSelection={SELECTION}
            onGridReady={onGridReady}
            onSelectionChanged={onSelectionChanged}
            onRowClicked={onRowClicked}
            {...gridProps}
          />
        </GridCard>
      </PanelDraw>
    </Ctx.Provider>
  )
}
