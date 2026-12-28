'use client'

/**
 * Outbound › Shipping rules — the grid's columns (board O30ShippingRules): Order · Rule · When the order has · Then ·
 * Matched · On · Action. The cells read what the screen can do now through the grid context (a ref, so the columns stay
 * stable): open the editor, switch a rule, the row menu's writes, and why a write is held.
 */
import { memo, type RefObject } from 'react'
import {
  Bookmark,  ArrowDown, ArrowUp, Copy, Euro, FileText, FlaskConical, Globe, GripVertical, List, MoreHorizontal, Package, PauseCircle, Pencil,
  PenLine, Shield, ShoppingBag, Store, Tag as TagIcon, Trash2, TriangleAlert, Truck, Weight, Zap, type LucideIcon,
} from 'lucide-react'
import { Menu, useNarrow, type MenuItemDef } from '@/design-system/components'
import type { ColDef, ICellRendererParams } from '@/design-system/grid'
import { Button, Tag, Toggle } from '@/design-system/primitives'
import { HEAT_WORDS, LATER_TAG, LATER_TITLE, type Chip, type ChipIcon, type RuleRow } from './rulesModel'
import s from './rules.module.css'

/** What a cell needs from the screen now. */
export interface RulesGridContext {
  edit: (id: string) => void
  toggle: (row: RuleRow) => void
  move: (id: string, dir: -1 | 1) => void
  duplicate: (id: string) => void
  test: () => void
  askDelete: (id: string) => void
  /** Why the writes are held (no permission, a write running); null when they may be pressed. */
  held: string | null
  /** Why Edit is held (no Adjust inventory: the editor cannot be read-only); null when it opens. */
  editHeld: string | null
}
type Cell = ICellRendererParams<RuleRow, unknown, { ref: RefObject<RulesGridContext> }>

/** Each chip's glyph (board O30's icon pills). */
const CHIP_ICON: Record<ChipIcon, LucideIcon> = {
  money: Euro, globe: Globe, store: Store, prime: Zap, sku: TagIcon, lines: List, weight: Weight, hazmat: TriangleAlert, tag: Bookmark, every: ShoppingBag,
  carrier: Truck, service: Package, hold: PauseCircle, signature: PenLine, insure: Shield, box: Package, label: FileText,
}

/**
 * The chips: a glyph and the board's short words ("≥ €500" beside €); the full words ("Total ≥ €500") are the title and
 * what a screen reader reads, so the glyph never carries the meaning alone.
 */
export function Chips({ chips }: { chips: readonly Chip[] }) {
  return (
    <>
      {chips.map((c) => {
        const Icon = c.icon ? CHIP_ICON[c.icon] : null
        const short = c.short && c.short !== c.w
        return (
          <Tag key={c.w} tone={c.tone} title={c.title ?? (short ? c.w : undefined)} className={Icon ? s.pill : undefined}>
            {Icon && <Icon size={12} aria-hidden />}
            {short ? <><span aria-hidden>{c.short}</span><span className="nds-vh">{c.w}</span></> : c.w}
          </Tag>
        )
      })}
    </>
  )
}

const OrderCell = memo(function OrderCell({ data }: Cell) {
  if (!data) return null
  return (
    <span className={s.order}>
      <span className={s.grip} aria-hidden><GripVertical size={14} /></span>
      <span className={s.num}>{data.n}</span>
    </span>
  )
})

export const RuleCell = memo(function RuleCell({ data, context }: Cell) {
  if (!data) return null
  return (
    <div className="nds-cell-identity">
      <div className="nds-cell-identity-meta">
        <div className="nds-cell-title-row">
          <Button variant="link" size="sm" inline heldReason={context?.ref.current?.editHeld} onClick={() => context?.ref.current?.edit(data.rule.id)}>{data.rule.name}</Button>
        </div>
        {data.rule.description && <div className="nds-cell-sub" title={data.rule.description}><span className={s.giveWay}>{data.rule.description}</span></div>}
      </div>
    </div>
  )
})

const WhenCell = memo(function WhenCell({ data }: Cell) {
  if (!data) return null
  return <span className={`${s.chips} ${s.cellChips}`}><Chips chips={data.conds} /></span>
})

const ThenCell = memo(function ThenCell({ data }: Cell) {
  if (!data) return null
  return (
    <span className={`${s.chips} ${s.cellChips}`}>
      <Chips chips={data.acts} />
      {data.hasLater && <Tag tone="warning" title={LATER_TITLE}>{LATER_TAG}</Tag>}
    </span>
  )
})

/** Board O30: a heat dot (matched in the last 7 days / before / never) and the count; the times and the last match in its title. */
export function Matched({ row }: { row: RuleRow }) {
  const n = row.rule.triggerCount ?? 0
  return (
    <span className={s.matched} title={`${row.fired} · ${row.lastWords}`}>
      <span className={s.heat} data-heat={row.heat} aria-hidden />
      <span className={s.matchedN}>{n ? n.toLocaleString('en-GB') : 'never'}</span>
      <span className="nds-vh">{` · ${HEAT_WORDS[row.heat]} · ${row.lastWords}`}</span>
    </span>
  )
}

const MatchedCell = memo(function MatchedCell({ data }: Cell) {
  if (!data) return null
  return <Matched row={data} />
})

export const OnCell = memo(function OnCell({ data, context }: Cell) {
  if (!data) return null
  const held = context?.ref.current?.held ?? null
  const name = `${data.rule.name} on`
  if (held) return <Toggle size="sm" checked={data.rule.isActive} aria-label={name} aria-disabled aria-description={held} />
  return <Toggle size="sm" checked={data.rule.isActive} aria-label={name} onChange={() => context?.ref.current?.toggle(data)} />
})

/** The row menu: Move up · Move down · Duplicate (starts paused) · Test with an order · — · Delete… */
export function rowMenuItems(row: RuleRow, ctx: RulesGridContext | null): MenuItemDef[] {
  const held = ctx?.held ?? null
  const write = (onSelect: () => void, end?: string): Pick<MenuItemDef, 'onSelect' | 'disabled' | 'description'> => {
    const why = held ?? end ?? null
    return why ? { disabled: true, description: why } : { onSelect }
  }
  const id = row.rule.id
  return [
    { id: 'up', label: 'Move up', icon: <ArrowUp size={14} aria-hidden />, ...write(() => ctx?.move(id, -1), row.first ? 'Already the first rule' : undefined) },
    { id: 'down', label: 'Move down', icon: <ArrowDown size={14} aria-hidden />, ...write(() => ctx?.move(id, 1), row.last ? 'Already the last rule' : undefined) },
    { id: 'dup', label: 'Duplicate (starts paused)', icon: <Copy size={14} aria-hidden />, ...write(() => ctx?.duplicate(id)) },
    { id: 'test', label: 'Test with an order', icon: <FlaskConical size={14} aria-hidden />, ...write(() => ctx?.test()) },
    { id: 'sep', separator: true },
    { id: 'del', label: 'Delete…', tone: 'danger', icon: <Trash2 size={14} aria-hidden />, ...write(() => ctx?.askDelete(id)) },
  ]
}

export const ActionCell = memo(function ActionCell({ data, context }: Cell) {
  const narrow = useNarrow()
  if (!data) return null
  const ctx = context?.ref.current ?? null
  return (
    <span className={s.actions}>
      <Button size="sm" className={s.touch} heldReason={ctx?.editHeld} onClick={() => ctx?.edit(data.rule.id)}><Pencil size={13} aria-hidden /> Edit</Button>
      <Menu
        label={<MoreHorizontal size={14} aria-hidden />}
        align="right"
        touch={narrow}
        items={rowMenuItems(data, ctx)}
        triggerProps={{ className: `nds-btn sm ${s.touch}`, 'aria-label': `More for ${data.rule.name}` }}
      />
    </span>
  )
})

export const RULE_COLUMNS: ColDef<RuleRow>[] = [
  { colId: 'order', headerName: 'Order', valueGetter: (p) => p.data?.n ?? 0, cellRenderer: OrderCell, width: 70, minWidth: 70, resizable: false },
  // Board O30ShippingRules at 1440: Order 70 · Rule ~300 · When ~200 · Then ~350 (its chips on one line) · Matched ~150 ·
  // On 60 · Action 140.
  { colId: 'rule', headerName: 'Rule', valueGetter: (p) => p.data?.rule.name ?? '', cellRenderer: RuleCell, minWidth: 240, flex: 3 },
  { colId: 'when', headerName: 'When the order has', valueGetter: (p) => p.data?.conds.map((c) => c.w).join(' · ') ?? '', cellRenderer: WhenCell, minWidth: 190, flex: 2.1, autoHeight: true },
  { colId: 'then', headerName: 'Then', valueGetter: (p) => p.data?.acts.map((c) => c.w).join(' · ') ?? '', cellRenderer: ThenCell, minWidth: 320, flex: 3.4, autoHeight: true },
  { colId: 'matched', headerName: 'Matched', valueGetter: (p) => p.data?.rule.triggerCount ?? 0, cellRenderer: MatchedCell, minWidth: 100, flex: 0.9 },
  { colId: 'on', headerName: 'On', valueGetter: (p) => p.data?.rule.isActive ?? false, cellRenderer: OnCell, width: 60, minWidth: 60, resizable: false },
  { colId: 'action', headerName: 'Action', cellRenderer: ActionCell, width: 140, minWidth: 140, resizable: false },
]
export const RULE_DEFAULT_COLDEF: ColDef<RuleRow> = { suppressHeaderMenuButton: true, sortable: false }
