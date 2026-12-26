'use client'

/** The view "Rules" of a money page: its rules in one list. A new mode is a draft until "Look and save"; a press on a row opens its window. */
import { useMemo, useRef } from 'react'
import { Archive, ArchiveRestore, ArrowDownRight, ArrowUpRight, Plus, ShieldAlert } from 'lucide-react'
import { EmptyState, Menu, useNarrow, type MenuItemDef } from '@/design-system/components'
import type { FilterDimension } from '@/design-system/patterns'
import { ModeCell, modeColumn, type ColDef, type ICellRendererParams, type ModeCellParams } from '@/design-system/grid'
import { Button, Tag, Tooltip } from '@/design-system/primitives'
import { useRouter } from '@/lib/workspaces/navigation'
import { AdsLink, ChannelMark, marketName } from '../../_frame'
import { ListCard } from '../../_parts/ListCard'
import { Name } from '../../_parts/money/Fit'
import { Num2 } from '../../_parts/money/parts'
import { headRoom } from '../../_parts/money/room'
import { MODES, MODE_WORD, type BidMode } from '../bid/rules/bidRulesModel'
import { relativeWords, whenSaid } from '../dayparting/_model/clock'
import { listHref, makerHref } from '../_maker/kinds'
import { changesCell, heldMode, helped, holdOf, lineFacts, modesForMany, notHelpedYet, nextCheck, type MoneyKind, type RuleLine } from './rules'
import type { RuleTasks } from './RuleTasks'
import { NEEDS_MONEY } from '../../_shared/whole'
import './money-rules.css'

const STEPS = MODES.map((m) => ({ value: m, label: MODE_WORD[m] }))
type Cell = { data: RuleLine }
interface Doing { kind: MoneyKind }
const LIST: Record<MoneyKind, string> = { budget: '/marketing/ads/rules-automation/budget', placement: '/marketing/ads/rules-automation/placement' }

function Mode(p: ICellRendererParams<RuleLine> & ModeCellParams<RuleLine>) {
  const l = p.data
  if (!l) return null
  const hold = l.pending ? null : holdOf(l.rule)
  if (l.rule.archived) return <span className="ads-muted">Archived</span>
  return !hold ? <ModeCell {...p} /> : <span className="ads-mr-mode"><ModeCell {...p} /><Tooltip label={<><b>{hold.title}</b> {hold.why}</>} portal><em tabIndex={-1} data-low={hold.less || undefined}><ShieldAlert size={11} aria-hidden /><span>{hold.less ? `Now ${l.rule.mode.acts === 'OFF' ? 'nothing' : MODE_WORD[l.rule.mode.acts]}` : hold.title}</span></em></Tooltip></span>
}
/** Orders are longer than an ACoS ("1,204 → 1,310 orders ↗ +106"): the column has room for them where a line shows them. */
const columns = (x: { current: Doing }, orders: boolean): ColDef<RuleLine>[] => ([
  { colId: 'name', headerName: 'Rule', flex: 1, minWidth: 260, cellClass: CELL, autoHeight: true, valueGetter: (p) => p.data?.name, cellRenderer: ({ data: l }: Cell) => <span className="ads-mr-n"><ChannelMark channel="amazon" size={16} /><span className="ads-two-line"><b><Name full={l.name} /></b><em>{l.says}</em></span></span> },
  { width: 184, ...modeColumn<RuleLine>('mode', { header: 'Mode', steps: STEPS, value: (l) => l.mode, heldOption: (l, step) => heldMode(l.rule, step), lockReason: (l) => (l.rule.archived ? 'Archived: bring it back first' : null), pending: (l) => l.pending }), cellClass: CELL, cellRenderer: Mode },
  { colId: 'waiting', headerName: 'For you', width: 104, cellClass: CELL, valueGetter: (p) => p.data?.rule.waiting ?? 0, cellRenderer: ({ data: l }: Cell) => (l.rule.waiting ? <Tag tone="warning">{l.rule.waiting} waiting</Tag> : <span className="ads-muted">0</span>) },
  { colId: 'changes', headerName: 'Changes 7 d', width: 152, type: 'rightAligned', cellClass: CELL, valueGetter: (p) => p.data?.rule.last7d.changed, cellRenderer: ({ data: l }: Cell) => { const c = changesCell(l.rule); return <Num2 right v={c.n} s={c.under} /> } },
  { colId: 'effect', headerName: 'ACoS before → now', width: orders ? 256 : 192, cellClass: CELL, valueGetter: (p) => { const h = helped(p.data?.rule.effect ?? null); return h ? h.to - h.from : null }, cellRenderer: ({ data: l }: Cell) => { const h = helped(l.rule.effect), u = h?.what === 'acos' ? '%' : ''; return !h ? <span className="ads-muted" title={notHelpedYet(l.rule)}>Not known yet</span> : <span className="ads-mr-chg" title={h.what === 'acos' ? 'ACoS of the campaigns it changed' : l.rule.effect?.before.acosPct === undefined ? `${NEEDS_MONEY}: these are orders` : 'No sale on one side: these are orders'}>{h.from}{u} → <b>{h.to}{u}</b>{h.what === 'orders' && ' orders'}{h.to !== h.from && <em data-good={h.good ?? undefined}>{h.to > h.from ? <ArrowUpRight size={12} aria-hidden /> : <ArrowDownRight size={12} aria-hidden />}{h.to > h.from ? '+' : '−'}{Math.abs(h.to - h.from)}{u && ' pts'}</em>}</span> } },
  { colId: 'camps', headerName: 'Works on', width: 124, cellClass: CELL, valueGetter: (p) => p.data?.rule.campaignIds.length, cellRenderer: ({ data: l }: Cell) => <AdsLink className="ads-link" href={`${LIST[x.current.kind]}?rule=${l.id}&tab=what`}>{l.rule.campaignIds.length} {l.rule.campaignIds.length === 1 ? 'campaign' : 'campaigns'}</AdsLink> },
  { colId: 'market', headerName: 'Market', width: 104, hide: true, valueGetter: (p) => (p.data?.rule.market ? marketName(p.data.rule.market) : 'All') },
  { colId: 'last', headerName: 'Last check', width: 124, hide: true, valueGetter: (p) => p.data?.rule.lastRunAt ?? null, valueFormatter: (p) => (p.value ? relativeWords(p.value as string) : 'Never yet') },
  { colId: 'next', headerName: 'Next check', width: 150, hide: true, valueGetter: (p) => (p.data ? nextCheck(p.data.rule) : '') },
  { colId: 'looks', headerName: 'Looks at', width: 196, hide: true, valueGetter: (p) => p.data && lineFacts.looks(p.data) },
  { colId: 'checks', headerName: 'Checks', width: 170, hide: true, valueGetter: (p) => p.data && lineFacts.checks(p.data) },
  { colId: 'usedmin', headerName: 'Budget used', width: 140, hide: true, valueGetter: (p) => p.data && lineFacts.used(p.data) },
  { colId: 'acosmax', headerName: 'ACoS asked', width: 140, hide: true, valueGetter: (p) => p.data && lineFacts.acos(p.data) },
  { colId: 'cap', headerName: 'Most campaigns a day', width: 170, hide: true, valueGetter: (p) => p.data && lineFacts.cap(p.data) },
  { colId: 'limits', headerName: 'Lowest and highest', width: 160, hide: true, valueGetter: (p) => p.data && lineFacts.limits(p.data) },
  { colId: 'made', headerName: 'Made', width: 130, hide: true, valueGetter: (p) => p.data?.rule.rule.createdAt ?? null, valueFormatter: (p) => (p.value ? whenSaid(p.value as string) : '–') },
] satisfies ColDef<RuleLine>[]).map((c): ColDef<RuleLine> => ({ ...headRoom(c), equals: () => false }))

/** A cell never draws over the next one: its words end in dots, or its column is wide enough. */
const CELL = 'nds-ag-cell nds-ag-cell-clip'
export interface RulesViewProps {
  kind: MoneyKind
  /** After the filters; null: still read. */
  lines: RuleLine[] | null; total: number; archivedCount: number; archived: boolean
  views: { views: { value: string; label: string }[]; view: string; onView: (v: string) => void }
  filters: FilterDimension[]; more: FilterDimension[]; onClear: () => void
  onMode: (l: RuleLine, next: BidMode) => void
  tasks: RuleTasks; open: (id: string, tab?: string) => void; held: string | null; newHref: string; onArchived: (on: boolean) => void
}
export function RulesView(p: RulesViewProps) {
  const router = useRouter(), phone = useNarrow(), doing = useRef<Doing>({ kind: p.kind })
  const orders = (p.lines ?? []).some((l) => helped(l.rule.effect)?.what === 'orders'), cols = useMemo(() => columns(doing, orders), [orders])
  const menu = (l: RuleLine): MenuItemDef[] => {
    const open = (id: string, label: string, tab?: string): MenuItemDef => ({ id, label, onSelect: () => p.open(l.id, tab) })
    const shut = p.held ? { disabled: true, description: p.held } : {}, last: MenuItemDef[] = [{ id: 's', separator: true }, l.rule.archived ? { id: 'b', label: 'Bring back…', ...shut, onSelect: () => p.tasks.askBack([l.id]) } : { id: 'x', label: 'Archive…', ...shut, onSelect: () => p.tasks.askArchive([l.id]) }, { id: 'd', label: 'Delete for ever…', tone: 'danger' as const, ...shut, onSelect: () => p.tasks.askDelete([l.id]) }]
    if (l.rule.archived) return [open('o', 'Open'), open('h', 'History', 'history'), ...last]
    return [open('o', 'Open'), { id: 'e', label: p.held ? 'Look at the rule' : 'Change the rule…', onSelect: () => router.push(makerHref(p.kind, { ruleId: l.id })) }, ...(l.rule.waiting ? [open('w', `Waiting (${l.rule.waiting})`, 'waiting')] : []), open('t', 'Try it now', 'try'), open('h', 'History', 'history'), open('i', 'Did it help?', 'help'), { id: 'c', label: 'Copy…', ...shut, onSelect: () => router.push(`${makerHref(p.kind)}?copy=${encodeURIComponent(l.id)}`) }, ...last]
  }
  return (
    <ListCard<RuleLine> key={p.archived ? 'archived' : 'rules'} noun={p.archived ? 'archived rules' : 'rules'} remember={`money-rules-${p.kind}`} rows={p.lines} total={p.total} cols={cols} kind="two-line" pager={false} {...p.views}
      searchIn={(l) => `${l.name} ${l.says} ${l.rule.market ?? ''}`} onOpen={(l) => p.open(l.id)} hrefOf={(l) => listHref(p.kind, { rule: l.id })} rowMenu={menu} rowMenuName={(l) => `More for ${l.name}`} filters={p.filters} more={p.more} onClear={p.onClear}
      handlers={{ onMode: p.held ? undefined : (l: RuleLine, next: string) => p.onMode(l, next as BidMode) }}
      nothing={<EmptyState title={p.archived ? 'The archive is empty' : 'Nothing fits these filters'} description={p.archived ? 'A rule you archive waits here.' : 'Take one away, or clear them all.'} action={p.archived ? <Button size="sm" onClick={() => p.onArchived(false)}>Back to the rules</Button> : <Button size="sm" onClick={p.onClear}>Clear the filters</Button>} />}
      actions={p.archived ? <Button size="sm" onClick={() => p.onArchived(false)}>Back to the rules</Button> : p.held ? <Button size="sm" variant="primary" heldReason={p.held}><Plus size={14} aria-hidden /> New rule</Button> : <Button size="sm" variant="primary" asChild><AdsLink href={p.newHref}><Plus size={14} aria-hidden /> New rule</AdsLink></Button>}
      bulk={(ls) => { const ids = ls.map((l) => l.id); return p.archived ? <><Button size="sm" heldReason={p.held} onClick={() => p.tasks.askBack(ids)}><ArchiveRestore size={13} aria-hidden /> Bring back…</Button><Button size="sm" heldReason={p.held} onClick={() => p.tasks.askDelete(ids)}>Delete for ever…</Button></> : <>
        {p.held ? <Button size="sm" heldReason={p.held}>Set mode…</Button> : <Menu label="Set mode…" triggerProps={{ className: 'nds-btn sm' }} items={modesForMany(ls.map((l) => l.rule)).map((o) => ({ id: o.value, label: o.label, disabled: !!o.held, description: o.held ?? o.note ?? undefined, onSelect: () => { for (const l of ls) p.onMode(l, o.value) } }))} />}
        <Button size="sm" heldReason={p.held} onClick={() => p.tasks.askArchive(ids)}><Archive size={13} aria-hidden /> Archive…</Button><Button size="sm" heldReason={p.held} onClick={() => p.tasks.askDelete(ids)}>Delete for ever…</Button></> }}
      card={{ waiting: { role: 'hidden' }, camps: { role: 'hidden' }, ...(phone ? { mode: { draw: (l) => (l.rule.archived ? 'Archived' : MODE_WORD[l.mode.set]) } } : {}) }} cardSub={(l) => l.says} cardMeta={(l) => (l.rule.waiting ? <Tag tone="warning">{l.rule.waiting} waiting</Tag> : null)} />
  )
}
