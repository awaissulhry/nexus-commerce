'use client'

/**
 * Replenishment › By supplier on a phone (board R07P): one card per supplier, the DS card list. "Select" → ticks → the
 * bottom bulk bar (Outbound's pattern). A card's fold opens its lines as cards under it, each with its quantity (0 leaves it out); its button drafts
 * that supplier's PO (or opens the open draft its lines join). Every target is 44 px (`touch`).
 */
import type { ReactNode } from 'react'
import { GridCardList, type GridCardListTree } from '@/design-system/grid/card-list'
import { SkuTag, type ColDef } from '@/design-system/grid'
import { Pill } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { URGENCY_TONE, URGENCY_WORDS } from '../_suggestions/suggestionsModel'
import { ContactLinks, LineQty, SupplierAction, UrgencyPill, useSupplierVerbs, type SupplierDisplayRow, type SupplierVerbs } from './supplierColumns'
import { fillShort, moqWords, orderByWords, supplierMeta, valueWords, worstWords, type SupplierGroup, type SupplierLine } from './supplierModel'
import s from './supplier.module.css'

const cardColumns = (nameOf: (d: SupplierDisplayRow) => string): ColDef<SupplierDisplayRow>[] => [
  { colId: 'head', headerName: 'Supplier', valueGetter: p => (p.data ? nameOf(p.data) : '') },
  { colId: 'meta', headerName: 'From' },
  { colId: 'order', headerName: 'To order' },
  { colId: 'moq', headerName: 'MOQ' },
  { colId: 'fill', headerName: 'Container' },
  { colId: 'orderBy', headerName: 'Order by' },
  { colId: 'action', headerName: 'Action' },
]

type Draw = (g: SupplierGroup) => ReactNode
type DrawLine = (l: SupplierLine, g: SupplierGroup) => ReactNode

function fields(v: SupplierVerbs) {
  /** A supplier's own drawing, and a line's under it. */
  const of = (supplier: Draw, line: DrawLine = () => null) => (d: SupplierDisplayRow): ReactNode => {
    const g = v.groups.get(d.key)
    if (!g) return null
    if (d.kind === 'supplier') return supplier(g)
    const l = g.lines.find(x => x.row.productId === d.id)
    return l ? line(l, g) : null
  }
  return {
    head: {
      role: 'title' as const,
      draw: of(g => <b>{g.name}</b>, l => <Link href={v.windowHref(l.row.sku)} scroll={false} className="nds-cardlist-link">{l.row.name}</Link>),
    },
    meta: {
      role: 'subtitle' as const,
      draw: of(g => (g.supplierId ? [supplierMeta(g), worstWords(g)].filter(Boolean).join(' · ') : worstWords(g)), l => <SkuTag>{l.row.sku}</SkuTag>),
    },
    order: {
      role: 'field' as const,
      draw: of(g => `${g.units.toLocaleString('en-GB')} u · ${valueWords(g)}`, (l, g) => (g.supplierId
        ? l.leftOut ? `${l.qty} · ${l.leftOut}: left out` : <span className={s.lineQty}><LineQty l={l} /><span className={s.cellSub}>suggested {l.row.reorderQuantity}</span></span>
        : l.qty)),
    },
    moq: { role: 'field' as const, draw: of(g => { const m = moqWords(g.moq); return g.supplierId ? [m.label, m.sub].filter(Boolean).join(' · ') : '—' }) },
    fill: { role: 'field' as const, draw: of(g => fillShort(v.fills[g.key] ? { ...v.fills[g.key], supplierId: g.supplierId ?? '', supplierName: g.name } : g.fill)) },
    orderBy: { role: 'field' as const, draw: of(g => { const o = orderByWords(g); return <span className={o.late ? s.late : undefined}>{o.words}</span> }) },
    action: {
      role: 'footer' as const,
      hideWhileSelecting: true,
      draw: of(g => (
        <span className={s.phoneFoot}>
          {g.supplierId && <span className={s.phoneLinksRow}><ContactLinks info={g.info} /></span>}
          <SupplierAction g={g} />
        </span>
      )),
    },
  }
}

export interface SupplierCardsProps {
  rows: readonly SupplierDisplayRow[] | null
  tree: GridCardListTree<SupplierDisplayRow>
  count: ReactNode
  meta?: ReactNode
  search: ReactNode
  tools: ReactNode
  state: ReactNode
  selected: readonly string[]
  /** How many suppliers are ticked (a tick covers its lines). */
  selectedCount: number
  onSelect: (keys: string[]) => void
  actions: ReactNode
}

export function SupplierCards({ rows, tree, count, meta, search, tools, state, selected, selectedCount, onSelect, actions }: SupplierCardsProps) {
  const v = useSupplierVerbs()
  const lineOf = (d: SupplierDisplayRow) => v.groups.get(d.key)?.lines.find(l => l.row.productId === d.id)
  const photo = (d: SupplierDisplayRow) => { const r = d.kind === 'line' ? lineOf(d)?.row : null; return r ? { src: r.thumbnailUrl ?? r.parentThumbnailUrl ?? null } : null }
  const meter = (d: SupplierDisplayRow) => {
    const r = lineOf(d)?.row
    const g = v.groups.get(d.key)
    return r ? <UrgencyPill r={r} /> : g ? <Pill tone={URGENCY_TONE[g.worst]} dot>{URGENCY_WORDS[g.worst]}</Pill> : null
  }
  // On a phone the tick is the supplier's; a line is left out with quantity 0.
  const held = (d: SupplierDisplayRow) => {
    const g = v.groups.get(d.key)
    if (d.kind !== 'supplier') return 'Tick its supplier'
    if (!g?.supplierId) return 'Set a supplier on these SKUs first'
    return d.tickable ? null : `Its lines are on ${g.openDraft?.poNumber ?? 'a draft'} already`
  }
  return (
    <GridCardList<SupplierDisplayRow>
      touch
      label="Suppliers"
      rows={rows}
      rowId={d => d.id}
      tree={tree}
      photo={photo}
      cardMeta={meter}
      columns={cardColumns(d => lineOf(d)?.row.name ?? v.groups.get(d.key)?.name ?? '')}
      fields={fields(v)}
      count={count}
      meta={meta}
      search={search}
      tools={tools}
      state={state}
      selection={{ selected, count: selectedCount, onChange: onSelect, actions }}
      isRowSelectable={held}
      linkAs={Link}
    />
  )
}
