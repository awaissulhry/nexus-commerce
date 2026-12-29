'use client'

/** Found on the channel: read a market, look at what has no product or an unsure one, and say what is right. */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, CircleCheck, CircleX, Link2, RefreshCw, Zap } from 'lucide-react'
import { Banner, EmptyState, Modal, ResourcePickerDialog, useNarrow } from '@/design-system/components'
import { GridCard, GridDensityProvider, GridSelectionActions, IdentityCell, NexusGrid, SelectionLabel, gridSelection, numericColumn, rowHeightFor, type ColDef, type GridReadyEvent, type ICellRendererParams } from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { GridToolbar } from '@/design-system/patterns'
import { LiveNote } from '@/design-system/patterns/LiveNote'
import { Button, FilterChip, Pill, SegmentedControl, Tag } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import Link from '@/lib/workspaces/Link'
import { AreaGridFooter } from '../fulfillment/_ui/AreaGridFooter'
import { useSkuSearch } from '../fulfillment/outbound/fba/send/useSkuSearch'
import { read, send } from '../products/_tabs/api'
import { studio } from '../products/_tabs/places'
import { useSay } from '../products/_tabs/useUndoBar'
import type { Fresh } from './ReconciliationClient'
import { ALL, CHANNELS, CUT, STATES, confirmHeld, countsOf, looksLikeId, marketChips, marketHint, marketName, matchWords, placeName, priceWords, runSaid, sizeWords, stateOf, wasCut, type Address, type ReconChannel, type ReconPage, type ReconRow, type ReconStats, type RunAnswer, type Said } from './reconModel'
import { bulkWords, channelWord, reasonWords, type BulkAnswer } from './reconWords'
import l from '../products/_tabs/lists.module.css'
import s from './reconciliation.module.css'

const MEDIA_ROW = rowHeightFor('media', 'compact')
const still = { sortable: false, suppressHeaderMenuButton: true } as const
const numeric = numericColumn as ColDef<ReconRow>
const cell = (C: (p: { row: ReconRow }) => ReactNode) => ({ data }: ICellRendererParams<ReconRow>) => (data ? <C row={data} /> : null)
const rowId = ({ data }: { data: ReconRow }) => data.id, SELECTION = gridSelection<ReconRow>({ selectAll: 'currentPage' })
const KEYS = [{ keyLabel: '↑ ↓', label: 'move' }, { keyLabel: 'Space', label: 'tick the row' }]
export const POLL_SECONDS = 60
const many = (n: number) => `${n.toLocaleString('en-GB')} ${n === 1 ? 'listing' : 'listings'}`


// ── What a cell and a card draw ──
function Product({ row }: { row: ReconRow }) {
  if (!row.matchedProduct) return <span className={l.quiet}>No product yet</span>
  return <IdentityCell noImage title={<Link className={`${l.cut} ${s.product}`} href={studio(row.matchedProduct.id)} title={row.matchedProduct.name}>{row.matchedProduct.name}</Link>}
    sub={<span className={l.line} title={sizeWords(row)}><span className={l.cut}>{sizeWords(row)}</span>{row.isVariationChild && row.parentAsin && <span className={l.mono}>Parent {row.parentAsin}</span>}</span>} />
}
function Sure({ row }: { row: ReconRow }) { const { label, tone } = matchWords(row.matchMethod, row.matchConfidence); return <Pill tone={tone}>{label}</Pill> }
/** In the table: how sure on top, by what under it. So the column is narrow and stands beside the buttons, not behind them. */
function SureInRow({ row }: { row: ReconRow }) {
  const { label, tone } = matchWords(row.matchMethod, row.matchConfidence), [how, percent] = label.split(' · ')
  return percent ? <span className={s.sure}><Pill tone={tone}>{percent}</Pill><small>{how}</small></span> : <Pill tone={tone}>{how}</Pill>
}
function State({ row }: { row: ReconRow }) { const one = stateOf(row.reconciliationStatus); return <Tag tone={one.tone}>{one.label}</Tag> }

export function Found({ at, go, held, onFresh }: { at: Address; go: (next: Partial<Address>) => void; held: string | null; onFresh: (fresh: Fresh | null) => void }) {
  const narrow = useNarrow(), say = useSay(), { status } = useAuth()
  const [stats, setStats] = useState<ReconStats | null>(null), [list, setList] = useState<ReconPage | null>(null), [problem, setProblem] = useState<string | null>(null)
  const [readAt, setReadAt] = useState<number | null>(null), [reading, setReading] = useState(false)
  const [picked, setPicked] = useState<string[]>([]), [busy, setBusy] = useState<Record<string, string>>({}), [refused, setRefused] = useState<Record<string, string>>({})
  const [linking, setLinking] = useState<ReconRow | null>(null), [asking, setAsking] = useState(false), [allBusy, setAllBusy] = useState<string | null>(null)
  const [running, setRunning] = useState<string | null>(null), [said, setSaid] = useState<Said | null>(null)
  const grid = useRef<{ deselectAll: () => void; resetRowHeights: () => void } | null>(null), turn = useRef(0)

  // ── Reading: the numbers of all markets, and one page of rows. A newer read wins. ──
  const load = useCallback(async () => {
    const mine = ++turn.current
    setReading(true)
    const [numbers, rows] = await Promise.all([
      read<ReconStats>(`/reconciliation/stats?${new URLSearchParams({ channel: at.channel, marketplace: ALL })}`),
      read<ReconPage>(`/reconciliation/items?${new URLSearchParams({ channel: at.channel, marketplace: at.market, status: at.state, page: String(at.page), pageSize: String(at.size) })}`),
    ])
    if (mine !== turn.current) return
    setReading(false)
    if (numbers.data) setStats(numbers.data)
    if (rows.data) { setList(rows.data); setPicked([]); grid.current?.deselectAll() }
    setProblem(numbers.error ?? rows.error)
    if (numbers.data && rows.data) setReadAt(Date.now())
  }, [at.channel, at.market, at.state, at.page, at.size])
  useEffect(() => { setList(null); setRefused({}); if (status === 'authed') void load() }, [status, load])
  // A run goes on at the server, so the list looks again every minute; never while a person has ticked rows or a window is open.
  const calm = !picked.length && !linking && !asking && !allBusy
  useEffect(() => {
    if (status !== 'authed' || !calm) return
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load() }, POLL_SECONDS * 1_000)
    return () => window.clearInterval(timer)
  }, [status, calm, load])
  useEffect(() => { onFresh({ at: readAt, reading, failed: !!problem, again: () => void load() }) }, [onFresh, readAt, reading, problem, load])
  useEffect(() => () => onFresh(null), [onFresh])

  // ── Asking the channel what it holds ──
  const run = async (market: string) => {
    setRunning(market); setSaid(null)
    const answer = await send<RunAnswer>('/reconciliation/run', { channel: at.channel, marketplace: market })
    setRunning(null)
    setSaid(answer.data ? runSaid(answer.data) : wasCut(answer.status, typeof answer.body?.error === 'string') ? CUT : { tone: 'danger', title: `${placeName(at.channel, market)} was not read.`, lines: [reasonWords(answer.body?.error ?? answer.error)] })
    if (at.page > 1) go({ page: 1 }); else void load()
  }

  // ── One row ──
  const act = async (row: ReconRow, doing: string, path: string, body: Record<string, unknown>, done: string, undo?: () => Promise<string | null>): Promise<boolean> => {
    setBusy((all) => ({ ...all, [row.id]: doing })); setRefused(({ [row.id]: _old, ...rest }) => rest)
    const answer = await send(`/reconciliation/items/${row.id}/${path}`, { ...body, reviewedBy: 'operator' })
    setBusy(({ [row.id]: _done, ...rest }) => rest)
    // A refusal keeps the buttons and says why under them.
    if (answer.error !== null) { setRefused((all) => ({ ...all, [row.id]: reasonWords(answer.body?.error ?? answer.error) })); return false }
    say.done(done, undo); void load()
    return true
  }
  const confirm = (row: ReconRow) => void act(row, 'Confirming…', 'confirm', {}, `Confirmed: ${row.externalSku}`)
  /** Back to the state it had. A confirmed listing cannot go back this way: the server takes no "confirmed" without its check. */
  const undoOf = (before: string, path: string, body: Record<string, unknown>) => (before === 'CONFIRMED' ? undefined : async () => { const answer = await send(path, { ...body, status: before, reviewedBy: 'operator' }); void load(); return answer.error })
  const mark = (row: ReconRow, state: 'IGNORE' | 'CONFLICT') => void act(row, 'Saving…', 'status', { status: state }, `${stateOf(state).label}: ${row.externalSku}`, undoOf(row.reconciliationStatus, `/reconciliation/items/${row.id}/status`, {}))
  const link = async (row: ReconRow, productId: string) => { setLinking(null); await act(row, 'Linking…', 'link', { productId }, `Linked: ${row.externalSku}. Now confirm it.`) }

  // ── Many rows ──
  const confirmMany = async (words: string, path: string, body: Record<string, unknown>) => {
    setAsking(false); setAllBusy(words)
    const answer = await send<BulkAnswer>(path, { ...body, reviewedBy: 'operator' })
    setAllBusy(null)
    if (answer.data && !answer.data.failed) say.done(bulkWords(answer.data).replace(/^✓ /, '')); else setSaid({ tone: answer.data ? 'warning' : 'danger', title: answer.data ? bulkWords(answer.data) : reasonWords(answer.body?.error ?? answer.error), lines: [] })
    void load()
  }
  const ignoreMany = async () => {
    const ids = picked
    setAllBusy('Ignoring…')
    const answer = await send<BulkAnswer>('/reconciliation/bulk/status', { ids, status: 'IGNORE', reviewedBy: 'operator' })
    setAllBusy(null)
    if (answer.data) say.done(`Ignored ${answer.data.succeeded}.${answer.data.failed ? ` ${answer.data.failed} not.` : ''}`, undoOf(at.state, '/reconciliation/bulk/status', { ids })); else say.failed(reasonWords(answer.body?.error ?? answer.error))
    void load()
  }

  const rows = list?.rows ?? [], sure = list?.highConfidence ?? 0, counts = countsOf(stats, at.market), allCounts = countsOf(stats, ALL), waits = at.state === 'PENDING'
  const nothingYet = stats !== null && allCounts.total === 0
  const verbs = (row: ReconRow, touch = false) => {
    const size = touch ? 'md' as const : 'xs' as const, name = row.externalSku, doing = busy[row.id]
    const buttons = (
      <span className={touch ? s.cardVerbs : s.verbs}>
        {row.reconciliationStatus === 'PENDING' && <Button size={size} touch={touch} variant="primary" heldReason={held ?? confirmHeld(row)} aria-label={`Confirm ${name}`} onClick={() => confirm(row)}><CircleCheck size={12} aria-hidden /> Confirm</Button>}
        <Button size={size} touch={touch} heldReason={held} aria-label={`Link ${name} to a product`} onClick={() => setLinking(row)}><Link2 size={12} aria-hidden /> Link…</Button>
        {row.reconciliationStatus !== 'IGNORE' && <Button size={size} touch={touch} heldReason={held} aria-label={`Ignore ${name}`} onClick={() => mark(row, 'IGNORE')}><CircleX size={12} aria-hidden /> Ignore</Button>}
        {row.reconciliationStatus !== 'CONFLICT' && <Button size={size} touch={touch} heldReason={held} aria-label={`Mark ${name} as not right`} onClick={() => mark(row, 'CONFLICT')}><AlertTriangle size={12} aria-hidden /> Not right</Button>}
      </span>
    )
    // The words stand where the buttons stood, in the same room: nothing under a card moves.
    return doing ? <span className={s.doing}><span aria-hidden>{buttons}</span><span className={l.quiet} role="status">{doing}</span></span> : buttons
  }
  const why = (row: ReconRow) => refused[row.id] && <span className={s.reason} role="alert">{refused[row.id]}</span>
  const columns = useMemo<ColDef<ReconRow>[]>(() => [
    { ...still, colId: 'found', headerName: 'On the channel', flex: 1.4, minWidth: 194, cellRenderer: cell(({ row }) => <IdentityCell noImage title={<span className={`${l.cut} ${l.strong}`} title={row.title ?? undefined}>{row.title ?? 'No title'}</span>} sub={<span className={l.line}><span className={`${l.cut} ${l.mono}`} title={row.externalSku}>{row.externalSku}</span>{row.externalListingId && <span className={l.mono}>{row.externalListingId}</span>}</span>} />) },
    { ...still, colId: 'market', headerName: 'Market', width: 122, cellRenderer: cell(({ row }) => <>{marketName(row.marketplace)}</>) },
    { ...still, colId: 'price', headerName: 'Price', width: 96, ...numeric, cellRenderer: cell(({ row }) => <span className={s.number}>{priceWords(row)}</span>) },
    { ...still, colId: 'pieces', headerName: 'Pieces', width: 72, ...numeric, cellRenderer: cell(({ row }) => <span className={s.number}>{row.channelQuantity ?? '—'}</span>) },
    { ...still, colId: 'product', headerName: 'Product in Nexus', flex: 1.2, minWidth: 176, cellRenderer: cell(Product) },
    { ...still, colId: 'sure', headerName: 'How it was found', width: 156, cellRenderer: cell(SureInRow) },
    { ...still, colId: 'act', headerName: 'Action', width: 352, pinned: 'right', cellRenderer: cell(({ row }) => <span className={s.act}>{verbs(row)}{why(row)}</span>) },
    // Another list makes a new `refused`, so the buttons never act on the list before.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [busy, refused, held])
  // A row that was refused is as high as its reason: the words stand whole under the buttons (about 56 letters in a line).
  const whyNot = useRef(refused); whyNot.current = refused
  const rowHeight = useCallback((p: { data?: ReconRow }) => { const reason = p.data && whyNot.current[p.data.id]; return reason ? Math.max(MEDIA_ROW, 40 + 16 * Math.ceil(reason.length / 56)) : MEDIA_ROW }, [])
  useEffect(() => { grid.current?.resetRowHeights() }, [refused])
  const onReady = useCallback((e: GridReadyEvent<ReconRow>) => { grid.current = e.api }, []), onSelect = useCallback((e: { api: GridReadyEvent<ReconRow>['api'] }) => setPicked(e.api.getSelectedRows().map((r) => r.id)), [])

  // ── What stands above the list ──
  const one = at.market !== ALL, runHeld = held ?? (running ? 'It is being read now.' : null), ebayAll = at.channel === 'EBAY' ? 'eBay is read one market at a time. Choose a market.' : null
  const spin = running ? <RefreshCw size={13} className={s.spin} aria-hidden /> : null
  const runs = <span className={s.runs}>
    <Button size={narrow ? 'md' : 'sm'} touch={narrow} heldReason={runHeld ?? (one ? null : 'Choose one market first.')} onClick={() => void run(at.market)}>{running === at.market && one ? spin : <RefreshCw size={13} aria-hidden />} Read {one ? marketName(at.market) : 'one market'}</Button>
    <Button size={narrow ? 'md' : 'sm'} touch={narrow} variant="primary" heldReason={runHeld ?? ebayAll} onClick={() => void run(ALL)}>{running === ALL ? spin : <Zap size={13} aria-hidden />} Read all markets</Button>
  </span>
  const above = (
    <div className={l.above}>
      <div className={s.where}>
        <SegmentedControl size="sm" ariaLabel="Channel" options={CHANNELS.map((value) => ({ value, label: channelWord(value) }))} value={at.channel} onChange={(channel) => go({ channel: channel as ReconChannel })} />
        <div className={l.chips} role="group" aria-label="Market">{marketChips(stats, at.state).map(({ market, count }) => <FilterChip key={market} size="md" pressed={at.market === market} count={count ?? '…'} title={marketHint(stats, market)} onClick={() => go({ market })}>{marketName(market)}</FilterChip>)}</div>
        {runs}
      </div>
      <div className={l.chips} role="group" aria-label="State">{STATES.map(({ id, label }) => <FilterChip key={id} size="md" pressed={at.state === id} count={counts.of(id) ?? '…'} onClick={() => go({ state: id })}>{label}</FilterChip>)}
        <span className={s.total}>{counts.total === null ? '…' : `${many(counts.total)} in all`}</span></div>
      {running && <Banner tone="info" title={`Reading ${placeName(at.channel, running)}…`}>One market takes about 5 minutes{running === ALL ? ', all of them about 25' : ''}. You can go on working on another page.</Banner>}
      {said && <Banner tone={said.tone} title={said.title} onDismiss={() => setSaid(null)} action={said === CUT ? <Button size="sm" onClick={() => void load()}>Read again</Button> : undefined}>{said.lines.length > 0 && <ul className={s.lines}>{said.lines.map((line) => <li key={line}>{line}</li>)}</ul>}</Banner>}
      {problem && list && <Banner tone="warning" title="Could not read again" action={<Button size="sm" onClick={() => void load()}>Try again</Button>}>{problem} You see what was read before.</Banner>}
    </div>
  )

  // ── The list ──
  const sureButton = waits && sure > 0 && <Button size={narrow ? 'md' : 'sm'} touch={narrow} variant="primary" heldReason={held ?? allBusy} onClick={() => setAsking(true)}><CircleCheck size={13} aria-hidden /> Confirm all {sure.toLocaleString('en-GB')} sure ones…</Button>
  const bulk = <>
    {waits && <Button size={narrow ? 'md' : 'sm'} touch={narrow} variant="primary" heldReason={held ?? allBusy} onClick={() => void confirmMany('Confirming…', '/reconciliation/bulk/confirm', { ids: picked })}><CircleCheck size={13} aria-hidden /> <SelectionLabel>Confirm {picked.length}</SelectionLabel></Button>}
    {at.state !== 'IGNORE' && <Button size={narrow ? 'md' : 'sm'} touch={narrow} heldReason={held ?? allBusy} onClick={() => void ignoreMany()}><CircleX size={13} aria-hidden /> <SelectionLabel>Ignore {picked.length}</SelectionLabel></Button>}
  </>
  const empty = !list ? <EmptyState title={problem ? 'Nexus could not read the list' : 'Reading…'} description={problem ?? undefined} action={problem ? <Button size="sm" onClick={() => void load()}>Try again</Button> : undefined} />
    : nothingYet ? <EmptyState title={`Nothing was read from ${channelWord(at.channel)} yet`} description={<span className={s.steps}>
      <span>1. Press “{ebayAll ? 'Read' : 'Read all markets'}”{ebayAll ? ' with one market chosen' : ''}: Nexus asks {channelWord(at.channel)} what is on sale. About 5 minutes for a market.</span>
      <span>2. Press “Confirm all sure ones”: their SKU is the same as in Nexus.</span>
      <span>3. Look at the others one by one: link them to a product, or ignore them.</span></span>} />
      : <EmptyState title={stateOf(at.state).empty} description={one ? `In ${placeName(at.channel, at.market)}.` : undefined} />
  const footer = <AreaGridFooter offset={(at.page - 1) * at.size} pageSize={at.size} total={list?.total ?? null} onPage={(first) => go({ page: Math.floor(first / at.size) + 1 })} onPageSize={(size) => go({ size })} hints={KEYS} />
  return (
    <GridDensityProvider value="compact">
      <div className={`${l.page} ${l.docked}`}>
        {above}
        {narrow ? (
          <div className={l.cards}><GridCardList<ReconRow>
            label={stateOf(at.state).label} rows={list ? rows : problem ? [] : null} rowId={(r) => r.id} touch state={list && rows.length ? undefined : list || problem ? empty : undefined} beforeHeader={sureButton || undefined}
            columns={['found', 'state', 'sku', 'market', 'product', 'sure', 'act'].map((colId) => ({ colId, headerName: { found: 'On the channel', state: 'State', sku: 'SKU', market: 'Market', product: 'Product', sure: 'Found by', act: 'Do' }[colId], valueGetter: colId === 'found' ? (p) => p.data?.title ?? '' : undefined }))}
            fields={{
              found: { role: 'title', draw: (r) => <span className={l.wrap}>{r.title ?? 'No title'}</span> }, state: { role: 'aside', draw: (r) => <State row={r} /> }, sku: { role: 'subtitle', draw: (r) => <span className={`${l.wrap} ${l.mono}`}>{[r.externalSku, r.externalListingId].filter(Boolean).join(' · ')}</span> },
              market: { role: 'field', draw: (r) => <span>{marketName(r.marketplace)} · {priceWords(r)} · {r.channelQuantity ?? '—'} pieces</span> }, product: { role: 'field', draw: (r) => <Product row={r} /> }, sure: { role: 'field', draw: (r) => <Sure row={r} /> },
              act: { role: 'footer', draw: (r) => <span className={s.act}>{verbs(r, true)}{why(r)}</span> },
            }}
            count={list ? <><b>{list.total.toLocaleString('en-GB')}</b> {list.total === 1 ? 'listing' : 'listings'}</> : undefined}
            meta={<LiveNote updatedAt={readAt} live={false} pollSeconds={POLL_SECONDS} failed={!!problem} reading={reading} onRefresh={() => void load()} />}
            selection={{ selected: picked, onChange: (ids) => setPicked([...ids]), actions: bulk }}
          />{list && list.totalPages > 1 && <div className={s.pager}>{footer}</div>}</div>
        ) : (
          <GridCard dock toolbar={picked.length ? <GridToolbar count={`${picked.length} ticked`}><GridSelectionActions>{bulk}<Button size="sm" variant="link" onClick={() => grid.current?.deselectAll()}>Clear</Button></GridSelectionActions></GridToolbar>
            : <GridToolbar count={list ? <><b>{list.total.toLocaleString('en-GB')}</b> {stateOf(at.state).label.toLowerCase()} in {placeName(at.channel, at.market)}. The surest are on top</> : '…'} right={allBusy ? <span className={l.quiet}>{allBusy}</span> : sureButton || undefined} />}
            footer={footer}>
            <NexusGrid<ReconRow> fill rows="media" rowData={list ? rows : undefined} loading={!list && !problem} getRowId={rowId} getRowHeight={rowHeight} columnDefs={columns} rowSelection={SELECTION} suppressCellFocus={false} noRowsOverlayComponent={() => empty} onGridReady={onReady} onSelectionChanged={onSelect} />
          </GridCard>
        )}
      </div>

      {/* The only step that touches many listings at once, and it has no Undo: it says its number and what follows. */}
      <Modal open={asking} onClose={() => setAsking(false)} size="sm" title={`Confirm ${many(sure)}?`}
        footer={<><Button onClick={() => setAsking(false)}>Cancel</Button><Button variant="primary" onClick={() => void confirmMany('Confirming…', '/reconciliation/bulk/confirm-all-high', { channel: at.channel, marketplace: at.market === ALL ? undefined : at.market })}>Confirm {sure.toLocaleString('en-GB')}</Button></>}>
        Nexus then counts them as live on {channelWord(at.channel)}{at.market === ALL ? ', in every market' : ` ${marketName(at.market)}`}. A price change that waited for a listing to go live is sent.
      </Modal>
      <LinkPicker row={linking} onLink={(row, id) => void link(row, id)} onClose={() => setLinking(null)} />
    </GridDensityProvider>
  )
}

/** Which product is it? By SKU, name or bar code; a pasted product id works too, as in the field that stood here before. */
function LinkPicker({ row, onLink, onClose }: { row: ReconRow | null; onLink: (row: ReconRow, productId: string) => void; onClose: () => void }) {
  const search = useSkuSearch(row !== null), id = search.query.trim()
  const choices = !search.choices.length && !search.loading && looksLikeId(id) ? [{ value: id, label: `The product with the id ${id}` }] : search.choices
  return <ResourcePickerDialog open={row !== null} title={row ? `Which product is ${row.externalSku}?` : 'Which product is it?'} noun={{ one: 'product', other: 'products' }} mode="single" choices={choices} initialSelected={[]} search="remote" query={search.query} onQueryChange={search.onQuery}
    searchPlaceholder="SKU or name" loading={search.loading} error={search.error} emptyText={search.emptyText} onCancel={onClose} onDone={([productId]) => { if (row && productId) onLink(row, productId); else onClose() }} />
}
