'use client'

/**
 * ISR v2 ST-8 — the count session's columns (board S07a): tick · Product (→ the product window; a recalled lot in red) ·
 * At start HH:MM (the snapshot) · On hand now (+ "1 fewer since 08:40") · Counted (the field: Enter saves and goes to the
 * next line, leaving it saves, Esc puts the number back; "saving…" / "not saved" under it) · Apply books (counted, with
 * what came and left since, against on hand now: "3 left since you counted") · Status ("−1 booked 09:31 · movement" when applied, the reason when ignored) · Apply / Ignore….
 */
import { memo, useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { IdentityCell, SkuTag, numericColumn, rendererOwnsKeyboard, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Button, Input, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { booksNote, clock, driftWords, signed, type LineRow } from './countsModel'
import s from './counts.module.css'

export interface SessionRow extends LineRow {
  /** The typed count still on screen (waiting, in flight, failed, or saved and not read back). */
  draft: string | null
  saving: boolean
  failed: string | null
  /** Why the line may not be applied or ignored yet (`unsavedWords`): its last number is not on the server. */
  unsaved: string | null
}

export interface SessionGridContext {
  snapshotAt: string
  productHref: (sku: string) => string
  movementHref: (sku: string) => string
  /** The ledger was read: an applied line with no movement booked nothing (the shelf matched). */
  ledgerRead: boolean
  /** Why a line cannot be written now (permission); null = it can. */
  held: string | null
  onRecord: (row: SessionRow, raw: string) => void
  onApply: (row: SessionRow) => void
  onIgnore: (row: SessionRow) => void
}

type Cell = ICellRendererParams<SessionRow, unknown, { ref: RefObject<SessionGridContext> }>

/** Focus the Counted field of the next line on screen after `id` (Enter in a field, as a scanner would). */
function focusNext(id: string) {
  const all = [...document.querySelectorAll<HTMLInputElement>('input[data-count-input]')]
  const at = all.findIndex((el) => el.dataset.countInput === id)
  const next = all[at + 1]
  if (next) { next.focus(); next.select() }
}

const ProductCell = memo(function ProductCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  const title = <Link href={ctx.productHref(data.sku)} className="nds-cell-title-link" scroll={false} title={`Opens the product window (?product=${data.sku})`} onClick={(e) => e.stopPropagation()}>{data.title}</Link>
  const recalled = data.recalledLots.map((lot) => <Tag key={lot} tone="danger" title={`Lot ${lot} is recalled: count it, do not sell it`}>{lot} recalled</Tag>)
  return <IdentityCell image={data.thumbnailUrl} title={title} sub={<><SkuTag>{data.sku}</SkuTag><span className={s.chips}>{recalled}</span></>} />
})

const NowCell = memo(function NowCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  if (data.now == null) return <span className={s.muted} title="On hand now was not read">—</span>
  const d = driftWords(data.drift, ctx.snapshotAt)
  return <span className={s.twoLine} style={{ alignItems: 'flex-end' }}><span className={s.num}>{data.now}</span>{d && <span className={s.sub}>{d}</span>}</span>
})

const CountedCell = memo(function CountedCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  const box = useRef<HTMLInputElement | null>(null)
  const shown = data ? data.draft ?? (data.counted == null ? '' : String(data.counted)) : ''
  const [text, setText] = useState(shown)
  // A newer read or a saved count shows unless the person is typing in this field.
  useEffect(() => { if (document.activeElement !== box.current) setText(shown) }, [shown])
  if (!data || !ctx) return null
  if (!data.editable || ctx.held) {
    return <span className={s.num} title={data.editable ? ctx.held ?? undefined : undefined}>{data.counted == null ? '—' : data.counted}</span>
  }
  // Enter on the same number is a new count when something moved since the first: the shelf was looked at again.
  const commit = (again = false) => { if (text.trim() !== '' && (text !== (data.counted == null ? '' : String(data.counted)) || (again && data.movedSince !== 0))) ctx.onRecord(data, text) }
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { e.preventDefault(); commit(true); focusNext(data.id) }
    else if (e.key === 'Escape') { e.preventDefault(); setText(shown); box.current?.blur() }
  }
  return (
    <span className={s.countLine}>
      <Input
        ref={box}
        size="sm"
        inputMode="numeric"
        className={s.countInput}
        aria-label={`Counted ${data.sku}`}
        data-count-input={data.id}
        value={text}
        placeholder="—"
        onChange={(e) => setText(e.target.value)}
        onBlur={() => commit()}
        onKeyDown={onKeyDown}
        onClick={(e) => e.stopPropagation()}
      />
      {data.saving ? <span className={s.saving}>saving…</span> : data.failed ? <span className={s.notSaved} title={data.failed}>not saved</span> : null}
    </span>
  )
})

const BooksCell = memo(function BooksCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  if (data.status === 'RECONCILED' || data.status === 'IGNORED' || data.books == null) return <span className={s.muted}>—</span>
  // The difference of the number before is no answer to the one typed now.
  if (data.unsaved) return <span className={s.muted} title={data.unsaved}>—</span>
  const note = booksNote(data, ctx.snapshotAt)
  return (
    <span className={s.twoLine} style={{ alignItems: 'flex-end' }}>
      {data.books === 0 ? <span><b>0</b> <span className={s.sub}>nothing to book</span></span> : <span className={data.books < 0 ? s.out : s.in}>{signed(data.books)}</span>}
      {note && <span className={s.sub} title={note}>{note}</span>}
    </span>
  )
})

const StatusCell = memo(function StatusCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  return (
    <span className={s.statusCell}>
      <Tag tone={data.statusTone}>{data.statusWords}</Tag>
      {data.booked && <span className={s.sub}>{data.booked.change === 0 ? 'nothing booked' : `${signed(data.booked.change)} booked`} {clock(data.booked.at)} · <Link href={ctx.movementHref(data.sku)} onClick={(e) => e.stopPropagation()}>movement</Link></span>}
      {data.status === 'RECONCILED' && !data.booked && ctx.ledgerRead && <span className={s.sub}>nothing booked</span>}
      {data.ignoredWhy && <span className={s.sub} title={data.ignoredWhy}>“{data.ignoredWhy}”</span>}
    </span>
  )
})

const ActionCell = memo(function ActionCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  if (!data.canApply && !data.canIgnore) return <span className={s.muted}>—</span>
  // The number typed last is not saved: Apply would book the one before it.
  const wait = data.unsaved
  return (
    <span className={s.actions} onClick={(e) => e.stopPropagation()}>
      {data.canApply && <Button size="sm" variant={data.books ? 'primary' : 'secondary'} heldReason={ctx.held ?? wait ?? (data.now == null ? 'On hand now was not read: refresh first.' : null)} onClick={() => ctx.onApply(data)} aria-label={`Apply ${data.sku}`}>Apply</Button>}
      {data.canIgnore && <Button size="sm" variant="quiet" heldReason={ctx.held ?? wait} onClick={() => ctx.onIgnore(data)} aria-label={`Ignore ${data.sku}`}>Ignore…</Button>}
    </span>
  )
})

export function sessionColumns(snapshotAt: string, blind: boolean): ColDef<SessionRow>[] {
  const cols: ColDef<SessionRow>[] = [
    { colId: 'product', headerName: 'Product', cellRenderer: ProductCell, minWidth: 220, flex: 2 },
    { colId: 'atStart', headerName: `At start ${clock(snapshotAt)}`, valueGetter: (p) => p.data?.atStart, width: 100, ...numericColumn },
    { colId: 'now', headerName: 'On hand now', cellRenderer: NowCell, width: 136, ...numericColumn },
    { colId: 'counted', headerName: 'Counted', cellRenderer: CountedCell, width: 148, suppressKeyboardEvent: rendererOwnsKeyboard },
    { colId: 'books', headerName: 'Apply books', cellRenderer: BooksCell, minWidth: 212, flex: 1, ...numericColumn },
    { colId: 'status', headerName: 'Status', cellRenderer: StatusCell, minWidth: 150, flex: 1 },
    { colId: 'action', headerName: '', cellRenderer: ActionCell, width: 170, pinned: 'right', suppressKeyboardEvent: rendererOwnsKeyboard },
  ]
  return blind ? cols.filter((c) => c.colId !== 'atStart' && c.colId !== 'now' && c.colId !== 'books') : cols
}

export const SESSION_DEFAULT_COLDEF: ColDef<SessionRow> = { sortable: false, resizable: true, suppressHeaderMenuButton: true }
