'use client'

/**
 * The view Rules: every bid rule in one list, the Brain above them. A new mode is a draft until "Look and save"; a press on a
 * row opens its window. The saved views and columns are the ones of the page before (`ads-bid-rules`): each column keeps the
 * name they know.
 */
import { useMemo, useRef, type MutableRefObject, type ReactNode } from 'react'
import { Archive, ArchiveRestore, ArrowDownRight, ArrowUpRight, Bot, Plus, ShieldAlert } from 'lucide-react'
import { EmptyState, Menu, type MenuItemDef } from '@/design-system/components'
import type { FilterDimension } from '@/design-system/patterns'
import { GridViewsMenu, keepFromGrid, ModeCell, modeColumn, useGridState, type ColDef, type GridStateKey, type ModeCellParams, type ICellRendererParams } from '@/design-system/grid'
import { Button, Tag, Tooltip } from '@/design-system/primitives'
import { useNarrow } from '@/design-system/components/useNarrow'
import { getBackendUrl } from '@/lib/backend-url'
import { useRouter } from '@/lib/workspaces/navigation'
import { AdsLink, ChannelMark, marketName } from '../../_frame'
import { ListCard } from '../../_parts/ListCard'
import { SaveBar } from '../../_parts/SaveBar'
import type { ScopeFilter } from '../_shared/scopeFilter/useScopeFilter'
import type { RuleShow } from '../bid/address'
import { actionCellKeys, ownerCellKeys } from '../bid/bids/ownerKeys'
import { columnsBefore } from '../bid/_shared/columnsBefore'
import { dayWords, relWords, whenWords } from '../bid/_shared/format'
import { scopeDims } from '../bid/_shared/scopeDims'
import { MODES, MODE_WORD, heldStep, isBrain, modeLock, plural, worksOn, type BidMode, type BidRuleMode, type BidRuleRow } from '../bid/rules/bidRulesModel'
import { isEbay, NO_WATCH } from './ebayRules'
import { archivable, bulkModeOptions, pickMode, pickModeFor, shownMode, type ModeDraft } from './ruleChanges'
import { changesCell, helpedCell, helpedWhy, modeNote } from './ruleLines'
import { MODE_SAYS } from './RuleParts'
import { RefLinks } from './RefLinks'
import { makerHref } from '../_maker/kinds'
import { EBAY_RULES } from './RuleWindow'
import type { RuleTasks } from './useRuleTasks'

export interface RuleLine { id: string; row: BidRuleRow; mode: BidRuleMode; pending: boolean; place: number | null; /** Why nothing may be changed here. */ block: string | null }
interface Doing { open: (id: string, tab?: string) => void; menu: (l: RuleLine) => MenuItemDef[] }
/** `api`: the grid gives it to a cell; a card on a phone draws the same cell without it. */
type Cell = { data: RuleLine; api?: unknown }

const STEPS = MODES.map((m) => ({ value: m, label: MODE_WORD[m], note: MODE_SAYS[m] }))
const no = <span className="ads-muted">–</span>

/** The mode, and one small line under it when there is something to know. A phone card shows the word: the window has the choice. */
function ModeWithNote(p: ICellRendererParams<RuleLine> & ModeCellParams<RuleLine>) {
  const l = p.data
  if (!l) return null
  const card = !p.api, note = l.pending ? null : l.row.archived ? { text: 'Archived', why: 'It does nothing. You can bring it back.', less: false } : modeNote(l.row)
  if (!note && !card) return <ModeCell {...p} />
  return <span className="ads-b-mode" data-card={card}>{card ? <span>{MODE_WORD[l.mode.set]}</span> : <ModeCell {...p} />}{note && <Tooltip label={note.why} portal><em tabIndex={-1} data-low={note.less}>{!l.row.archived && <ShieldAlert size={11} aria-hidden />} {note.text}</em></Tooltip>}</span>
}
export const Change = ({ v, good, unit = '' }: { v: number; good: boolean | null; unit?: string }) => <span className="ads-b-chg" data-good={good ?? undefined}>{v > 0 ? <ArrowUpRight size={12} aria-hidden /> : <ArrowDownRight size={12} aria-hidden />}{v > 0 ? '+' : '−'}{Math.abs(v)}{unit}</span>

/** The line under a name; on a phone card it stands whole under the name instead. */
const saysOf = (r: BidRuleRow) => (isBrain(r) ? 'Sets the bid that fits your goal, keyword by keyword. No rule needed.' : r.words?.line ?? r.sentence)
/** What the table before showed at its start, and all it had: to know which columns were a person's own choice. */
const BEFORE = { hidden: ['nextRun'], all: ['rule', 'mode', 'portfolios', 'campaigns', 'adGroups', 'last7', 'effect', 'lastRun', 'nextRun', 'market'] }

const columns = (x: MutableRefObject<Doing>, picks: ReadonlyMap<string, boolean>): ColDef<RuleLine>[] => {
  const off = (id: string) => ({ hide: picks.get(id) ?? true }), on = (id: string) => (picks.get(id) ? { hide: true } : {})
  const refs = (kind: 'portfolios' | 'campaigns' | 'adGroups', l: RuleLine): ReactNode => (isEbay(l.row)
    ? kind === 'campaigns' ? (l.row.scope.all ? 'All of the market' : plural(l.row.scope.counts.campaigns, 'campaign')) : no
    : <span onClickCapture={keepFromGrid}><RefLinks row={l.row} kind={kind} set="scope" listLabel={`${l.row.name} works on`} /></span>)
  // A cell says more than its value (refused changes under the count): a rule that changed is drawn again whole.
  return ([
    { colId: 'rule', headerName: 'Rule', flex: 1, minWidth: 280, valueGetter: (p) => p.data?.row.name, cellRenderer: ({ data: l, api }: Cell) => <span className="ads-b-rn">{isBrain(l.row) ? <span className="ic"><Bot size={15} aria-hidden /></span> : <ChannelMark channel={isEbay(l.row) ? 'ebay' : 'amazon'} size={16} />}<span><b title={l.row.name}>{isBrain(l.row) ? 'Nexus Brain' : l.row.name}</b>{!!api && <em title={saysOf(l.row)}>{saysOf(l.row)}</em>}</span></span> },
    { width: 156, ...modeColumn<RuleLine>('mode', { header: 'Mode', steps: STEPS, value: (l) => l.mode, heldOption: (l, step) => (step === 'WATCH' && isEbay(l.row) ? NO_WATCH : heldStep(l.row, step)), lockReason: (l) => modeLock(l.row) ?? l.block, pending: (l) => l.pending }), cellRenderer: ModeWithNote },
    { colId: 'waiting', headerName: 'For you', width: 112, cellClass: 'nds-ag-cell', valueGetter: (p) => p.data?.row.waiting ?? 0, suppressKeyboardEvent: actionCellKeys as ColDef<RuleLine>['suppressKeyboardEvent'], cellRenderer: ({ data: l, api }: Cell) => (!l.row.waiting ? <span className="ads-muted">0</span> : !!api ? <span onClickCapture={keepFromGrid}><Button size="xs" variant="warning" data-cell-action="" aria-label={`${l.row.waiting} waiting for ${l.row.name}: open them`} onClick={() => x.current.open(l.id, 'waiting')}>{l.row.waiting} waiting</Button></span> : <Tag tone="warning">{l.row.waiting} waiting</Tag>) },
    { colId: 'last7', headerName: 'Changes 7 d', width: 132, type: 'rightAligned', cellClass: 'nds-ag-cell ads-b-r', ...on('last7'), valueGetter: (p) => (p.data && !isEbay(p.data.row) ? changesCell(p.data.row).n : null), cellRenderer: ({ data: l }: Cell) => { if (isEbay(l.row)) return <span className="ads-muted" title="eBay rules keep no weekly numbers">Not known</span>; const c = changesCell(l.row); return <span className="ads-b-num" title={c.title}><span>{c.n}</span>{c.under && <em data-bad={c.bad || undefined}>{c.under}</em>}</span> } },
    { colId: 'effect', headerName: 'ACoS before → now', width: 178, cellClass: 'nds-ag-cell', ...on('effect'), valueGetter: (p) => (p.data ? helpedCell(p.data.row)?.by ?? null : null), valueFormatter: (p) => { const h = p.data ? helpedCell(p.data.row) : null; return h ? `${h.from}${h.what === 'acos' ? '%' : ''} → ${h.to}${h.what === 'acos' ? '%' : ' orders'}` : '' }, cellRenderer: ({ data: l }: Cell) => { const h = helpedCell(l.row); if (!h) return <span className="ads-muted" title={isEbay(l.row) ? 'Nobody measures an eBay rule yet' : helpedWhy(l.row)}>Not known yet</span>; const u = h.what === 'acos' ? '%' : ''; return <span className="ads-b-ba">{h.from}{u} → <b>{h.to}{u}</b> {h.by !== 0 && <Change v={h.by} good={h.good} unit={h.what === 'acos' ? ' pts' : ' orders'} />}</span> } },
    { colId: 'campaigns', headerName: 'Works on', width: 134, cellClass: 'nds-ag-cell', ...on('campaigns'), valueGetter: (p) => (p.data ? worksOn(p.data.row, 'campaigns').total : 0), suppressKeyboardEvent: ownerCellKeys as ColDef<RuleLine>['suppressKeyboardEvent'], cellRenderer: ({ data: l }: Cell) => (worksOn(l.row, 'campaigns').total || l.row.scope.all ? <span className="ads-b-works">{refs('campaigns', l)}</span> : isBrain(l.row) ? <span className="ads-muted" title="It looked at no campaign here in 7 days">0 campaigns</span> : <span className="ads-b-bad" title="Its place fits no campaign, so it can do nothing">0 campaigns</span>) },
    { colId: 'order', headerName: 'Order', width: 82, suppressHeaderMenuButton: true, cellClass: 'nds-ag-cell', valueGetter: (p) => (p.data && isBrain(p.data.row) ? 0 : p.data?.place), cellRenderer: ({ data: l }: Cell) => (isBrain(l.row) ? <span className="ads-muted" title="The Brain does not wait for the rules">First</span> : l.place ? <span title="When two rules want the same bid, the lower number goes first">{l.place}</span> : no) },
    { colId: 'market', headerName: 'Market', width: 110, cellClass: 'nds-ag-cell', hide: true, valueGetter: (p) => (p.data?.row.market ? marketName(p.data.row.market) : 'All') },
    { colId: 'lastRun', headerName: 'Last check', width: 124, cellClass: 'nds-ag-cell', hide: true, valueGetter: (p) => p.data?.row.lastRunAt ?? null, valueFormatter: (p) => (p.value ? relWords(p.value as string) : 'Never'), tooltipValueGetter: (p) => (p.data?.row.lastRunAt ? whenWords(p.data.row.lastRunAt) : null) },
    { colId: 'nextRun', headerName: 'Next check', width: 130, cellClass: 'nds-ag-cell', ...off('nextRun'), valueGetter: (p) => p.data?.row.nextRunAt ?? null, valueFormatter: (p) => (p.value ? relWords(p.value as string) : '–'), tooltipValueGetter: (p) => [p.data?.row.nextRunAt ? whenWords(p.data.row.nextRunAt) : null, p.data?.row.schedule].filter(Boolean).join(', ') || null },
    { colId: 'portfolios', headerName: 'Portfolios', width: 150, cellClass: 'nds-ag-cell', hide: true, valueGetter: (p) => p.data?.row.scope.portfolios.map((r) => r.name).join(', '), suppressKeyboardEvent: ownerCellKeys as ColDef<RuleLine>['suppressKeyboardEvent'], cellRenderer: ({ data: l }: Cell) => refs('portfolios', l) },
    { colId: 'adGroups', headerName: 'Ad groups', width: 126, cellClass: 'nds-ag-cell', hide: true, valueGetter: (p) => (p.data ? worksOn(p.data.row, 'adGroups').total || 'All' : ''), suppressKeyboardEvent: ownerCellKeys as ColDef<RuleLine>['suppressKeyboardEvent'], cellRenderer: ({ data: l }: Cell) => refs('adGroups', l) },
    { colId: 'made', headerName: 'Made', width: 126, cellClass: 'nds-ag-cell', hide: true, valueGetter: (p) => p.data?.row.madeAt ?? null, valueFormatter: (p) => (p.value ? dayWords(p.value as string) : '–') },
  ] satisfies ColDef<RuleLine>[]).map((c): ColDef<RuleLine> => ({ ...c, equals: () => false }))
}

const KEEP: readonly GridStateKey[] = ['columnSizing', 'columnOrder', 'columnVisibility', 'sort']
/** What a saved view of this list holds beside its columns. `show: 'on'` is the word of the page before for "not Off". */
interface Page { show?: string | null; archived?: boolean; mode?: string | null }

export interface RulesListProps {
  lines: RuleLine[] | null; brain: RuleLine | null; total: number; archivedCount: number
  viewSwitch: { views: { value: string; label: string }[]; view: string; onView: (v: string) => void }
  filter: ScopeFilter; modes: BidMode[]; shows: RuleShow[]; archived: boolean; q: string
  put: (next: Record<string, string | null>) => void; clearAll: () => void
  draft: ModeDraft; setDraft: (f: (d: ModeDraft) => ModeDraft) => void
  tasks: RuleTasks
  /** Why no rule may change (the permissions); a line has its own reason too (`block`). And why no new one may be made. */
  held: string | null; newHeld: string | null
  /** Where a new rule is made. */
  newHref: string
  open: (id: string, tab?: string) => void; openOrder: (id: string | null) => void
  order: { current: () => string[] }
  /** The rules could not be read and none stand here. */
  unread: boolean
  /** Drawn when the read failed or nothing fits. */
  nothing?: ReactNode
}

export function RulesList(p: RulesListProps) {
  const router = useRouter(), phone = useNarrow(), picks = useMemo(() => columnsBefore('ads-bid-rules', BEFORE.hidden, BEFORE.all), [])
  const edit = (l: RuleLine) => (isEbay(l.row) ? router.push(`${EBAY_RULES}/rules/${encodeURIComponent(l.id.slice(5))}`) : router.push(makerHref('bid', { ruleId: l.id })))
  const menu = (l: RuleLine): MenuItemDef[] => {
    const r = l.row, held = p.held ?? l.block, shut = held ? { disabled: true, description: held } : {}
    const open = (id: string, label: string, tab?: string): MenuItemDef => ({ id, label, onSelect: () => p.open(l.id, tab) })
    if (isBrain(r)) {
      const stop = p.tasks.stopView(r, held)
      return [open('o', 'Open'), open('c', 'Choose its campaigns…', 'camps'), open('h', 'What it did', 'did'), open('k', 'Clashes', 'clash'), open('e', 'Did it help?', 'help'), ...(stop ? [{ id: 's', separator: true as const }, { id: 'x', label: stop.action === 'stop' ? 'Stop the Brain…' : 'Start the Brain again…', disabled: !!stop.held, description: stop.held ?? undefined, onSelect: () => p.tasks.askStop(stop.action, r.stop ?? null) }] : [])]
    }
    if (r.archived) return [open('o', 'Open'), open('h', 'History', 'history'), { id: 's', separator: true }, { id: 'b', label: 'Bring back…', ...shut, onSelect: () => p.tasks.askRestore([r]) }]
    const ebay = isEbay(r)
    return [
      open('o', 'Open'), { id: 'e', label: 'Change the rule…', ...shut, onSelect: () => edit(l) }, ...(r.waiting ? [open('w', `Waiting (${r.waiting})`, 'waiting')] : []), ...(ebay ? [] : [open('t', 'Try it now', 'try')]), open('h', 'History', 'history'), open('i', 'Did it help?', 'help'),
      ...(ebay ? [{ id: 'c', label: 'Copy…', onSelect: () => router.push(`${EBAY_RULES}/rules/new?from=${encodeURIComponent(l.id.slice(5))}`) }] : [{ id: 'p', label: 'Order of the rules…', onSelect: () => p.openOrder(l.id) }, { id: 's', separator: true as const }, { id: 'x', label: 'Archive…', ...shut, onSelect: () => p.tasks.askArchive([r]) }]),
    ]
  }
  const doing = useRef<Doing>({ open: p.open, menu }); doing.current = { open: p.open, menu }
  const cols = useMemo(() => columns(doing, picks), [picks])

  const page = useRef<Page>({}); page.current = { show: p.shows.join(',') || null, archived: p.archived, mode: p.modes.join(',') || null }
  const restoring = useRef(false)
  const views = useGridState<Page>({
    // The list looks new, so what this browser remembers of it starts new; the views a person saved are the same ones.
    surface: 'ads-bid-rules:2', viewsSurface: 'ads-bid-rules', landOnLateDefault: true, baseUrl: getBackendUrl(), persistKeys: KEEP, getPageState: () => page.current,
    applyPageState: (g) => { if (!restoring.current) p.put({ show: g?.show && g.show !== 'on' ? g.show : null, mode: g?.show === 'on' ? 'WATCH,ASK,AUTO' : g?.mode ?? null, archived: g?.archived ? '1' : null }) },
  })
  const saved = useMemo(() => ({ initialState: views.initialState, bind: (api: Parameters<typeof views.bind>[0]) => { restoring.current = true; views.bind(api); restoring.current = false } }), [views])

  const dims = scopeDims(p.filter)
  const modeFilter: FilterDimension = { key: 'mode', label: 'Mode', kind: 'multiselect', value: p.modes, onChange: (v: string[]) => p.put({ mode: v.join(',') || null }), options: MODES.map((m) => ({ value: m, label: MODE_WORD[m] })) }
  const showFilter: FilterDimension = { key: 'show', label: 'Show', kind: 'multiselect', value: p.shows, onChange: (v: string[]) => p.put({ show: v.join(',') || null }), options: [{ value: 'waiting', label: 'Waiting for you' }, { value: 'changed', label: 'Changed bids in 7 days' }] }
  const archivedFilter: FilterDimension = { key: 'archived', label: `Show archived (${p.archivedCount})`, kind: 'toggle', value: p.archived, onChange: (v: boolean) => p.put({ archived: v ? '1' : null }) }
  const n = Object.keys(p.draft).length
  const words = useMemo(() => (l: RuleLine) => `${l.row.name} ${l.row.words?.line ?? ''} ${l.row.sentence} ${l.row.market ?? ''} ${[...l.row.scope.portfolios, ...l.row.scope.campaigns, ...l.row.scope.adGroups, ...l.row.changed7d.campaigns].map((r) => r.name).join(' ')}`, [])
  return (<>
    <ListCard<RuleLine> unread={p.unread} key={p.archived ? 'archived' : 'rules'} noun={p.archived ? 'archived rules' : 'rules'} rows={p.lines} pinned={p.brain ? [p.brain] : undefined} total={p.total} cols={cols} searchIn={words} remember="bid-rules" saved={saved} kind="two-line" pager={false} order={p.order}
      {...p.viewSwitch} q={p.q} onQ={(q) => p.put({ q: q || null })} filters={[modeFilter, dims.portfolio, dims.product]} more={[dims.campaign, dims.adGroup, showFilter, archivedFilter]} onClear={p.clearAll}
      handlers={{ onMode: p.held ? undefined : (l: RuleLine, next: string) => { if (!l.block) p.setDraft((d) => (isEbay(l.row) && next === 'WATCH' ? d : pickMode(d, l.row, next as BidMode))) } }}
      onOpen={(l) => p.open(l.id)} rowMenu={menu} rowMenuName={(l) => `More for ${l.row.name}`} nothing={p.nothing ?? <EmptyState title="No rule here" description="Nothing fits your search and your filters." action={<Button size="sm" onClick={p.clearAll}>Clear all</Button>} />}
      actions={<><GridViewsMenu views={views} heldReason={phone ? 'Save a view on a wide screen: a phone has no columns' : null} />{p.archived ? <Button size="sm" onClick={() => p.put({ archived: null })}>Back to the rules</Button> : p.newHeld ? <Button size="sm" variant="primary" heldReason={p.newHeld}><Plus size={14} aria-hidden /> New rule</Button> : <Button size="sm" variant="primary" asChild><AdsLink href={p.newHref}><Plus size={14} aria-hidden /> New rule</AdsLink></Button>}</>}
      bulk={(ls, clear) => {
        const rows = ls.map((l) => l.row), shut = p.held ?? ls.find((l) => l.block)?.block ?? null, amazon = archivable(rows).filter((r) => !isEbay(r))
        if (p.archived) return <Button size="sm" heldReason={shut} onClick={() => p.tasks.askRestore(rows)}><ArchiveRestore size={13} aria-hidden /> Bring back…</Button>
        return <>{shut ? <Button size="sm" heldReason={shut}>Set mode…</Button> : <Menu label="Set mode…" triggerProps={{ className: 'nds-btn sm' }} items={bulkModeOptions(rows).map((o) => ({ id: o.value, label: o.label, disabled: !!o.heldReason, description: o.heldReason ?? o.note, onSelect: () => { p.setDraft((d) => pickModeFor(d, rows.filter((r) => !(o.value === 'WATCH' && isEbay(r))), o.value)); clear() } }))} />}
          <Button size="sm" heldReason={shut ?? (amazon.length ? null : 'An eBay rule is deleted on the page of the eBay rules')} onClick={() => p.tasks.askArchive(amazon)}><Archive size={13} aria-hidden /> Archive…</Button></>
      }}
      card={{ waiting: { role: 'hidden' }, campaigns: { role: 'hidden' }, order: { role: 'hidden' } }} cardSub={(l) => saysOf(l.row)} cardMeta={(l) => (l.row.waiting ? <Tag tone="warning">{l.row.waiting} waiting</Tag> : l.row.archived ? <Tag>Archived</Tag> : null)} />
    {n > 0 && !p.archived && <SaveBar column="mode" rows={Object.keys(p.draft)} message={<><b>{plural(n, 'rule')}</b> with a new mode, not saved</>} count={n} applyLabel="Look and save…" onApply={() => void p.tasks.askModes(p.draft)} onDiscard={() => p.setDraft(() => ({}))} />}
  </>)
}
/** A rule as a line of the list, with the mode a person has picked and not saved yet. */
export const lineOf = (row: BidRuleRow, draft: ModeDraft, place: number | null, block: string | null): RuleLine => ({ id: row.id, row, mode: shownMode(row, draft), pending: !!draft[row.id], place, block })
