'use client'

/** Activity: every push, call, incoming message and job of every channel in one list. A row opens at the side, with what it means and what helps. */
import { PageMark } from '@/app/_shared/PageMark'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, Download, ListChecks, Pause, Play, Save, Search, Send, Timer, Trash2, X } from 'lucide-react'
import { DayBars } from '@/design-system/charts/day-bars'
import { Banner, EmptyState, Menu, MetricStrip, Modal, Thumbnail, useNarrow } from '@/design-system/components'
import { ChangeValue, GridCard, GridDensityProvider, GridLoadingOverlay, GridNoRowsOverlay, GridSelectionActions, NexusGrid, SelectionLabel, gridSelection, type ColDef, type GridApi, type ICellRendererParams, type NexusGridProps } from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { FilterBar, GridToolbar, LiveNote, type FilterDimension } from '@/design-system/patterns'
import { Button, FilterChip, Input, Pill, SegmentedControl, Skeleton } from '@/design-system/primitives'
import { usePathname, useRouter, useSearchParams } from '@/lib/workspaces/navigation'
import { AreaPage } from '../../fulfillment/_area/AreaShell'
import { AreaGridFooter } from '../../fulfillment/_ui/AreaGridFooter'
import { Press } from '../../marketing/content/_parts/Press'
import { useUndo } from '../../marketing/content/_parts/useUndo'
import { download, query, seg, send, useRead } from '../_lib/api'
import type { ActivityHead, ActivityKind, ActivityPage, ActivityRow, SavedSearch } from '../_lib/types'
import { accountTitle, agoWords, changeLine, clock, count, dayWords, plural } from '../_lib/words'
import { ChannelTile } from '../_parts/ChannelTile'
import { SendAgainWindow, type SendAgainAsk } from '../_parts/SendAgainWindow'
import { toneOf } from '../_parts/stateTone'
import { useDesk } from '../_shell/ChannelsShell'
import { ErrorGroups } from './ErrorGroups'
import { JobsWindow } from './JobsWindow'
import { jobEffect } from './jobWords'
import { LiveEvents, useLiveEvents } from './LiveEvents'
import { RowPanel } from './RowPanel'
import { SaveSearch } from './SaveSearch'
import { askOf, filtersOf, paramsOf, savedParams, viewOf, type KindPick, type View } from './activityQuery'
import s from '../activity/activity.module.css'

const KIND_ICON: Record<ActivityKind, typeof Timer> = { push: ArrowUpFromLine, call: ArrowLeftRight, incoming: ArrowDownToLine, job: Timer }
const KIND_WORD: Record<ActivityKind, string> = { push: 'Push', call: 'Call', incoming: 'Incoming', job: 'Job' }
export const VERB = { cancel: 'Cancel', again: 'Send again', read: 'Read again', run: 'Run now' } as const
const NO_RIGHT = 'You do not have the right for this. Ask the owner.'
const CHIPS: ReadonlyArray<[KindPick, string]> = [['all', 'All'], ['push', 'Pushes'], ['call', 'Calls'], ['incoming', 'Incoming'], ['errors', 'Errors'], ['job', 'Jobs'], ['live', 'Live']]
const OWN_SEARCHES: ReadonlyArray<{ name: string; to: Partial<View> }> = [{ name: 'Refused prices', to: { kind: 'push', state: 'refused' } }, { name: 'Jobs that hang', to: { kind: 'job', state: 'bad' } }]
const idOf = (r: ActivityRow) => `${r.kind}:${r.id}`
const ROW_ID: NonNullable<NexusGridProps<ActivityRow>['getRowId']> = (p) => idOf(p.data)
const SELECTION = gridSelection<ActivityRow>({ selectAll: 'currentPage' }) as NexusGridProps<ActivityRow>['rowSelection']
const LOADING = { label: 'Reading the logs' }
type Cell = ICellRendererParams<ActivityRow>

const When = ({ data }: Cell) => { if (!data) return null; const at = new Date(data.at); return <span className={s.two}><span>{clock(at)}</span><small>{dayWords(at, new Date())}</small></span> }
const Kind = ({ data }: Cell) => { if (!data) return null; const Icon = KIND_ICON[data.kind]; return <span className={s.kind}><Icon size={14} aria-hidden /> {KIND_WORD[data.kind]}</span> }
const What = ({ data }: Cell) => data ? (
  <span className={s.what}>{data.photo ? <Thumbnail src={data.photo} alt="" /> : <span className={s.noPhoto} />}<span className={s.two}><span title={data.title}>{data.title}</span><small title={data.detail}>{data.detail}</small></span></span>
) : null
const Happened = ({ data }: Cell) => {
  if (!data) return null
  const c = data.what.change
  if (!c) return <span className={s.cut} title={data.what.words ?? undefined}>{data.what.words}</span>
  return <span className={s.two}><ChangeValue changes={[changeLine({ label: c.kind === 'price' ? 'Price' : 'Stock', from: c.from, to: c.to, currency: c.currency })]} />{data.what.words && <small title={data.what.words}>{data.what.words}</small>}</span>
}
const Place = ({ data }: Cell) => data ? <span className={s.kind}><ChannelTile size="sm" channel={data.channel} /> {data.place}</span> : null
const State = ({ data }: Cell) => data ? <Pill tone={toneOf(data)} dot size="sm">{data.word}</Pill> : null
const By = ({ data }: Cell) => <span className={s.cut}>{data?.who ? data.who.name : data?.kind === 'job' ? 'Nexus' : ''}</span>

export function ActivityClient() {
  const params = useSearchParams(), router = useRouter(), pathname = usePathname()
  const narrow = useNarrow()
  const { desk, may } = useDesk()
  const { done, failed } = useUndo()
  const view = useMemo(() => viewOf(params), [params])
  const [paused, setPaused] = useState(false), [liveClosed, setLiveClosed] = useState(false)
  const live = view.kind === 'live'
  const [together, setTogether] = useState(params.get('grouped') === '1')
  const groups = view.kind === 'errors' && together

  const go = useCallback((next: Partial<View>, keepPage = false) => {
    const q = new URLSearchParams(paramsOf({ ...viewOf(params), ...(keepPage ? {} : { page: 1 }), ...next }))
    router.replace(q.size ? `${pathname}?${q}` : pathname, { scroll: false })
  }, [params, pathname, router])
  const pick = (kind: KindPick, state = '', more: Partial<View> = {}) => { setOpenId(null); setLiveClosed(false); go({ kind, state, problem: '', about: '', q: '', product: '', listing: '', hours: 24, ...more }) }

  // The words of the search box go to the server when the typing rests.
  const [words, setWords] = useState(view.q)
  const box = useRef<HTMLInputElement>(null)
  useEffect(() => { setWords(view.q) }, [view.q])
  useEffect(() => { if (words.trim() === view.q) return; const timer = window.setTimeout(() => go({ q: words.trim() }), 300); return () => window.clearTimeout(timer) }, [words, view.q, go])

  const head = useRead<ActivityHead>('/channel-desk/activity/head', 60_000)
  const list = useRead<ActivityPage>(groups ? null : query('/channel-desk/activity', askOf(view)), live && paused ? 0 : live ? 5_000 : 20_000)
  const events = useLiveEvents(live && !paused, () => void list.reload())
  const saved = useRead<{ items: SavedSearch[] }>('/sync-logs/saved-searches')
  // Between two filters the old rows stay, a little paler, so nothing jumps.
  const last = useRef<ActivityPage | null>(null)
  if (list.data) last.current = list.data
  const page = list.data ?? (list.error ? null : last.current)
  const rows = useMemo(() => page?.rows ?? [], [page])
  const f = head.data?.facts
  const now = new Date()

  const [openId, setOpenId] = useState<string | null>(null)
  const at = rows.findIndex((r) => idOf(r) === openId)
  const open = rows[at] ?? null
  const [ask, setAsk] = useState<SendAgainAsk | null>(null)
  const [jobs, setJobs] = useState(false)
  const [saving, setSaving] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [ticked, setTicked] = useState<ActivityRow[]>([])
  const grid = useRef<GridApi<ActivityRow> | null>(null)
  const ready = useCallback((e: { api: GridApi<ActivityRow> }) => { grid.current = e.api; setTicked([]) }, [])
  const ticking = useMemo(() => ({ rowSelection: SELECTION, onSelectionChanged: (e: { api: GridApi<ActivityRow> }) => setTicked(e.api.getSelectedRows()) }), [])
  const pressRow = useCallback((e: { data?: ActivityRow; event?: Event | null }) => { if (e.data && !(e.event?.target as HTMLElement | null)?.closest('a, button, input, [role="checkbox"]')) setOpenId(idOf(e.data)) }, [])
  const rowClass = useMemo(() => ({ [s.on]: (p: { data?: ActivityRow }) => !!p.data && idOf(p.data) === openId }), [openId])
  const reload = useCallback(() => { void list.reload(); void head.reload(); void desk.reload() }, [list, head, desk])

  /** The Undo of a cancel. A change that got a newer one in between stays cancelled, and that is said. */
  const bringBack = useCallback((ids: string[]) => async (): Promise<string | null | { said: string }> => {
    const { data, error } = await send<{ count: number; stays: number }>('POST', '/outbound-queue/bulk-uncancel', { ids })
    reload()
    return error ?? (data!.count === 0 ? 'A newer change stands in its place.' : data!.stays ? { said: `${plural(data!.stays, 'change')} got a newer one and stay cancelled.` } : null)
  }, [reload])
  const [runAsk, setRunAsk] = useState<ActivityRow | null>(null)
  const act = useCallback(async (r: ActivityRow, yes = false) => {
    if (r.act === 'again') { setAsk({ ids: [r.id] }); return }
    if (r.act === 'run' && !yes && jobEffect(r.job ?? '')) { setRunAsk(r); return }
    setRunAsk(null)
    const [path, said] = r.act === 'cancel' ? [`/outbound-queue/${seg(r.id)}/cancel`, `Cancelled. ${r.place} keeps the value it has.`]
      : r.act === 'read' ? [`/sync-logs/webhooks/${seg(r.id)}/${r.state === 'bad' ? 'retry' : 'replay'}`, 'Nexus reads the message again.'] : [`/sync-logs/cron/${seg(r.job ?? '')}/trigger`, `“${r.title}” starts now.`]
    setBusy(idOf(r))
    const { error } = await send('POST', path)
    setBusy(null)
    if (error) failed(error); else done(said, r.act === 'cancel' ? bringBack([r.id]) : undefined)
    reload()
  }, [bringBack, done, failed, reload])
  const cancelMany = async (ids: string[]) => {
    setBusy('many')
    const { data, error } = await send<{ count: number }>('POST', '/outbound-queue/bulk-cancel', { ids })
    setBusy(null)
    if (error) failed(error); else done(`${plural(data!.count, 'change')} cancelled. The channels keep the values they have.`, data!.count ? bringBack(ids) : undefined)
    grid.current?.deselectAll(); reload()
  }
  const heldAct = useCallback((r: ActivityRow) => (busy === idOf(r) ? 'One moment…' : (r.act === 'run' ? may.jobs : may.send) ? null : NO_RIGHT), [busy, may])

  // "/" searches, j and k go through the rows, Esc closes the row.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, [contenteditable="true"], [role="dialog"], [role="listbox"], [role="menu"]') || e.metaKey || e.ctrlKey || e.altKey) return
      const to = (r: ActivityRow | undefined) => { if (r) { setOpenId(idOf(r)); const node = grid.current?.getRowNode(idOf(r)); if (node) grid.current?.ensureNodeVisible(node) } }
      if (e.key === '/') { e.preventDefault(); box.current?.focus() }
      else if (e.key === 'j') to(rows[at < 0 ? 0 : Math.min(at + 1, rows.length - 1)])
      else if (e.key === 'k') to(rows[Math.max(at - 1, 0)])
      else if (e.key === 'Escape' && openId) setOpenId(null)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [rows, at, openId])

  const wide = !open && (!live || liveClosed)
  const cols = useMemo<ColDef<ActivityRow>[]>(() => [
    { colId: 'when', headerName: 'When', width: 96, cellRenderer: When, sortable: false },
    { colId: 'kind', headerName: 'Kind', width: 104, cellRenderer: Kind, sortable: false },
    { colId: 'what', headerName: 'Product, order or job', flex: 1.1, minWidth: 210, cellRenderer: What, sortable: false },
    { colId: 'happened', headerName: 'What happened', flex: 1.25, minWidth: 200, cellRenderer: Happened, sortable: false },
    { colId: 'place', headerName: 'Channel', width: 152, cellRenderer: Place, sortable: false },
    { colId: 'state', headerName: 'Result', width: 118, cellRenderer: State, sortable: false },
    { colId: 'by', headerName: 'Started by', width: 150, hide: !wide, cellRenderer: By, sortable: false },
    { colId: 'act', headerName: '', width: 122, sortable: false, cellRenderer: ({ data }: Cell) => (data?.act ? <Button size="sm" heldReason={heldAct(data)} onClick={(e) => { e.stopPropagation(); void act(data) }} aria-label={`${VERB[data.act]}: ${data.title}`}>{VERB[data.act]}</Button> : null) },
  ], [wide, act, heldAct])
  // On a phone the name of the card opens the row.
  const phoneCols = ['what', 'when', 'happened', 'place', 'state', 'act'].map((id) => id === 'what' ? { ...cols.find((c) => c.colId === id)!, cellRenderer: (p: Cell) => (p.data ? <Press touch onClick={() => setOpenId(idOf(p.data!))}><What {...p} /></Press> : null) } : cols.find((c) => c.colId === id)!)

  const accounts = desk.data?.accounts ?? []
  const channels = [...new Map(accounts.map((a) => [a.channel, a.channelName]))]
  const dims: FilterDimension[] = [
    { key: 'from', label: 'Channel', kind: 'listbox', placeholder: 'All channels', options: [{ value: '', label: 'All channels' }, ...channels.flatMap(([code, name]) => { const own = accounts.filter((a) => a.channel === code); return [...(own.length > 1 ? [{ value: code, label: `${name}, all accounts` }] : []), ...own.map((a) => ({ value: `a:${a.id}`, label: accountTitle(a) }))] })], value: view.from, onChange: (from) => go({ from, problem: '', about: '' }) },
    { key: 'state', label: 'Result', kind: 'listbox', placeholder: 'Any', options: [{ value: '', label: 'Any result' }, { value: 'wait', label: 'Waiting or running' }, { value: 'ok', label: 'Sent, read or done' }, { value: 'failed', label: 'Failed, can go again' }, { value: 'refused', label: 'Refused by the channel' }, { value: 'bad', label: 'All that failed' }, { value: 'slow', label: 'Slow down' }, { value: 'off', label: 'Cancelled or not sent' }], value: view.state, onChange: (state) => go({ state, ...(state === 'failed' || state === 'refused' ? { kind: 'push' as const } : {}) }) },
    ...(live ? [] : [{ key: 'time', label: 'Time', kind: 'listbox' as const, options: [{ value: '1', label: 'Last hour' }, { value: '24', label: 'Last 24 hours' }, { value: '168', label: '7 days' }, { value: '720', label: '30 days' }], value: String(view.hours), onChange: (hours: string) => go({ hours: Number(hours) }) }]),
  ]
  const clear = () => { setWords(''); go({ state: '', from: '', q: '', product: '', listing: '', problem: '', about: '', hours: 24 }) }
  const active = filtersOf(live ? { ...view, hours: 24 } : view)
  const again = page?.again ?? []
  const sendAgain = again.length > 0 && !live && <Button size="sm" variant="primary" heldReason={may.send ? null : NO_RIGHT} onClick={() => setAsk({ ids: again })}><Send size={13} aria-hidden /> Send {count(again.length)} again</Button>
  const total = page?.total ?? null
  const isNow = (to: Partial<View>) => (view.kind === to.kind && view.state === to.state)
  const search = <Input ref={box} size="sm" type="search" aria-label="Search the logs" placeholder="SKU, order or words of the channel" leadingIcon={<Search size={13} aria-hidden />} value={words} onChange={(e) => setWords(e.target.value)} />
  const exportFile = async () => { const no = await download(query('/channel-desk/activity/export', askOf(view))); if (no) failed(no) }
  // A read that fails again keeps the rows of before: the note beside the title says how old they are.
  const readFailed = list.error && !list.data && <div className={s.state}><Banner tone="danger" title="The logs could not be read" action={<Button size="sm" onClick={() => void list.reload()}>Try again</Button>}>{list.at ? `Last good read ${clock(new Date(list.at))}. ` : ''}{list.error}</Banner></div>
  const nothing = { title: active ? 'No row fits' : live ? 'Nothing in the last hour' : 'Nothing here in this time', message: active ? 'Take a filter away.' : undefined, ...(active ? { action: { label: 'Clear', onClick: clear } } : {}) }
  const footer = <AreaGridFooter offset={(view.page - 1) * view.size} pageSize={view.size} total={total} onPage={(offset) => go({ page: Math.floor(offset / view.size) + 1 }, true)} onPageSize={(size) => go({ size })} hints={narrow ? null : [{ keyLabel: '/', label: 'Search' }, { keyLabel: 'j', label: 'Next row' }, { keyLabel: 'k', label: 'Previous row' }, { keyLabel: 'Esc', label: 'Close the row' }]} />
  const canTick = view.kind === 'push' && !narrow
  const waiting = ticked.filter((r) => r.act === 'cancel').map((r) => r.id), sendable = ticked.filter((r) => r.act === 'again').map((r) => r.id)
  const panel = open ? <RowPanel row={open} first={at <= 0} last={at >= rows.length - 1} held={heldAct(open)} onGo={(d) => { const r = rows[at + d]; if (r) setOpenId(idOf(r)) }} onClose={() => setOpenId(null)} onAct={() => void act(open)} onProduct={(product) => { setOpenId(null); go({ kind: 'all', state: '', product, listing: '', problem: '', about: open.title, hours: 24 }) }} onDone={done} mode={narrow ? 'modal' : 'embedded'} />
    : live && !narrow && !liveClosed ? <LiveEvents events={events} paused={paused} onClose={() => setLiveClosed(true)} onDone={done} /> : null

  return (
    <AreaPage title="Activity" kind="sheet" actions={<>
      <LiveNote updatedAt={groups ? head.at : list.at} live={!list.error && !paused} failed={!!list.error} reading={list.reading && !list.data} onRefresh={reload} />
      <Button size="sm" heldReason={groups ? 'The file has single rows: choose “One by one”' : total === 0 ? 'No rows to export' : null} onClick={() => void exportFile()}><Download size={13} aria-hidden /> Export</Button>
    </>}>
      <GridDensityProvider value="compact">
        <div className={s.page} data-channels-area="" data-channels-fill=""><PageMark is="blue-states" />
          {!narrow && (
            <div className={s.top}>
              <div className={s.chart}>
                {head.data ? <Chart head={head.data} /> : <Skeleton height={104} />}
              </div>
              <MetricStrip size="sm" minTileWidth={118} metrics={[
                { label: 'Waiting to go', value: f ? count(f.waiting) : '…', hint: f?.oldestAt ? `oldest ${agoWords(new Date(f.oldestAt), now).replace(' ago', '')}` : f ? 'nothing waits' : 'reading', onClick: () => pick('push', 'wait', { hours: 720 }), active: isNow({ kind: 'push', state: 'wait' }) },
                { label: 'Failed, 24 h', value: f ? count(f.failed) : '…', hint: 'can go again', onClick: () => pick('push', 'failed'), active: isNow({ kind: 'push', state: 'failed' }) },
                { label: 'Refused, 24 h', value: f ? count(f.refused) : '…', hint: 'the channel said no', onClick: () => pick('push', 'refused'), active: isNow({ kind: 'push', state: 'refused' }) },
                { label: 'Slow calls', value: !f ? '…' : f.slowMs === null ? 'Not known' : `${(f.slowMs / 1000).toFixed(1)} s`, hint: !f ? 'reading' : f.slowMs === null ? 'no call in 24 hours' : '5 of 100 are slower' },
                { label: 'Nearest limit', value: !f ? '…' : f.limit ? `${f.limit.percent} %` : 'Not known', hint: f ? f.limit?.words ?? 'no channel said it' : 'reading' },
              ]} />
            </div>
          )}
          <div className={s.chips} role="group" aria-label="Kind of log">
            {CHIPS.map(([id, label]) => <FilterChip key={id} pressed={view.kind === id} count={id === 'live' || !page || live ? undefined : count(page.counts[id])} onClick={() => pick(id, '', { from: view.from, hours: view.hours })}>{id === 'live' && <span className={s.liveDot} aria-hidden />}{label}</FilterChip>)}
            {!narrow && <>
              <span className={s.grow} />
              <span className={s.savedLabel}>Saved searches</span>
              {OWN_SEARCHES.map((x) => <FilterChip key={x.name} pressed={isNow(x.to)} onClick={() => pick(x.to.kind!, x.to.state)}>{x.name}</FilterChip>)}
              {saved.data?.items.slice(0, 3).map((x) => <FilterChip key={x.id} pressed={JSON.stringify(savedParams(x)) === JSON.stringify(paramsOf({ ...view, page: 1 }))} onClick={() => router.replace(query(pathname, savedParams(x)), { scroll: false })}>{x.name}</FilterChip>)}
              {!!saved.data?.items.length && <Menu label="All" align="right" items={[...saved.data.items.map((x) => ({ id: x.id, label: x.name, onSelect: () => router.replace(query(pathname, savedParams(x)), { scroll: false }) })), ...saved.data.items.map((x) => ({ id: `d${x.id}`, label: `Delete “${x.name}”`, icon: <Trash2 size={13} />, ...(may.send ? {} : { disabled: true, description: NO_RIGHT }), onSelect: () => void removeSearch(x) }))]} />}
              <Button size="sm" variant="quiet" heldReason={may.send ? (active || view.kind !== 'all' ? null : 'Choose a filter first') : NO_RIGHT} onClick={() => setSaving(true)}><Save size={13} aria-hidden /> Save this search</Button>
            </>}
          </div>
          {(view.problem || view.product || view.listing) && (
            <div className={s.only}><Pill tone="info">Only: {view.about || (view.product ? 'one product' : view.listing ? 'one listing' : 'one problem')}</Pill><Button size="sm" variant="link" onClick={() => go({ problem: '', product: '', listing: '', about: '' })}><X size={12} aria-hidden /> Show all rows</Button></div>
          )}
          {narrow && <div className={s.phoneTools}>{search}<FilterBar layout="chips" dimensions={dims} activeCount={active} onClear={clear} />{view.kind === 'errors' && <Together value={together} onChange={setTogether} />}{view.kind === 'job' && <Button touch onClick={() => setJobs(true)}><ListChecks size={14} aria-hidden /> All jobs</Button>}{live && <PauseButton paused={paused} onChange={setPaused} touch />}{sendAgain}</div>}
          <div className={s.work} data-open={panel && !narrow ? '' : undefined}>
            {groups ? <ErrorGroups channel={view.from.startsWith('a:') ? accounts.find((a) => `a:${a.id}` === view.from)?.channel ?? '' : view.from} names={new Map(channels)} may={may.send} onDone={done} onFailed={failed} tools={<Together value={together} onChange={setTogether} />} narrow={narrow} />
              : narrow ? (readFailed || (!page ? <div className={s.state}><Skeleton height={300} /></div> : rows.length === 0 ? <div className={s.state}><EmptyState title={nothing.title} description={nothing.message} action={active ? <Button onClick={clear}>Clear</Button> : undefined} /></div>
                : <><GridCardList<ActivityRow> label="Logs" rows={rows} rowId={idOf} columns={phoneCols} />{footer}</>))
              : (
                <GridCard
                  className={s.card}
                  toolbar={(
                    <GridToolbar count={<b className={s.count}>{total === null ? 'Reading…' : plural(total, 'row')}</b>} right={<>
                      {view.kind === 'errors' && <Together value={together} onChange={setTogether} />}
                      {view.kind === 'job' && <Button size="sm" onClick={() => setJobs(true)}><ListChecks size={13} aria-hidden /> All jobs</Button>}
                      {live && <PauseButton paused={paused} onChange={setPaused} />}
                      {sendAgain}
                    </>}>
                      {ticked.length > 0 ? (
                        <GridSelectionActions>
                          <span className={s.count}>{ticked.length} chosen</span>
                          <Button size="sm" variant="primary" heldReason={!may.send ? NO_RIGHT : sendable.length ? null : 'None of them failed for a reason that sending again helps'} onClick={() => setAsk({ ids: sendable })}><SelectionLabel>Send {sendable.length || ''} again</SelectionLabel></Button>
                          <Button size="sm" heldReason={!may.send ? NO_RIGHT : busy === 'many' ? 'One moment…' : waiting.length ? null : 'None of them waits'} onClick={() => void cancelMany(waiting)}><SelectionLabel>Cancel {waiting.length || ''}</SelectionLabel></Button>
                          <Button size="sm" variant="link" onClick={() => grid.current?.deselectAll()}>Clear</Button>
                        </GridSelectionActions>
                      ) : <><span className={s.search}>{search}</span><FilterBar layout="chips" dimensions={dims} activeCount={active} onClear={clear} /></>}
                    </GridToolbar>
                  )}
                  footer={footer}
                >
                  {readFailed || <NexusGrid<ActivityRow>
                    key={canTick ? 'tick' : 'plain'} rowData={rows} columnDefs={cols} getRowId={ROW_ID} density="compact" rows="two-line" fill loading={!page} {...(canTick ? ticking : {})}
                    loadingOverlayComponent={GridLoadingOverlay} loadingOverlayComponentParams={LOADING} noRowsOverlayComponent={GridNoRowsOverlay} noRowsOverlayComponentParams={nothing}
                    onGridReady={ready} onRowClicked={pressRow}
                    rowClassRules={rowClass} />}
                </GridCard>
              )}
            {panel && (narrow ? panel : <aside className={s.panel}>{panel}</aside>)}
          </div>
        </div>
      </GridDensityProvider>
      <SendAgainWindow ask={ask} onClose={() => setAsk(null)} onDone={(w) => { done(w); grid.current?.deselectAll(); reload() }} />
      <Modal open={!!runAsk} onClose={() => setRunAsk(null)} size="sm" title={`Run “${runAsk?.title ?? ''}” now?`}
        footer={<><Button onClick={() => setRunAsk(null)}>Not now</Button><Button variant="primary" onClick={() => void act(runAsk!, true)}>Run it now</Button></>}>
        <p>{jobEffect(runAsk?.job ?? '')} Nexus does this by itself at its time.</p>
      </Modal>
      <JobsWindow open={jobs} may={may.jobs} onClose={() => { setJobs(false); reload() }} onDone={done} />
      <SaveSearch open={saving} params={paramsOf({ ...view, page: 1 })} onClose={() => setSaving(false)} onDone={(w) => { done(w); void saved.reload() }} />
    </AreaPage>
  )

  async function removeSearch(x: SavedSearch) {
    const { error } = await send('DELETE', `/sync-logs/saved-searches/${seg(x.id)}`)
    void saved.reload()
    if (error) { failed(error); return }
    done(`“${x.name}” is deleted.`, async () => { const back = await send('POST', '/sync-logs/saved-searches', { name: x.name, surface: x.surface, filters: x.filters }); void saved.reload(); return back.error })
  }
}

function Together({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return <SegmentedControl ariaLabel="How the errors are shown" size="sm" value={value ? 'groups' : 'rows'} onChange={(v) => onChange(v === 'groups')} options={[{ value: 'rows', label: 'One by one' }, { value: 'groups', label: 'Put together' }]} />
}
function PauseButton({ paused, onChange, touch }: { paused: boolean; onChange: (v: boolean) => void; touch?: boolean }) {
  return <Button size={touch ? 'md' : 'sm'} touch={touch} onClick={() => onChange(!paused)}>{paused ? <><Play size={13} aria-hidden /> Go on</> : <><Pause size={13} aria-hidden /> Pause</>}</Button>
}
function Chart({ head }: { head: ActivityHead }) {
  const all = head.hours.reduce((n, h) => n + h.calls, 0), bad = head.hours.reduce((n, h) => n + h.failed, 0)
  const worst = head.hours.reduce((a, b) => (b.failed > a.failed ? b : a), head.hours[0])
  const idle = all === 0 ? 'No call in the last 24 hours.' : worst && worst.failed > 0 ? `Point at an hour. Most failed at ${clock(new Date(worst.at))}: ${worst.failed} of ${worst.calls}.` : 'Point at an hour. No call failed.'
  return <DayBars label={`Calls per hour in the last 24 hours, ${count(all)} calls, ${count(bad)} failed`} start={`${dayWords(new Date(head.hours[0].at), new Date())} ${clock(new Date(head.hours[0].at))}`} end="Now" height={56} labels={{ idle }}
    days={head.hours.map((h) => ({ id: h.at, value: h.calls, label: `${dayWords(new Date(h.at), new Date())} ${clock(new Date(h.at))}: ${count(h.calls)} calls, ${count(h.failed)} failed`, parts: { ok: h.calls - h.failed, bad: h.failed } }))}
    keys={[{ id: 'ok', label: `Calls ${count(all)}`, tone: 'cat-1' }, { id: 'bad', label: `Failed ${count(bad)}`, tone: 'bad' }]} />
}
