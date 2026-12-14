'use client'

/**
 * Replenishment › By supplier on a phone (board R07P): one card per supplier, the DS card list. "Select" → ticks → the
 * bottom bulk bar (Outbound's pattern). A card's "Lines" opens its lines with the quantity steppers; its button drafts
 * that supplier's PO (or opens the open draft its lines join). Every target is 44 px (`touch`).
 */
import type { ReactNode } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { GridCardList } from '@/design-system/grid/card-list'
import type { ColDef } from '@/design-system/grid'
import { Button, NumberStepper, Pill } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { stepOf, stepQty } from '../_suggestions/bulkModel'
import { URGENCY_TONE, URGENCY_WORDS } from '../_suggestions/suggestionsModel'
import { ContactLinks, SupplierAction, useSupplierVerbs, type SupplierVerbs } from './supplierColumns'
import { fillShort, moqWords, orderByWords, supplierMeta, valueWords, worstWords, type SupplierGroup } from './supplierModel'
import s from './supplier.module.css'

const CARD_COLUMNS: ColDef<SupplierGroup>[] = [
  { colId: 'head', headerName: 'Supplier', valueGetter: p => p.data?.name ?? '' },
  { colId: 'meta', headerName: 'From' },
  { colId: 'order', headerName: 'To order' },
  { colId: 'moq', headerName: 'MOQ' },
  { colId: 'fill', headerName: 'Container' },
  { colId: 'orderBy', headerName: 'Order by' },
  { colId: 'lines', headerName: 'Lines' },
  { colId: 'action', headerName: 'Action' },
]

function PhoneLines({ g, v }: { g: SupplierGroup; v: SupplierVerbs }) {
  return (
    <div className={s.phoneLines}>
      {g.lines.map(l => (
        <div key={l.row.productId} className={s.phoneLine}>
          <span className={s.cellStack}>
            <Link href={v.windowHref(l.row.sku)} scroll={false} className="nds-cardlist-link">{l.row.sku}</Link>
            <span className={s.cellSub}>{l.leftOut ? `${l.leftOut}: left out` : `${URGENCY_WORDS[l.row.urgency]} · suggested ${l.row.reorderQuantity}`}</span>
          </span>
          <NumberStepper value={l.qty} min={0} step={stepOf(l.row)} suffix="u" muted={!!l.leftOut || !!v.heldReason}
            onChange={n => v.setQty(l.row.productId, n <= 0 ? 0 : stepQty(l.row, n))}
            decrementLabel={`Fewer ${l.row.sku}`} incrementLabel={`More ${l.row.sku}`} />
        </div>
      ))}
    </div>
  )
}

function fields(v: SupplierVerbs) {
  return {
    head: {
      role: 'title' as const,
      draw: (g: SupplierGroup): ReactNode => <span className={s.links}><Pill tone={URGENCY_TONE[g.worst]} dot>{URGENCY_WORDS[g.worst]}</Pill><b>{g.name}</b></span>,
    },
    meta: { role: 'subtitle' as const, draw: (g: SupplierGroup) => (g.supplierId ? [supplierMeta(g), worstWords(g)].filter(Boolean).join(' · ') : worstWords(g)) },
    order: { role: 'field' as const, draw: (g: SupplierGroup) => `${g.units.toLocaleString('en-GB')} u · ${valueWords(g)}` },
    moq: { role: 'field' as const, draw: (g: SupplierGroup) => { const m = moqWords(g.moq); return g.supplierId ? [m.label, m.sub].filter(Boolean).join(' · ') : '—' } },
    fill: { role: 'field' as const, draw: (g: SupplierGroup) => fillShort(v.fills[g.key] ? { ...v.fills[g.key], supplierId: g.supplierId ?? '', supplierName: g.name } : g.fill) },
    orderBy: { role: 'field' as const, draw: (g: SupplierGroup) => { const o = orderByWords(g); return <span className={o.late ? s.late : undefined}>{o.words}</span> } },
    lines: {
      role: 'field' as const,
      hideWhileSelecting: true,
      draw: (g: SupplierGroup): ReactNode => {
        const open = v.open === g.key
        return (
          <span className={s.cellStack}>
            <Button touch variant="quiet" aria-expanded={open} onClick={() => v.toggle(g.key)}>
              {open ? <ChevronDown size={15} aria-hidden /> : <ChevronRight size={15} aria-hidden />} {g.lines.length} {g.lines.length === 1 ? 'line' : 'lines'}
            </Button>
            {open && <PhoneLines g={g} v={v} />}
          </span>
        )
      },
    },
    action: {
      role: 'footer' as const,
      hideWhileSelecting: true,
      draw: (g: SupplierGroup): ReactNode => (
        <span className={s.phoneButtons}>
          <SupplierAction g={g} touch />
          {g.supplierId && <ContactLinks info={g.info} touch />}
        </span>
      ),
    },
  }
}

export interface SupplierCardsProps {
  groups: readonly SupplierGroup[] | null
  count: ReactNode
  meta?: ReactNode
  search: ReactNode
  tools: ReactNode
  state: ReactNode
  selected: readonly string[]
  onSelect: (keys: string[]) => void
  actions: ReactNode
}

export function SupplierCards({ groups, count, meta, search, tools, state, selected, onSelect, actions }: SupplierCardsProps) {
  const v = useSupplierVerbs()
  return (
    <GridCardList<SupplierGroup>
      touch
      label="Suppliers"
      rows={groups}
      rowId={g => g.key}
      columns={CARD_COLUMNS}
      fields={fields(v)}
      count={count}
      meta={meta}
      search={search}
      tools={tools}
      state={state}
      selection={{ selected, onChange: onSelect, actions }}
      isRowSelectable={g => (g.supplierId ? (g.openDraft && !g.units ? `Its lines are on ${g.openDraft.poNumber} already` : null) : 'Set a supplier on these SKUs first')}
      linkAs={Link}
    />
  )
}
