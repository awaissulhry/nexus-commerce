'use client'

/**
 * The view Sources: every ad group that gives searches, the rule that looks at it, and the switch "Harvest here". Off means: no
 * rule, no person and no Brain takes a search from there. All of it stays in Nexus; nothing goes to the shop. The saved views and
 * columns are the ones of the page before (`ads-harvest-sources`).
 */
import { useMemo, useRef, type MutableRefObject, type ReactNode } from 'react'
import { EmptyState, type MenuItemDef } from '@/design-system/components'
import { GridViewsMenu, keepFromGrid, useGridState, type ColDef, type GridStateKey } from '@/design-system/grid'
import { useNarrow } from '@/design-system/components/useNarrow'
import type { FilterDimension } from '@/design-system/patterns'
import { Button, Toggle } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { useRouter } from '@/lib/workspaces/navigation'
import { ChannelMark, marketName } from '../../../_frame'
import { fitWidth } from '../../../_parts/fitWidth'
import { ListCard } from '../../../_parts/ListCard'
import { ShowChips } from '../../../_parts/ShowChips'
import { dayWords } from '../../bid/_shared/format'
import { scopeDims } from '../../bid/_shared/scopeDims'
import type { ScopeFilter } from '../../_shared/scopeFilter/useScopeFilter'
import type { SourceShow } from '../address'
import { ROOM } from '../searches/SearchesList'
import { Go, HowTag, ProductCell, Two } from '../searches/parts'
import { cash, plural } from '../searches/searchModel'
import { SOURCE_SHOW } from './sourcesModel'
import type { Source } from './useSources'

export interface SourceActs {
  open: (id: string) => void; assign: (rows: Source[]) => void; detach: (rows: Source[]) => void
  /** Switches at once; the line above says it, with the way back. */
  turn: (rows: Source[], on: boolean) => void
  /** The ones that are being switched now. */
  busy: ReadonlySet<string>
}
type Cell = { data: Source; api?: unknown }
const KEEP: readonly GridStateKey[] = ['columnSizing', 'columnOrder', 'columnVisibility', 'sort']

export function SwitchHere({ r, acts, held }: { r: Source; acts: SourceActs; held: string | null }) {
  const on = !r.s.paused, no = held ?? r.block
  return <span className="ads-h-switch" onClickCapture={keepFromGrid} title={no ?? (on ? undefined : `Off since ${dayWords(r.s.paused!.at)}: no rule, no person and no Brain takes a search from here`)}><Toggle checked={on} disabled={!!no || acts.busy.has(r.id)} aria-description={no ?? undefined} onChange={(v) => acts.turn([r], v)} aria-label={`Harvest from ${r.s.campaign.name}, ${r.s.adGroup.name}`} /><span>{on ? 'On' : `Off since ${dayWords(r.s.paused!.at)}`}</span></span>
}

const soldFor = (r: Source): string | null => (r.s.salesCents === undefined ? null : cash({ market: r.market, currency: null }, r.s.salesCents, true))

export function SourcesList(p: {
  rows: Source[] | null; days: number; show: SourceShow; onShow: (s: SourceShow) => void; pictures: Readonly<Record<string, string>>; modeOf: (ruleId: string) => string | null
  viewSwitch: { views: { value: string; label: string }[]; view: string; onView: (v: string) => void }
  filter: ScopeFilter; q: string; onQ: (q: string) => void; clearAll: () => void; acts: SourceActs; held: string | null
  order: { current: () => string[] }; unread: boolean; /** Which rule looks at it. */ byRule: FilterDimension; nothing?: ReactNode; news?: ReactNode; allSearches: (r: Source) => void
}) {
  const { acts, held } = p, phone = useNarrow(), router = useRouter(), lines = useMemo(() => p.rows?.filter(SOURCE_SHOW[p.show].fits) ?? null, [p.rows, p.show]), now = useRef(p); now.current = p
  const cols = useMemo<ColDef<Source>[]>(() => {
    const all = p.rows ?? [], wide = (min: number, of: (r: Source) => Array<string | null>, more?: number) => fitWidth(all.flatMap(of), { min, more }), x = now as MutableRefObject<typeof p>
    return ([
      { colId: 'adGroup', headerName: 'Ad group', flex: 1, minWidth: 250, valueGetter: (v) => v.data && `${v.data.s.campaign.name}, ${v.data.s.adGroup.name}`, cellRenderer: ({ data: r, api }: Cell) => !api ? <span className="ads-h-card"><ChannelMark channel="amazon" size={16} /><span>{r.s.campaign.name} <HowTag role={r.s.role} /></span></span> : <span className="ads-h-q"><ChannelMark channel="amazon" size={16} /><span className="t" title={`${r.s.campaign.name}\nAd group “${r.s.adGroup.name}”`}><span className="n"><b>{r.s.campaign.name}</b></span><em><HowTag role={r.s.role} /><span>{marketName(r.market)}, ad group</span><i>{r.s.adGroup.name}</i></em></span></span> },
      { colId: 'product', headerName: 'Product', width: 132, cellClass: 'nds-ag-cell', valueGetter: (v) => v.data?.s.product?.name, cellRenderer: ({ data: r }: Cell) => (r.s.product ? <ProductCell name={r.s.product.name} market={r.market} src={x.current.pictures[r.s.product.id]} /> : <span className="ads-muted">More than one</span>) },
      { colId: 'portfolio', headerName: 'Portfolio', width: 122, cellClass: 'nds-ag-cell', valueGetter: (v) => v.data?.s.portfolio?.name ?? '–', cellRenderer: ({ data: r }: Cell) => (r.s.portfolio ? <span className="ads-two-line"><b className="ads-h-plain"><Go href={r.s.portfolio.href}>{r.s.portfolio.name}</Go></b></span> : <span className="ads-muted">–</span>) },
      { colId: 'rules', headerName: 'Rule', width: 164, cellClass: 'nds-ag-cell', valueGetter: (v) => v.data?.s.rules.map((r) => r.name).join(', '), cellRenderer: ({ data: r }: Cell) => { const l = r.s.rules; return r.block && !l.length ? <Two a={<span className="ads-muted">Only read</span>} b={`Amazon ${marketName(r.market)}`} title={r.block} /> : l.length ? <Two a={l[0]!.name} b={l.length > 1 ? `and ${plural(l.length - 1, 'more rule')}` : x.current.modeOf(l[0]!.id) ?? undefined} title={l.map((y) => y.name).join(', ')} /> : <span onClickCapture={keepFromGrid}><Button size="xs" heldReason={x.current.held} onClick={() => x.current.acts.assign([r])}>Give it a rule…</Button></span> } },
      { colId: 'terms', headerName: 'Searches', width: 112, type: 'rightAligned', valueGetter: (v) => v.data?.s.terms, headerTooltip: `In ${p.days} days` }, { colId: 'converting', headerName: 'Sold', width: wide(96, (r) => [soldFor(r)]), type: 'rightAligned', cellClass: 'nds-ag-cell', valueGetter: (v) => v.data?.s.sellingTerms, headerTooltip: `Searches that sold in ${p.days} days, and for how much`, cellRenderer: ({ data: r }: Cell) => <Two right a={r.s.sellingTerms} b={r.s.sellingTerms ? soldFor(r) ?? undefined : undefined} /> }, { colId: 'harvested', headerName: 'Harvested', width: 120, type: 'rightAligned', valueGetter: (v) => v.data?.s.harvested },
      { colId: 'harvesting', headerName: 'Harvest here', width: wide(150, (r) => [r.s.paused ? `Off since ${dayWords(r.s.paused.at)}` : 'On'], 78), cellClass: 'nds-ag-cell', valueGetter: (v) => (v.data?.s.paused ? 'Off' : 'On'), cellRenderer: ({ data: r }: Cell) => <SwitchHere r={r} acts={x.current.acts} held={x.current.held} /> },
    ] satisfies ColDef<Source>[]).map((c): ColDef<Source> => ({ ...c, equals: () => false }))
  }, [p.rows, p.days, acts.busy]) // eslint-disable-line react-hooks/exhaustive-deps
  const menu = (r: Source): MenuItemDef[] => { const no = held ?? r.block, shut = (w: string | null) => (w ? { disabled: true, description: w } : {}); return [
    { id: 'o', label: 'Open', onSelect: () => acts.open(r.id) }, { id: 'a', label: 'Give it a rule…', ...shut(no), onSelect: () => acts.assign([r]) }, { id: 'd', label: 'Take a rule away…', ...shut(no ?? (r.s.rules.length ? null : 'No rule looks here')), onSelect: () => acts.detach([r]) },
    { id: 'x', separator: true as const }, ...(r.s.adGroup.href ? [{ id: 'g', label: 'Open the ad group', onSelect: () => router.push(r.s.adGroup.href!) }] : []), { id: 't', label: 'All its searches', onSelect: () => p.allSearches(r) }] }

  const state = useRef<{ show?: SourceShow }>({}); state.current = { show: p.show }
  const restoring = useRef(false), views = useGridState<{ show?: SourceShow | string | null }>({ surface: 'ads-harvest-sources:2', viewsSurface: 'ads-harvest-sources', landOnLateDefault: true, baseUrl: getBackendUrl(), persistKeys: KEEP, getPageState: () => state.current, applyPageState: (g) => { if (!restoring.current) p.onShow((g?.show ?? '') as SourceShow) } })
  const saved = useMemo(() => ({ initialState: views.initialState, bind: (api: Parameters<typeof views.bind>[0]) => { restoring.current = true; views.bind(api); restoring.current = false } }), [views])
  const dims = scopeDims(p.filter), without = (p.rows ?? []).filter(SOURCE_SHOW.without.fits), sells = without.filter((r) => r.s.sellingTerms > 0), bare = sells.length ? sells : without
  return (<>
    <ShowChips options={(Object.keys(SOURCE_SHOW) as SourceShow[]).map((k) => ({ value: k, word: SOURCE_SHOW[k].word, n: p.rows ? p.rows.filter(SOURCE_SHOW[k].fits).length : null }))} value={p.show} onChange={(v) => p.onShow(v as SourceShow)} />
    {p.news}
    <ListCard<Source> unread={p.unread} noun="ad groups" one="ad group" rows={lines} total={lines?.length ?? 0} room={ROOM} cols={cols} searchIn={(r) => [r.s.campaign.name, r.s.adGroup.name, r.s.portfolio?.name ?? '', r.s.product?.name ?? '', r.market, ...r.s.rules.map((x) => x.name)].join(' ')} remember="harvest-sources" saved={saved} kind="two-line"
      {...p.viewSwitch} q={p.q} onQ={p.onQ} actions={<><GridViewsMenu views={views} heldReason={phone ? 'Save a view on a wide screen: a phone has no columns' : null} /><Button size="sm" variant="primary" heldReason={held ?? (bare.length ? null : 'Every ad group has a rule')} onClick={() => acts.assign(bare)}>Give a rule…</Button></>} searchWords="Search an ad group" filters={[p.byRule, dims.product]} more={[dims.portfolio, dims.campaign, dims.adGroup]} onClear={p.clearAll} onOpen={(r) => acts.open(r.id)} rowMenu={menu} rowMenuName={(r) => `More for ${r.s.campaign.name}, ${r.s.adGroup.name}`} order={p.order}
      nothing={p.nothing ?? <EmptyState title="No ad group here" description="Nothing fits your words and your filters." action={<Button size="sm" onClick={p.clearAll}>Clear all</Button>} />}
      bulk={(rs, clear) => { const open = rs.filter((r) => !r.block), shut = held ?? (open.length ? null : rs[0]?.block ?? null), off = open.filter((r) => r.s.paused), on = open.filter((r) => !r.s.paused), ruled = open.filter((r) => r.s.rules.length); return <><Button size="sm" variant="primary" heldReason={shut} onClick={() => acts.assign(open)}>Give {open.length} a rule…</Button><Button size="sm" heldReason={shut ?? (ruled.length ? null : 'No rule looks at them')} onClick={() => acts.detach(ruled)}>Take a rule away…</Button><Button size="sm" heldReason={shut ?? (off.length ? null : 'Harvest is on there already')} onClick={() => { clear(); acts.turn(off, true) }}>Switch on</Button><Button size="sm" heldReason={shut ?? (on.length ? null : 'Harvest is off there already')} onClick={() => { clear(); acts.turn(on, false) }}>Switch off</Button></> }}
      card={{ rules: { role: 'hidden' }, portfolio: { role: 'hidden' }, product: { role: 'hidden' }, terms: { role: 'hidden' }, converting: { label: 'Sold', draw: (r) => <span className="ads-num"><b>{r.s.sellingTerms}</b> of {plural(r.s.terms, 'search', 'searches')}</span> } }} cardSub={(r) => `${marketName(r.market)}, ad group “${r.s.adGroup.name}”. ${r.s.rules.length ? r.s.rules.map((x) => x.name).join(', ') : r.block ? 'Only read' : 'No rule looks here'}`} />
  </>)
}
