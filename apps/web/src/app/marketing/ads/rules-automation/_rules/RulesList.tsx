'use client'

/**
 * The rules of a page in one list, the Brain above them. A new mode is a draft until "Look and save"; a press on a
 * row opens its window. The saved views and columns are the ones of the page before (`RulePage.list`): each column keeps the
 * name they know.
 */
import { useMemo, useRef, type MutableRefObject, type ReactNode } from 'react'
import { Archive, ArchiveRestore, ArrowDownRight, ArrowUpRight, Bot, Plus, ShieldAlert, Sprout } from 'lucide-react'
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
import { BRAIN_ID, MODES, MODE_WORD, isBrain, plural, worksOn, type BidMode, type BidRuleMode, type BidRuleRow } from '../bid/rules/bidRulesModel'
import { EBAY_RULES, isEbay, NO_WATCH } from './ebayRules'
import { makerOf, type BrainMenu, type RulePage } from './page'
import { archivable, type ModeDraft } from './ruleChanges'
import { RefLinks } from './RefLinks'
import { makerHref } from '../_maker/kinds'
import type { RuleTasks } from './useRuleTasks'

export interface RuleLine { id: string; row: BidRuleRow; mode: BidRuleMode; pending: boolean; place: number | null; /** Why nothing may be changed here. */ block: string | null }
interface Doing { open: (id: string, tab?: string) => void; menu: (l: RuleLine) => MenuItemDef[] }
/** `api`: the grid gives it to a cell; a card on a phone draws the same cell without it. */
type Cell = { data: RuleLine; api?: unknown }

const no = <span className="ads-muted">–</span>

/** The mode, and one small line under it when there is something to know. A phone card shows the word: the window has the choice. */
function ModeWithNote(p: ICellRendererParams<RuleLine> & ModeCellParams<RuleLine> & { note: RulePage['note'] }) {
  const l = p.data
  if (!l) return null
  const card = !p.api, note = l.pending ? null : l.row.archived ? { text: 'Archived', why: 'It does nothing. You can bring it back.', less: false } : p.note(l.row)
  if (!note && !card) return <ModeCell {...p} />
  return <span className="ads-b-mode" data-card={card}>{card ? <span>{MODE_WORD[l.mode.set]}</span> : <ModeCell {...p} />}{note && <Tooltip label={`${note.text.replace(/\.$/, '')}. ${note.why}`} portal><em tabIndex={-1} data-low={note.less}>{!l.row.archived && <ShieldAlert size={11} aria-hidden />}<span>{note.text}</span></em></Tooltip>}</span>
}
export const Change = ({ v, good, unit = '' }: { v: number; good: boolean | null; unit?: string }) => <span className="ads-b-chg" data-good={good ?? undefined}>{v > 0 ? <ArrowUpRight size={12} aria-hidden /> : <ArrowDownRight size={12} aria-hidden />}{v > 0 ? '+' : '−'}{Math.abs(v)}{unit}</span>

const brainSaid = (page: RulePage, r: BidRuleRow): string => (typeof page.brainSays === 'string' ? page.brainSays : page.brainSays(r))
/** Who stands above the rules: the Brain, or a page of its own that does the same thing (Harvest). */
const topName = (r: BidRuleRow): string => (r.id === BRAIN_ID ? 'Nexus Brain' : r.name)
const TopIcon = ({ r }: { r: BidRuleRow }) => (r.id === BRAIN_ID ? <Bot size={15} aria-hidden /> : <Sprout size={15} aria-hidden />)

/** `orders`: a line shows orders instead of an ACoS ("1,204 → 1,310 ↗ +106 orders"): they are longer, and never cut. */
const columns = (page: RulePage, x: MutableRefObject<Doing>, picks: ReadonlyMap<string, boolean>, orders: boolean): ColDef<RuleLine>[] => {
  const { list } = page, says = (r: BidRuleRow) => (isBrain(r) ? brainSaid(page, r) : page.says(r)), steps = MODES.map((m) => ({ value: m, label: MODE_WORD[m], note: page.modes[m] }))
  const off = (id: string) => ({ hide: picks.get(id) ?? true }), on = (id: string) => (picks.get(id) ? { hide: true } : {})
  const refs = (kind: 'portfolios' | 'campaigns' | 'adGroups', l: RuleLine): ReactNode => (isEbay(l.row)
    ? kind === 'campaigns' ? (l.row.scope.all ? 'All of the market' : plural(l.row.scope.counts.campaigns, 'campaign')) : no
    : <span onClickCapture={keepFromGrid}><RefLinks row={l.row} kind={kind} set="scope" listLabel={`${l.row.name} works on`} /></span>)
  // A cell says more than its value (refused changes under the count): a rule that changed is drawn again whole.
  return ([
    { colId: 'rule', headerName: 'Rule', flex: 1, minWidth: 280, autoHeight: true, cellClass: 'ads-tall', valueGetter: (p) => p.data?.row.name, cellRenderer: ({ data: l, api }: Cell) => <span className="ads-b-rn">{isBrain(l.row) ? <span className="ic"><TopIcon r={l.row} /></span> : <ChannelMark channel={isEbay(l.row) ? 'ebay' : 'amazon'} size={16} />}<span><b>{isBrain(l.row) ? topName(l.row) : l.row.name}</b>{!!api && <em>{says(l.row)}</em>}</span></span> },
    { width: 164, ...modeColumn<RuleLine>('mode', { header: 'Mode', steps, value: (l) => l.mode, heldOption: (l, step) => (step === 'WATCH' && isEbay(l.row) ? NO_WATCH : page.closed(l.row, step)), lockReason: (l) => page.locked(l.row) ?? l.block, pending: (l) => l.pending }), cellClass: 'nds-ag-cell nds-ag-cell-clip', cellRenderer: (q: ICellRendererParams<RuleLine> & ModeCellParams<RuleLine>) => <ModeWithNote {...q} note={page.note} /> },
    { colId: 'waiting', headerName: 'For you', width: 112, cellClass: 'nds-ag-cell', valueGetter: (p) => p.data?.row.waiting ?? 0, suppressKeyboardEvent: actionCellKeys as ColDef<RuleLine>['suppressKeyboardEvent'], cellRenderer: ({ data: l, api }: Cell) => (!l.row.waiting ? <span className="ads-muted">0</span> : !!api ? <span onClickCapture={keepFromGrid}><Button size="xs" variant="warning" data-cell-action="" aria-label={`${l.row.waiting} waiting for ${l.row.name}: open them`} onClick={() => x.current.open(l.id, 'waiting')}>{l.row.waiting} waiting</Button></span> : <Tag tone="warning">{l.row.waiting} waiting</Tag>) },
    { colId: 'last7', headerName: 'Changes 7 d', width: list.widths?.last7 ?? 132, type: 'rightAligned', cellClass: 'nds-ag-cell ads-b-r', ...on('last7'), valueGetter: (p) => (p.data && !isEbay(p.data.row) ? page.changed(p.data.row).n : null), cellRenderer: ({ data: l }: Cell) => { if (isEbay(l.row)) return <span className="ads-muted" title="eBay rules keep no weekly numbers">Not known</span>; const c = page.changed(l.row); return <span className="ads-b-num" title={c.title}><span>{c.n}</span>{c.under && <em data-bad={c.bad || undefined}>{c.under}</em>}</span> } },
    { colId: 'effect', headerName: list.helped ?? 'ACoS before → now', width: Math.max(list.widths?.effect ?? 178, orders ? 256 : 0), cellClass: 'nds-ag-cell', ...on('effect'), valueGetter: (p) => (p.data ? page.helped(p.data.row)?.by ?? null : null), valueFormatter: (p) => { const h = p.data ? page.helped(p.data.row) : null; return h ? (h.say ? `${h.say(h.from)} → ${h.say(h.to)}` : `${h.from}${h.unit === '%' ? '%' : ''} → ${h.to}${h.unit}`) : '' }, cellRenderer: ({ data: l }: Cell) => { const h = page.helped(l.row); if (!h) return <span className="ads-muted" title={isEbay(l.row) ? 'Nobody measures an eBay rule yet' : page.helpedWhy(l.row)}>{isBrain(l.row) && !list.order ? '–' : 'Not known yet'}</span>; if (h.say) return <span className="ads-b-ba">{h.say(h.from)} → <b>{h.say(h.to)}</b> {h.by !== 0 && <Change v={h.by} good={h.good} unit="%" />}</span>; const u = h.unit === '%' ? '%' : ''; return <span className="ads-b-ba">{h.from}{u} → <b>{h.to}{u}</b> {h.by !== 0 && <Change v={h.by} good={h.good} unit={u ? ' pts' : ' orders'} />}</span> } },
    { colId: 'campaigns', headerName: 'Works on', width: 134, cellClass: 'nds-ag-cell', ...on('campaigns'), valueGetter: (p) => (p.data ? worksOn(p.data.row, 'campaigns').total : 0), suppressKeyboardEvent: ownerCellKeys as ColDef<RuleLine>['suppressKeyboardEvent'], cellRenderer: ({ data: l }: Cell) => (worksOn(l.row, 'campaigns').total || l.row.scope.all ? <span className="ads-b-works">{refs('campaigns', l)}</span> : isBrain(l.row) ? <span className="ads-muted" title="It looked at no campaign here in 7 days">0 campaigns</span> : <span className="ads-b-bad" title="Its place fits no campaign, so it can do nothing">0 campaigns</span>) },
    ...(!list.order ? [] : [{ colId: 'order', headerName: 'Order', width: 82, suppressHeaderMenuButton: true, cellClass: 'nds-ag-cell', valueGetter: (p) => (p.data && isBrain(p.data.row) ? 0 : p.data?.place), cellRenderer: ({ data: l }: Cell) => (isBrain(l.row) ? <span className="ads-muted" title="The Brain does not wait for the rules">First</span> : l.place ? <span title="When two rules want the same bid, the lower number goes first">{l.place}</span> : no) } satisfies ColDef<RuleLine>]),
    { colId: 'market', headerName: 'Market', width: 110, cellClass: 'nds-ag-cell', hide: true, valueGetter: (p) => (p.data?.row.market ? marketName(p.data.row.market) : 'All') },
    { colId: 'lastRun', headerName: 'Last check', width: 124, cellClass: 'nds-ag-cell', ...(list.last ? on('lastRun') : { hide: true }), valueGetter: (p) => p.data?.row.lastRunAt ?? null, valueFormatter: (p) => (p.value ? relWords(p.value as string) : 'Never'), tooltipValueGetter: (p) => (p.data?.row.lastRunAt ? whenWords(p.data.row.lastRunAt) : null) },
    { colId: 'nextRun', headerName: 'Next check', width: 130, cellClass: 'nds-ag-cell', ...off('nextRun'), valueGetter: (p) => p.data?.row.nextRunAt ?? null, valueFormatter: (p) => (p.value ? relWords(p.value as string) : '–'), tooltipValueGetter: (p) => [p.data?.row.nextRunAt ? whenWords(p.data.row.nextRunAt) : null, p.data?.row.schedule].filter(Boolean).join(', ') || null },
    { colId: 'portfolios', headerName: 'Portfolios', width: 150, cellClass: 'nds-ag-cell', hide: true, valueGetter: (p) => p.data?.row.scope.portfolios.map((r) => r.name).join(', '), suppressKeyboardEvent: ownerCellKeys as ColDef<RuleLine>['suppressKeyboardEvent'], cellRenderer: ({ data: l }: Cell) => refs('portfolios', l) },
    { colId: 'adGroups', headerName: 'Ad groups', width: 126, cellClass: 'nds-ag-cell', hide: true, valueGetter: (p) => (p.data ? worksOn(p.data.row, 'adGroups').total || 'All' : ''), suppressKeyboardEvent: ownerCellKeys as ColDef<RuleLine>['suppressKeyboardEvent'], cellRenderer: ({ data: l }: Cell) => refs('adGroups', l) },
    ...(list.more ?? []).map((m): ColDef<RuleLine> => ({ colId: m.id, headerName: m.name, width: m.width, cellClass: 'nds-ag-cell', hide: true, valueGetter: (p) => (p.data && !isBrain(p.data.row) ? m.says(p.data.row) : '') })),
    { colId: 'made', headerName: 'Made', width: 126, cellClass: 'nds-ag-cell', hide: true, valueGetter: (p) => p.data?.row.madeAt ?? null, valueFormatter: (p) => (p.value ? dayWords(p.value as string) : '–') },
  ] satisfies ColDef<RuleLine>[]).filter((c: ColDef<RuleLine>) => !list.without?.includes(c.colId ?? '')).map((c): ColDef<RuleLine> => ({ ...c, equals: () => false }))
}

const KEEP: readonly GridStateKey[] = ['columnSizing', 'columnOrder', 'columnVisibility', 'sort']
/** What a saved view of this list holds beside its columns. `show: 'on'` is the word of the page before for "not Off". */
interface Page { show?: string | null; archived?: boolean; mode?: string | null }

export interface RulesListProps {
  page: RulePage
  /** The ⋯ of the Brain's line. */
  brainMenu: BrainMenu
  /** The chips of the toolbar, when the page has its own way to pick a mode; and who waits, in the words of the page. */
  chips?: { filters: FilterDimension[]; more: FilterDimension[] }; changedWord?: string
  /** A page that can delete a rule for ever: its own window asks. */
  onDelete?: (rows: BidRuleRow[]) => void
  /** The address of a rule's window: its name can be opened in a tab of its own. */
  hrefOf?: (id: string) => string
  lines: RuleLine[] | null; brain: RuleLine | null; /** Another line that stands under the Brain, above the rules. */ beside?: RuleLine | null; total: number; archivedCount: number
  viewSwitch: { views: { value: string; label: string }[]; view: string; onView: (v: string) => void }
  /** The shared filter of campaigns; a page with its own chips needs none. */
  filter?: ScopeFilter; modes: BidMode[]; shows: RuleShow[]; archived: boolean; q: string
  put: (next: Record<string, string | null>) => void; clearAll: () => void
  draft: ModeDraft; setDraft: (f: (d: ModeDraft) => ModeDraft) => void
  tasks: RuleTasks
  /** Why no rule may change (the permissions); a line has its own reason too (`block`). And why no new one may be made. */
  held: string | null; newHeld: string | null
  /** Where a new rule is made; a page with rules of two kinds asks which one. */
  newHref: string | ReadonlyArray<{ label: string; note: string; href: string }>
  open: (id: string, tab?: string) => void; openOrder?: (id: string | null) => void
  order: { current: () => string[] }
  /** The longest things the count of any list of this page says. */
  room?: readonly string[]
  /** The rules could not be read and none stand here. */
  unread: boolean
  /** Drawn when the read failed or nothing fits. */
  nothing?: ReactNode
}

export function RulesList(p: RulesListProps) {
  const { page } = p, router = useRouter(), phone = useNarrow(), picks = useMemo(() => columnsBefore(page.list.views, page.list.before.hidden, page.list.before.all), [page])
  const edit = (l: RuleLine) => (isEbay(l.row) ? router.push(`${EBAY_RULES}/rules/${encodeURIComponent(l.id.slice(5))}`) : router.push(makerHref(makerOf(page, l.row), { ruleId: l.id })))
  const menu = (l: RuleLine): MenuItemDef[] => {
    const r = l.row, held = p.held ?? l.block, shut = held ? { disabled: true, description: held } : {}
    const open = (id: string, label: string, tab?: string): MenuItemDef => ({ id, label, onSelect: () => p.open(l.id, tab) })
    if (isBrain(r)) return [open('o', 'Open'), ...p.brainMenu(r, held)]
    const gone: MenuItemDef[] = p.onDelete ? [{ id: 'd', label: 'Delete for ever…', tone: 'danger', ...shut, onSelect: () => p.onDelete!([r]) }] : []
    if (r.archived) return [open('o', 'Open'), open('h', 'History', 'history'), { id: 's', separator: true }, { id: 'b', label: 'Bring back…', ...shut, onSelect: () => p.tasks.askRestore([r]) }, ...gone]
    const ebay = isEbay(r)
    return [
      open('o', 'Open'), held && page.looks ? { id: 'e', label: 'Look at the rule', onSelect: () => edit(l) } : { id: 'e', label: 'Change the rule…', ...shut, onSelect: () => edit(l) }, ...(r.waiting ? [open('w', `Waiting (${r.waiting})`, 'waiting')] : []), ...(ebay ? [] : [open('t', 'Try it now', 'try')]), open('h', 'History', 'history'), open('i', 'Did it help?', 'help'),
      ...(ebay ? [{ id: 'c', label: 'Copy…', onSelect: () => router.push(`${EBAY_RULES}/rules/new?from=${encodeURIComponent(l.id.slice(5))}`) }] : [...(page.copies ? [{ id: 'c', label: 'Copy…', ...shut, onSelect: () => router.push(`${makerHref(makerOf(page, r))}?copy=${encodeURIComponent(l.id)}`) }] : []), ...(p.openOrder ? [{ id: 'p', label: 'Order of the rules…', onSelect: () => p.openOrder!(l.id) }] : []), { id: 's', separator: true as const }, { id: 'x', label: 'Archive…', ...shut, onSelect: () => p.tasks.askArchive([r]) }, ...gone]),
    ]
  }
  const doing = useRef<Doing>({ open: p.open, menu }); doing.current = { open: p.open, menu }
  const orders = (p.lines ?? []).some((l) => page.helped(l.row)?.unit === ' orders'), cols = useMemo(() => columns(page, doing, picks, orders), [page, picks, orders])
  // The same list as long as its lines are the same: a new one at each draw would draw the rows on top again, and names wait for it.
  const top = useMemo(() => (p.brain || p.beside ? [p.brain, p.beside].flatMap((l) => l ?? []) : undefined), [p.brain, p.beside])

  const state = useRef<Page>({}); state.current = { show: p.shows.join(',') || null, archived: p.archived, mode: p.modes.join(',') || null }
  const restoring = useRef(false)
  const views = useGridState<Page>({
    // The list looks new, so what this browser remembers of it starts new; the views a person saved are the same ones.
    surface: page.list.surface, viewsSurface: page.list.views, landOnLateDefault: true, baseUrl: getBackendUrl(), persistKeys: KEEP, getPageState: () => state.current,
    applyPageState: (g) => { if (!restoring.current) p.put({ show: g?.show && g.show !== 'on' ? g.show : null, mode: g?.show === 'on' ? 'WATCH,ASK,AUTO' : g?.mode ?? null, archived: g?.archived ? '1' : null }) },
  })
  const saved = useMemo(() => ({ initialState: views.initialState, bind: (api: Parameters<typeof views.bind>[0]) => { restoring.current = true; views.bind(api); restoring.current = false } }), [views])

  const dims = p.filter && scopeDims(p.filter)
  const modeFilter: FilterDimension = { key: 'mode', label: 'Mode', kind: 'multiselect', value: p.modes, onChange: (v: string[]) => p.put({ mode: v.join(',') || null }), options: MODES.map((m) => ({ value: m, label: MODE_WORD[m] })) }
  const showFilter: FilterDimension = { key: 'show', label: 'Show', kind: 'multiselect', value: p.shows, onChange: (v: string[]) => p.put({ show: v.join(',') || null }), options: [{ value: 'waiting', label: 'Waiting for you' }, { value: 'changed', label: p.changedWord ?? 'Changed bids in 7 days' }] }
  const archivedFilter: FilterDimension = { key: 'archived', label: `Show archived (${p.archivedCount})`, kind: 'toggle', value: p.archived, onChange: (v: boolean) => p.put({ archived: v ? '1' : null }) }
  const n = Object.keys(p.draft).length
  const words = useMemo(() => (l: RuleLine) => `${l.row.name} ${l.row.words?.line ?? ''} ${l.row.sentence} ${l.row.market ?? ''} ${[...l.row.scope.portfolios, ...l.row.scope.campaigns, ...l.row.scope.adGroups, ...l.row.changed7d.campaigns].map((r) => r.name).join(' ')}`, [])
  return (<>
    <ListCard<RuleLine> unread={p.unread} key={p.archived ? 'archived' : 'rules'} noun={p.archived ? 'archived' : 'rules'} one={p.archived ? 'archived' : 'rule'} searchWords="Search rules" room={p.room} rows={p.lines} pinned={top} total={p.total} cols={cols} searchIn={words} remember={page.list.file} saved={saved} kind="two-line" pager={false} order={p.order}
      {...p.viewSwitch} q={p.q} onQ={(q) => p.put({ q: q || null })} filters={p.chips?.filters ?? [modeFilter, ...(dims ? [dims.portfolio, dims.product] : [])]} more={p.chips?.more ?? [...(dims ? [dims.campaign, dims.adGroup] : []), showFilter, archivedFilter]} onClear={p.clearAll}
      handlers={{ onMode: p.held ? undefined : (l: RuleLine, next: string) => { if (!l.block) p.setDraft((d) => (isEbay(l.row) && next === 'WATCH' ? d : page.pick(d, l.row, next as BidMode))) } }}
      onOpen={(l) => p.open(l.id)} hrefOf={p.hrefOf && ((l) => p.hrefOf!(l.id))} rowMenu={menu} rowMenuName={(l) => `More for ${l.row.name}`} nothing={p.nothing ?? <EmptyState title="No rule here" description="Nothing fits your search and your filters." action={<Button size="sm" onClick={p.clearAll}>Clear all</Button>} />}
      actions={<><GridViewsMenu views={views} heldReason={phone ? 'Save a view on a wide screen: a phone has no columns' : null} />{p.archived ? <Button size="sm" onClick={() => p.put({ archived: null })}>Back to the rules</Button> : p.newHeld ? <Button size="sm" variant="primary" heldReason={p.newHeld}><Plus size={14} aria-hidden /> New rule</Button> : typeof p.newHref !== 'string' ? <Menu align="right" label={<><Plus size={14} aria-hidden /> New rule</>} triggerProps={{ className: 'nds-btn sm primary' }} items={p.newHref.map((x) => ({ id: x.href, label: x.label, description: x.note, onSelect: () => router.push(x.href) }))} /> : <Button size="sm" variant="primary" asChild><AdsLink href={p.newHref}><Plus size={14} aria-hidden /> New rule</AdsLink></Button>}</>}
      bulk={(ls, clear) => {
        const rows = ls.map((l) => l.row), shut = p.held ?? ls.find((l) => l.block)?.block ?? null, amazon = archivable(rows).filter((r) => !isEbay(r))
        const gone = p.onDelete && <Button size="sm" heldReason={shut} onClick={() => p.onDelete!(rows)}>Delete for ever…</Button>
        if (p.archived) return <><Button size="sm" heldReason={shut} onClick={() => p.tasks.askRestore(rows)}><ArchiveRestore size={13} aria-hidden /> Bring back…</Button>{gone}</>
        return <>{shut ? <Button size="sm" heldReason={shut}>Set mode…</Button> : <Menu label="Set mode…" triggerProps={{ className: 'nds-btn sm' }} items={page.many(rows).map((o) => ({ id: o.value, label: o.label, disabled: !!o.heldReason, description: o.heldReason ?? o.note, onSelect: () => { p.setDraft((d) => rows.filter((r) => !(o.value === 'WATCH' && isEbay(r))).reduce((m, r) => page.pick(m, r, o.value), d)); clear() } }))} />}
          <Button size="sm" heldReason={shut ?? (amazon.length ? null : 'An eBay rule is deleted on the page of the eBay rules')} onClick={() => p.tasks.askArchive(amazon)}><Archive size={13} aria-hidden /> Archive…</Button>{gone}</>
      }}
      card={{ waiting: { role: 'hidden' }, campaigns: { role: 'hidden' }, order: { role: 'hidden' } }} cardSub={(l) => (isBrain(l.row) ? brainSaid(page, l.row) : page.says(l.row))} cardMeta={(l) => (l.row.waiting ? <Tag tone="warning">{l.row.waiting} waiting</Tag> : l.row.archived ? <Tag>Archived</Tag> : null)} />
    {n > 0 && !p.archived && <SaveBar column="mode" rows={Object.keys(p.draft)} message={<><b>{plural(n, 'rule')}</b> with a new mode, not saved</>} count={n} applyLabel="Look and save…" onApply={() => void p.tasks.askModes(p.draft)} onDiscard={() => p.setDraft(() => ({}))} />}
  </>)
}
/** A rule as a line of the list, with the mode a person has picked and not saved yet. */
export const lineOf = (page: RulePage, row: BidRuleRow, draft: ModeDraft, place: number | null, block: string | null): RuleLine => ({ id: row.id, row, mode: page.shown(row, draft), pending: !!draft[row.id], place, block })
