'use client'

/**
 * Bulk operations › Automation › Rules (AUTO-1, board Automation-rules) — the grid's columns and cells:
 *   ☐ · On (a switch; turning on a price rule is held without 'Price edit') · Name (+ "Then: …") · When (+ conditions) ·
 *   What it changes (a warning pill for live prices or stock) · Last run (+ "Dry run only") · Runs · Daily cap ·
 *   Edit + ⋯ (Show its runs · Delete…)
 */
import { memo } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { Menu } from '@/design-system/components'
import type { ColDef, ICellRendererParams } from '@/design-system/grid'
import { Button, Pill, Toggle } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { dayAndTime } from '../history/historyModel'
import { capWords, changeWords, conditionWords, NOT_LIVE, onlyWrites, thenWords, triggerWords, turnOnHeld, type RuleRow, triggerHeld } from './automationModel'
import s from './automation.module.css'

export interface RuleCellHandlers {
  setOn(row: RuleRow, on: boolean): void
  showRuns(row: RuleRow): void
  remove(row: RuleRow): void
  /** Ids being changed now (their switch is held). */
  busy: ReadonlySet<string>
  canPrice: boolean
  editHref: (id: string) => string
}
export interface RuleCellContext { readonly current: RuleCellHandlers }
type Cell = ICellRendererParams<RuleRow> & { context?: RuleCellContext }

const OnCell = memo(function OnCell({ data, context }: Cell) {
  if (!data || !context) return null
  const held = context.current.busy.has(data.id) ? 'Changing…' : turnOnHeld(data, context.current.canPrice)
  return (
    <Toggle
      size="sm"
      checked={data.enabled}
      aria-label={`${data.enabled ? 'Turn off' : 'Turn on'} ${data.name}`}
      aria-disabled={held ? true : undefined}
      aria-description={held}
      title={held}
      onChange={(next) => { if (!held) context.current.setOn(data, next) }}
    />
  )
})

const NameCell = memo(function NameCell({ data }: Cell) {
  if (!data) return null
  const then = thenWords(data.actions)
  return (
    <span className={`${s.stack}${data.enabled ? '' : ` ${s.dim}`}`}>
      <span className={s.name} title={data.name}>{data.name}</span>
      <span className={s.sub} title={then}>{then}</span>
    </span>
  )
})

const WhenCell = memo(function WhenCell({ data }: Cell) {
  if (!data) return null
  const held = triggerHeld(data.trigger)
  const sub = held ?? conditionWords(data.conditions)
  return (
    <span className={s.stack}>
      <span className={s.text}>{triggerWords(data.trigger)}</span>
      <span className={held ? s.warn : s.sub} title={sub}>{sub}</span>
    </span>
  )
})

const ChangesCell = memo(function ChangesCell({ data }: Cell) {
  if (!data) return null
  const c = changeWords(data)
  return c.pill ? <Pill tone="warning">{c.words}</Pill> : <span className={s.sub}>{c.words}</span>
})

const LastCell = memo(function LastCell({ data }: Cell) {
  if (!data) return null
  const when = data.lastExecutedAt ? dayAndTime(data.lastExecutedAt) : null
  return (
    <span className={s.stack}>
      <span className={`${s.nums}${when ? '' : ` ${s.sub}`}`}>{when ? `${when.day} ${when.time}` : 'Never'}</span>
      {data.dryRun ? <span className={s.sub}>Dry run only</span> : onlyWrites(data) && <span className={s.sub} title={NOT_LIVE}>Only writes down</span>}
    </span>
  )
})

const ActionsCell = memo(function ActionsCell({ data, context }: Cell) {
  if (!data || !context) return null
  return (
    <span className={s.rowActions}>
      <Button asChild size="sm" variant="quiet"><Link href={context.current.editHref(data.id)} aria-label={`Edit ${data.name}`}>Edit</Link></Button>
      <Menu
        align="right"
        label={<MoreHorizontal size={14} aria-hidden />}
        triggerProps={{ 'aria-label': `More actions for ${data.name}` }}
        items={[
          { id: 'runs', label: 'Show its runs', description: 'Opens Runs with this rule only', onSelect: () => context.current.showRuns(data) },
          { id: 'delete', label: 'Delete…', tone: 'danger', onSelect: () => context.current.remove(data) },
        ]}
      />
    </span>
  )
})

/** The columns, in the board's order and widths. The name column takes the room that is left (no dead space). */
export const RULE_COLUMNS: ColDef<RuleRow>[] = [
  { colId: 'on', headerName: 'On', width: 64, cellRenderer: OnCell, sortable: false, resizable: false, suppressHeaderMenuButton: true },
  { colId: 'name', headerName: 'Name', field: 'name', flex: 1, minWidth: 200, cellRenderer: NameCell, sortable: true },
  { colId: 'when', headerName: 'When', width: 250, cellRenderer: WhenCell, valueGetter: (p) => (p.data ? triggerWords(p.data.trigger) : ''), sortable: true },
  { colId: 'changes', headerName: 'What it changes', width: 208, cellRenderer: ChangesCell, valueGetter: (p) => (p.data ? changeWords(p.data).words : ''), sortable: true },
  { colId: 'last', headerName: 'Last run', width: 130, cellRenderer: LastCell, valueGetter: (p) => p.data?.lastExecutedAt ?? '', sortable: true },
  { colId: 'runs', headerName: 'Runs', width: 76, type: 'rightAligned', field: 'executionCount', sortable: true, suppressHeaderMenuButton: true },
  { colId: 'cap', headerName: 'Daily cap', width: 100, type: 'rightAligned', valueGetter: (p) => (p.data ? capWords(p.data.maxExecutionsPerDay) : ''), sortable: false, suppressHeaderMenuButton: true },
  { colId: 'actions', headerName: '', headerTooltip: 'Actions', width: 124, cellRenderer: ActionsCell, sortable: false, resizable: false, suppressHeaderMenuButton: true },
]
/** With less room than all of them need (1280 px) the buttons of a row stay in sight; on a phone they would cover half of the table. */
export const RULE_COLUMNS_PINNED: ColDef<RuleRow>[] = RULE_COLUMNS.map((c): ColDef<RuleRow> => (c.colId === 'actions' ? { ...c, pinned: 'right' } : c))
