'use client'

/** The view Stopped: what is blocked or kept paused, since when, by whom, and about how much it saved. The saved views of the page before go on working (`ads-neg-stopped`). */
import { useMemo, type ReactNode } from 'react'
import { LockOpen, Play } from 'lucide-react'
import { EmptyState, type MenuItemDef } from '@/design-system/components'
import { useNarrow } from '@/design-system/components/useNarrow'
import { GridViewsMenu, type ColDef, type RowVerb } from '@/design-system/grid'
import type { FilterDimension } from '@/design-system/patterns'
import { Button } from '@/design-system/primitives'
import { marketName } from '../../../_frame'
import { fitWidth } from '../../../_parts/fitWidth'
import { ListCard } from '../../../_parts/ListCard'
import { ShowChips } from '../../../_parts/ShowChips'
import type { ScopeFilter } from '../../_shared/scopeFilter/useScopeFilter'
import { dayWords } from '../../bid/_shared/format'
import { scopeDims } from '../../bid/_shared/scopeDims'
import { ProductCell, Two } from '../../_searches/parts'
import { useShowViews } from '../../_searches/useShowViews'
import { Drop, NameCell, StateCell, TakeAway } from '../parts'
import { cash, kindWord, plural, productWord, termOf, untilDay } from './rows'
import { byDay, change, DAY_UNKNOWN, daysSince, endHeld, endKind, howSaid, isBlock, mayKeep, mayLoose, NO_SEND_AGAIN, savedOf, sinceWhy, STOP_SHOWS, STOP_WORD, stopActs, stopLock, stopName, stopperOf, stopState, stopText, type StopActKind, type StoppedItem, type StopShow } from './stopped'
import { actWords, type Act, type WasteTasks } from './useWasteTasks'
import { ROOM } from './WasteList'

export interface StopLine { id: string; r: StoppedItem; act: Act | null; way: 'stop' | null }
export interface StopOpens { row: (id: string, tab?: string) => void; /** Switch on, unblock, or remove in Nexus. */ end: (rows: StoppedItem[]) => void; /** The way back of a harvest, on its own page. */ harvest: (r: StoppedItem) => void; accounts: () => void }
type Cell = { data: StopLine; api?: unknown }
const ACT_WORDS = [...(['stop', 'unblock', 'clean', 'on', 'loose', 'keep'] as const).map((k) => actWords(k)), 'goes in 20 s']
/** Keep paused: 7 days, 30 days, always. */
export const KEEPS: ReadonlyArray<{ days: 7 | 30 | null; label: string }> = [{ days: 7, label: '7 days' }, { days: 30, label: '30 days' }, { days: null, label: 'Always' }]
/** A row that stands in the list, or was just changed. */
export const keepFor = (t: WasteTasks, rows: readonly StoppedItem[], days: 7 | 30 | null) => t.stoppedDo('keep', rows, (r) => change(r.s, 'KEEP_UNTIL', untilDay(days)))
export const looseFor = (t: WasteTasks, rows: readonly StoppedItem[]) => t.stoppedDo('loose', rows, (r) => change(r.s, 'RELEASE'))
export const pauseAgain = (t: WasteTasks, rows: readonly StoppedItem[]) => t.stoppedDo('stop', rows, (r) => change(r.s, 'PAUSE'))

export function StoppedList(p: {
  /** The names of the rules. */ ruleName: (id: string) => string | null
  rows: StoppedItem[] | null; counts: Record<StopShow, number> | null; show: StopShow; onShow: (s: StopShow) => void
  viewSwitch: { views: { value: string; label: string }[]; view: string; onView: (v: string) => void }
  filter: ScopeFilter; q: string; onQ: (q: string) => void; more: FilterDimension[]; clearAll: () => void
  t: WasteTasks; opens: StopOpens; order: { current: () => string[] }; held: string | null; unread: boolean; nothing?: ReactNode; news?: ReactNode
}) {
  const { t, opens, show, held } = p, phone = useNarrow(), live = t.can.map((q) => q.queueId).join('|')
  const lines = useMemo(() => p.rows?.map((r): StopLine => { const act = t.acts[r.id] ?? null; return { id: r.id, r, act, way: act?.stop && live.split('|').includes(act.stop.queueId) ? 'stop' : null } }) ?? null, [p.rows, t.acts, live])
  const press: Record<StopActKind, (r: StoppedItem) => unknown> = { on: (r) => opens.end([r]), unblock: (r) => opens.end([r]), clean: (r) => opens.end([r]), again: (r) => pauseAgain(t, [r]), accounts: () => opens.accounts() }
  const verbs = (l: StopLine): RowVerb<StopLine>[] => {
    const name = stopName(l.r.s), v = (label: string, onClick: () => unknown, no: string | null, long?: string): RowVerb<StopLine> => ({ label, ariaLabel: () => `${long ?? label.replace('…', '')}: ${name}`, onClick: () => void onClick(), disabled: () => no })
    if (l.act) return l.way === 'stop' ? [v('Stop', () => t.stop([l.act!.stop!]), t.stopping ? 'One moment…' : null)] : []
    return stopActs(l.r, held).map((a) => v(a.label, () => press[a.kind](l.r), a.held, a.long))
  }
  const menu = ({ r }: StopLine): MenuItemDef[] => {
    const no = stopLock(r, held), shut = (w: string | null) => (w ? { disabled: true, description: w } : {})
    return [
      { id: 'o', label: 'Open: did it help?', onSelect: () => opens.row(r.id) },
      ...(r.s.owner.kind === 'HARVEST' && isBlock(r.s) ? [{ id: 't', label: 'Take the harvest back…', ...shut(no), onSelect: () => opens.harvest(r) }] : []),
      ...(mayKeep(r.s) ? [{ id: 'h', heading: true as const, label: 'Keep paused' }, ...KEEPS.map((k) => ({ id: `k${k.days ?? 'x'}`, label: k.label, ...shut(no), onSelect: () => void keepFor(t, [r], k.days) }))] : []),
      ...(mayLoose(r.s) ? [{ id: 'r', label: r.s.state === 'TURNED_ON_ELSEWHERE' ? 'Leave it on' : 'Let rules switch it on again', ...shut(no), onSelect: () => void looseFor(t, [r]) }] : []),
      ...(endKind(r.s) === 'clean' ? [{ id: 'g', label: 'Send again', ...shut(NO_SEND_AGAIN) }] : []),
      { id: 's', separator: true as const }, { id: 'c', label: 'Copy the word', onSelect: () => void t.copy([termOf(r.s)]) },
    ]
  }

  const cols = useMemo<ColDef<StopLine>[]>(() => {
    const rows = lines ?? [], num = (o: Partial<ColDef<StopLine>>): ColDef<StopLine> => ({ type: 'rightAligned', ...(o.cellRenderer ? { cellClass: 'nds-ag-cell' } : {}), ...o }), wide = (min: number, of: (l: StopLine) => Array<string | null>, more?: number) => fitWidth(rows.flatMap(of), { min, more })
    const by = (l: StopLine) => stopperOf(l.r.s, p.ruleName), since = (l: StopLine) => { const d = daysSince(l.r.s.since); return d === null ? DAY_UNKNOWN : `${dayWords(l.r.s.since)}, ${d === 0 ? 'today' : `${plural(d, 'day')} ago`}` }
    return ([
      { colId: 'term', headerName: 'Stopped', flex: 1, minWidth: 226, valueGetter: (x) => x.data && stopName(x.data.r.s), cellRenderer: ({ data: l, api }: Cell) => <NameCell card={!api} r={l.r.s} campaign={l.r.s.campaign.name} /> },
      { colId: 'how', headerName: 'How', width: wide(122, (l) => [howSaid(l.r.s).a, howSaid(l.r.s).b]), cellClass: 'nds-ag-cell', valueGetter: (x) => x.data && `${howSaid(x.data.r.s).a}, ${howSaid(x.data.r.s).b}`, cellRenderer: ({ data: l }: Cell) => { const h = howSaid(l.r.s); return <Two a={h.a} b={h.b} /> } },
      { colId: 'product', headerName: 'Product', width: fitWidth(rows.map((l) => productWord(l.r.s)), { min: 120, max: 146, more: 70 }), cellClass: 'nds-ag-cell', valueGetter: (x) => x.data && productWord(x.data.r.s), cellRenderer: ({ data: l }: Cell) => <ProductCell name={productWord(l.r.s)} market={l.r.s.market} /> },
      { colId: 'since', headerName: 'Stopped by', width: wide(150, (l) => [since(l)], 8), cellClass: 'nds-ag-cell', valueGetter: (x) => x.data?.r.s.since ?? null, valueFormatter: (x) => (x.data ? `${by(x.data)}, ${since(x.data)}` : ''),
        // A day that nobody knows stands at the end, whichever way the list is turned.
        comparator: (a: string | null, b: string | null, _x: unknown, _y: unknown, down: boolean) => byDay(a, b, down), sortingOrder: ['desc', 'asc', null],
        cellRenderer: ({ data: l }: Cell) => <span title={l.r.s.since ? undefined : sinceWhy(l.r.s)}><Two a={by(l)} b={since(l)} /></span> },
      num({ colId: 'spendBefore', headerName: 'Cost before', width: wide(122, (l) => [cash(l.r.s, l.r.s.spendBeforeCents)]), valueGetter: (x) => x.data?.r.s.spendBeforeCents, valueFormatter: (x) => (x.data ? cash(x.data.r.s, x.data.r.s.spendBeforeCents) : ''), cellRenderer: ({ data: l }: Cell) => <Two right a={cash(l.r.s, l.r.s.spendBeforeCents)} b={typeof l.r.s.spendBeforeCents === 'number' ? 'in 30 days' : undefined} /> }),
      num({ colId: 'saved', headerName: 'Saved, about', width: wide(130, (l) => [savedOf(l.r.s).word]), valueGetter: (x) => (x.data ? savedOf(x.data.r.s).cents : null), valueFormatter: (x) => (x.data ? savedOf(x.data.r.s).word : ''), cellRenderer: ({ data: l }: Cell) => { const v = savedOf(l.r.s); return <span className="ads-n-saved" data-tone={v.tone} title={v.why ?? undefined}>{v.cents === null ? v.word : <b>{v.word}</b>}</span> } }),
      { colId: 'state', headerName: 'State', width: Math.max(wide(118, (l) => [stopState(l.r).word], 36), fitWidth(ACT_WORDS, { min: 0, more: 26 })), cellClass: 'nds-ag-cell', valueGetter: (x) => x.data && (x.data.act?.words ?? stopState(x.data.r).word), cellRenderer: ({ data: l }: Cell) => <StateCell s={stopState(l.r)} act={l.act} /> },
      num({ colId: 'stillServes', headerName: 'Also runs in', hide: true, width: 130, valueGetter: (x) => x.data?.r.s.stillServesIn }), num({ colId: 'places', headerName: 'Same block in', hide: true, width: 138, valueGetter: (x) => x.data?.r.s.places }),
      { colId: 'market', headerName: 'Market', hide: true, width: 110, cellClass: 'nds-ag-cell', valueGetter: (x) => x.data && marketName(x.data.r.s.market) }, { colId: 'group', headerName: 'Ad group', hide: true, width: 170, cellClass: 'nds-ag-cell', valueGetter: (x) => x.data && (x.data.r.s.adGroup?.name ?? 'Whole campaign') },
    ] satisfies ColDef<StopLine>[]).map((c): ColDef<StopLine> => ({ ...c, equals: () => false }))
  }, [show, p.rows, p.ruleName]) // eslint-disable-line react-hooks/exhaustive-deps

  const { views, saved } = useShowViews({ surface: 'ads-neg-stopped:2', views: 'ads-neg-stopped', show, shows: STOP_SHOWS, onShow: p.onShow }), dims = scopeDims(p.filter)
  const bulk = (ls: StopLine[], clear: () => void) => {
    const rows = ls.filter((l) => !l.act && !l.r.block).map((l) => l.r), go = (f: () => unknown) => () => { clear(); f() }
    const away = <TakeAway rows={ls} file="negative-targeting-stopped" words={(l) => termOf(l.r.s)} copy={(w) => void t.copy(w)} columns={[['Stopped', (l) => stopName(l.r.s)], ['Kind', (l) => kindWord(l.r.s)], ['How', (l) => `${howSaid(l.r.s).a}, ${howSaid(l.r.s).b}`], ['Campaign', (l) => l.r.s.campaign.name], ['Ad group', (l) => l.r.s.adGroup?.name ?? ''], ['Product', (l) => productWord(l.r.s)], ['Market', (l) => l.r.s.market], ['Stopped by', (l) => stopperOf(l.r.s, p.ruleName)], ['Since', (l) => l.r.s.since?.slice(0, 10) ?? DAY_UNKNOWN], ['Cost before, 30 days', (l) => cash(l.r.s, l.r.s.spendBeforeCents)], ['Saved, about', (l) => savedOf(l.r.s).word], ['State', (l) => stopState(l.r).word]]} />
    if (held) return away
    const blocks = rows.filter((r) => isBlock(r.s)), open = blocks.filter((r) => !endHeld(r.s)), own = rows.filter((r) => !isBlock(r.s)), on = own.filter((r) => endKind(r.s) === 'on' && !endHeld(r.s)), again = own.filter((r) => r.s.state === 'TURNED_ON_ELSEWHERE'), keep = own.filter((r) => mayKeep(r.s)), loose = own.filter((r) => mayLoose(r.s))
    return <>
      {blocks.length > 0 && <Button size="sm" heldReason={open.length ? null : endHeld(blocks[0]!.s)} onClick={() => opens.end(open.length ? blocks : [])}><LockOpen size={13} aria-hidden /> Unblock {open.length || ''}…</Button>}
      {on.length > 0 && <Button size="sm" onClick={() => opens.end(on)}><Play size={13} aria-hidden /> Switch on {on.length}…</Button>}
      {again.length > 0 && <Button size="sm" onClick={go(() => pauseAgain(t, again))}>Pause {again.length} again</Button>}
      {keep.length > 0 && <Drop label="Keep paused" name={`Keep ${plural(keep.length, 'keyword')} paused`} items={KEEPS.map((k) => ({ id: String(k.days), label: k.label, onSelect: go(() => keepFor(t, keep, k.days)) }))} />}
      {loose.length > 0 && <Button size="sm" onClick={go(() => looseFor(t, loose))}>Let rules switch on {loose.length}</Button>}
      {away}
    </>
  }
  return (<>
    <ShowChips unread={p.unread} options={STOP_SHOWS.map((s) => ({ value: s, word: STOP_WORD[s], n: p.counts ? p.counts[s] : null }))} value={show} onChange={(v) => p.onShow(v as StopShow)} right={<GridViewsMenu views={views} heldReason={phone ? 'Save a view on a wide screen: a phone has no columns' : null} />} />
    {p.news}
    <ListCard<StopLine> unread={p.unread} noun="stopped" one="stopped" searchWords="Search word or campaign" rows={lines} total={Math.max(p.counts?.[show] ?? 0, lines?.length ?? 0)} room={ROOM} cols={cols} searchIn={(l) => stopText(l.r)} remember={`stopped-${show}`} saved={saved} kind="two-line"
      {...p.viewSwitch} q={p.q} onQ={p.onQ} filters={[...p.more, dims.product]} more={[dims.portfolio, dims.campaign, dims.adGroup]} onClear={p.clearAll} order={p.order}
      onOpen={(l) => opens.row(l.id)} verbs={verbs} rowMenu={menu} rowMenuName={(l) => `More for ${stopName(l.r.s)}`} bulk={bulk}
      nothing={p.nothing ?? <EmptyState title="Nothing here" description="Nothing fits this list, your words and your filters." action={<Button size="sm" onClick={p.clearAll}>Clear all</Button>} />}
      card={{ term: { role: 'title' }, state: { role: 'hidden' }, how: { role: 'hidden' }, product: { role: 'hidden' }, spendBefore: { role: 'hidden' }, since: { label: 'Stopped by' }, saved: { label: 'Saved, about' } }}
      cardSub={(l) => `${howSaid(l.r.s).a}, ${howSaid(l.r.s).b}, ${l.r.s.campaign.name}, ${productWord(l.r.s)}, ${marketName(l.r.s.market)}`} cardMeta={(l) => <StateCell s={stopState(l.r)} act={l.act} />} />
  </>)
}
