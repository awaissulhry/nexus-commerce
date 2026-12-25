'use client'

/**
 * Listings › Not listed yet (`?view=missing`): which whole products are not on a place, what each one sells elsewhere, what it
 * would leave there, what is missing, and the button that makes it ready. It took the place of eBay's "Gap analysis".
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useSearchParams } from 'next/navigation'
import { CircleCheck, Download, History, Search, Send, Sparkles } from 'lucide-react'
import { Banner, EmptyState, useNarrow } from '@/design-system/components'
import { GridCard, GridDensityProvider, GridSearchSlot, GridSelectionActions, GridSheetFooter, IdentityCell, NexusGrid, SelectionLabel, actionsColumn, gridSelection, type ColDef, type GridReadyEvent, type ICellRendererParams } from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { GridToolbar } from '@/design-system/patterns'
import { LiveNote } from '@/design-system/patterns/LiveNote'
import { Button, FilterChip, Input, Tooltip } from '@/design-system/primitives'
import { ProductsPublishDialog } from '@/app/products/_publication/dialog/ProductsPublishDialog'
import { useAuth } from '@/lib/auth/AuthProvider'
import { emitInvalidation, useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import Link from '@/lib/workspaces/Link'
import { useRouter } from '@/lib/workspaces/navigation'
import { usePageKeys } from '@/lib/page-keys'
import { dateWords } from '../../channels/_lib/words'
import { read, send } from '../../products/_tabs/api'
import { downloadCsv } from '../../products/_tabs/csv'
import { Jobs, type Job as JobCard } from '../../products/_tabs/Jobs'
import { CHANNEL_NAME, placeWord, plural, studio, textsFor } from '../../products/_tabs/places'
import { scopeKey, setTabCounts } from '../../products/_tabs/tabCounts'
import { ListingsTabs, TabsBand } from '../../products/_tabs/TabsBand'
import { TabsPage, WithToasts } from '../../products/_tabs/TabsPage'
import { useSay } from '../../products/_tabs/useUndoBar'
import { readinessPath, type ReadinessLock } from '../_readiness/readinessScope'
import { MakeReady } from './MakeReady'
import { ProductMarkets, startKeys } from './ProductMarkets'
import { fromTo, inJob, missThatFit, missWords, rulesOf, shown, studioAt, type GapRow, type Job, type MissingPage, type MissId } from './model'
import s from '../../products/_tabs/lists.module.css'
import l from './listings.module.css'
import { keptLong } from '@/lib/workspaces/kept'

const still = { sortable: false, suppressHeaderMenuButton: true } as const
const cell = (C: (p: { row: GapRow }) => ReactNode) => ({ data }: ICellRendererParams<GapRow>) => (data ? <C row={data} /> : null)
const rowId = ({ data }: { data: GapRow }) => data.id, SELECTION = gridSelection<GapRow>({ selectAll: 'currentPage' })
const LAST = 'nexus:not-listed-place'
const KEYS = [{ keyLabel: 'Enter', label: 'open what the cell holds' }, { keyLabel: 'Space', label: 'tick the row' }]

function Missing({ lock }: { lock: ReadinessLock | null }) {
  const narrow = useNarrow(), router = useRouter(), say = useSay(), params = useSearchParams(), { status, has } = useAuth()
  const held = status === 'loading' ? 'Checking your access…' : has('products.edit') ? null : 'You do not have the right to change products. Ask an owner.'
  const [spot, setSpot] = useState<string | null>(() => { const asked = params?.get('place')?.toUpperCase(); if (asked) return asked; const market = params?.get('marketplace')?.toUpperCase(); if (market) return `${lock?.channel ?? params?.get('channel')?.toUpperCase() ?? 'EBAY'}:${market}`; if (lock?.marketplace) return `${lock.channel}:${lock.marketplace}`; const last = keptLong.get(LAST, LAST); return !lock || last?.startsWith(`${lock.channel}:`) ? last : null })
  const [page, setPage] = useState<MissingPage | null>(null), [problem, setProblem] = useState<string | null>(null), [readAt, setReadAt] = useState<number | null>(null), [reading, setReading] = useState(false)
  const [job, setJob] = useState<Job | null>(null), [q, setQ] = useState(''), [never, setNever] = useState(false), [picked, setPicked] = useState<string[]>([])
  const [ready, setReady] = useState<GapRow | null>(null), [markets, setMarkets] = useState<string | null>(null), [publishing, setPublishing] = useState<{ ids: string[]; families: number; keys: string[] } | null>(null)
  const grid = useRef<{ deselectAll: () => void } | null>(null), run = useRef(0)
  usePageKeys(narrow ? null : KEYS)

  const load = useCallback(async (at: string | null) => {
    const mine = ++run.current
    setReading(true)
    const a = await read<MissingPage>(`/products-tabs/missing?${new URLSearchParams({ ...(at ? { place: at } : {}), ...(lock ? { channel: lock.channel } : {}) })}`)
    if (mine !== run.current) return
    setReading(false)
    if (a.data) { setPage(a.data); setProblem(null); setReadAt(Date.now()) } else setProblem(a.error)
  }, [lock])
  useEffect(() => { if (status === 'authed') void load(spot) }, [status, load, spot])
  const timer = useRef<number | null>(null), at = useRef(spot)
  at.current = spot
  const soon = useCallback(() => { timer.current ??= window.setTimeout(() => { timer.current = null; void load(at.current) }, 1_500) }, [load])
  useInvalidationChannel(['product.updated', 'product.created', 'product.deleted', 'listing.created', 'listing.updated', 'listing.deleted'], soon)
  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current) }, [])
  const chips = useMemo(() => page?.spots.filter((x) => !lock || x.channel === lock.channel) ?? [], [page, lock]), w = page?.spots.find((x) => x.key === page.spot) ?? null, name = w ? placeWord(w.channel, w.market) : '…', channel = w ? CHANNEL_NAME[w.channel] ?? w.channel : '…'
  useEffect(() => { const first = page?.spots.find((x) => x.n && (!lock?.marketplace || x.market === lock.marketplace)); if (first) setTabCounts({ missing: first.n }, scopeKey(lock)) }, [page, lock])
  const choose = (key: string) => { setSpot(key); setJob(null); setNever(false); grid.current?.deselectAll(); keptLong.set(LAST, key) }

  const all = useMemo(() => page?.rows ?? [], [page]), rows = useMemo(() => shown(all, job, q), [all, job, q]), most = Math.max(1, ...all.map((r) => r.sold))
  const money = useCallback((cents: number) => new Intl.NumberFormat('en-GB', { style: 'currency', currency: w?.currency ?? 'EUR' }).format(cents / 100), [w])
  const neverHere = useCallback(async (list: readonly GapRow[]) => {
    const productIds = list.map((r) => r.id), place = page?.spot, before = page
    if (!place) return
    setPage((p) => p && { ...p, rows: p.rows.filter((r) => !productIds.includes(r.id)), spots: p.spots.map((x) => (x.key === place ? { ...x, n: x.n - list.length } : x)) })
    grid.current?.deselectAll()
    const a = await send('/products-tabs/missing/never', { productIds, place })
    if (a.error !== null) { setPage(before); say.failed(a.error); return }
    void load(place)
    say.done(`${list.length === 1 ? list[0].name : plural(list.length, 'product')}: not on ${name}. ${list.length === 1 ? 'It is' : 'They are'} under “Not here”.`, async () => { const b = await send('/products-tabs/missing/never', { productIds, place, undo: true }); void load(place); return b.error })
  }, [page, name, load, say])
  const bringBack = async (id: string) => { const a = await send('/products-tabs/missing/never', { productIds: [id], place: page?.spot, undo: true }); if (a.error !== null) say.failed(a.error); void load(page?.spot ?? null) }
  // Shopify and Etsy ask for more for each product (a stock place, a confirmation): their publish window stands in the studio.
  const oneByOne = !!w && !['AMAZON', 'EBAY'].includes(w.channel)
  const publish = useCallback((list: readonly GapRow[]) => { const place = page?.spots.find((x) => x.key === page.spot); if (place && oneByOne) router.push(studioAt(list[0].id, place)); else if (place) setPublishing({ ids: list.flatMap((r) => r.productIds), families: list.length, keys: startKeys([{ spot: place.key, accountId: place.accountId }]) }) }, [page, oneByOne, router])
  const open = useCallback((r: GapRow, m: MissId) => { if (m === 'text' || m === 'review') router.push(textsFor([r.id], page?.spot ?? undefined)); else if (m === 'code' || m === 'ship') router.push(studio(r.id)); else if (m === 'rules' && w) router.push(rulesOf(w)); else setReady(r) }, [router, page, w])
  const chip = useCallback((row: GapRow, m: GapRow['miss'][number], touch?: boolean) => (m.id === 'stock' ? <span key={m.id} className={s.quiet} title="Buy it first: without a piece in your own house it cannot be sold there.">{m.label}</span> : m.id === 'check' ? <span key={m.id} className={s.quiet}>{m.label}</span>
    : <Button key={m.id} size={touch ? 'md' : 'xs'} touch={touch} aria-label={missWords(m, row.name)} onClick={() => open(row, m.id)}>{m.id === 'text' && <Sparkles size={12} aria-hidden />}<span className={s.cut}>{m.label}</span></Button>), [open])
  const Miss = useCallback(({ row, touch }: { row: GapRow; touch?: boolean }) => {
    if (!row.miss.length) return <span className={l.readyWord}><CircleCheck size={14} aria-hidden /> Nothing. It is ready</span>
    // What has room stands there; the names of the others stand on "+2", and it opens the window that shows them all.
    const first = touch ? row.miss : row.miss.slice(0, missThatFit(row.miss)), rest = row.miss.slice(first.length), names = rest.map((m) => m.label).join(', ')
    return <span className={touch ? s.missList : l.miss}>{first.map((m) => chip(row, m, touch))}{rest.length > 0 && <Tooltip portal label={`Also missing: ${names}`}><Button size="xs" aria-label={`${rest.length} more missing for ${row.name}: ${names}`} onClick={() => setReady(row)}>+{rest.length}</Button></Tooltip>}</span>
  }, [chip])

  const noStock = useCallback((g: GapRow) => (g.here ? null : `There is no stock in your own house.${g.amazon ? ` ${channel} cannot sell what is at Amazon.` : ''}`), [channel])
  const onReady = useCallback((e: GridReadyEvent<GapRow>) => { grid.current = e.api }, []), onSelect = useCallback((e: { api: GridReadyEvent<GapRow>['api'] }) => setPicked(e.api.getSelectedRows().map((r) => r.id)), [])
  const columns = useMemo<ColDef<GapRow>[]>(() => [
    { ...still, colId: 'item', headerName: 'Product', flex: 1.15, minWidth: 244, cellRenderer: cell(({ row }) => <IdentityCell image={row.photo} title={<span className={`${s.cut} ${s.strong}`} title={row.name}>{row.name || 'No name yet'}</span>} sub={<span className={s.line}><span className={s.cut}>{[row.colours, plural(row.sizes, 'size')].filter(Boolean).join(' · ')}</span><span className={s.mono}>{row.sku}</span></span>} />) },
    { ...still, colId: 'sold', headerName: 'Sells on your other places', flex: 1, minWidth: 196, cellRenderer: cell(({ row }) => <span className={l.sells}><span className={l.barLine}><b>{row.sold ? plural(row.sold, 'piece') : '—'}</b>{row.sold > 0 && <span className={l.track}><i style={{ inlineSize: `${Math.max(3, (row.sold / most) * 100)}%` }} /></span>}</span><small className={`${s.cut} ${s.quiet}`} title={row.soldAt ?? undefined}>{row.sold ? `30 days · ${row.soldAt}` : row.note}</small></span>) },
    { ...still, colId: 'price', headerName: 'Price there', width: 118, cellRenderer: cell(({ row }) => <IdentityCell noImage title={row.priceCents === null ? <span className={s.quiet}>Not known</span> : <b className={s.strong}>{money(row.priceCents)}</b>} sub={<span className={row.keepCents !== null && row.keepCents < 0 ? s.bad : undefined}>{page?.hidden ? 'Hidden for you' : row.keepCents === null ? 'cost not known' : `you keep ${money(row.keepCents)}`}</span>} />) },
    { ...still, colId: 'here', headerName: 'Here', width: 74, cellRenderer: cell(({ row }) => <b className={row.here ? s.strong : s.bad} title={row.amazon ? `${row.amazon} more at Amazon: they stay there` : undefined}>{row.here}</b>) },
    { ...still, colId: 'miss', headerName: 'What is missing', flex: 1.6, minWidth: 250, cellRenderer: cell(({ row }) => <Miss row={row} />) },
    { ...still, colId: 'also', headerName: 'Also not on', width: 122, hide: !page?.rows.some((r) => r.also.length), cellRenderer: cell(({ row }) => <span className={s.quiet}>{row.also.join(', ') || '—'}</span>) },
    actionsColumn<GapRow>({
      primary: (g: GapRow) => (g.miss.length ? [{ id: 'fix', label: 'Make ready', ariaLabel: () => `Make ${g.name} ready`, heldReason: noStock(g), onClick: () => setReady(g) }] : [{ id: 'pub', label: 'Publish…', ariaLabel: () => `Publish ${g.name}`, tone: 'primary' as const, onClick: () => publish([g]) }]),
      items: (g: GapRow) => [{ id: 'look', label: 'What the place asks…', onSelect: () => setReady(g) }, { id: 'all', label: 'All markets of this product', onSelect: () => setMarkets(g.id) }, { id: 'studio', label: 'Open in the studio', onSelect: () => router.push(studio(g.id)) }, { id: 'no', label: 'Never on this place', disabled: !!held, onSelect: () => void neverHere([g]) }],
      menuLabel: (g: GapRow) => `More for ${g.name}`,
    } as Parameters<typeof actionsColumn<GapRow>>[0]),
  ], [money, Miss, channel, page, w, most, noStock, publish, neverHere, router, held])

  // The cards count and publish what the search leaves on the screen, never a product that nobody sees.
  const seen = shown(all, null, q), of = (j: Job) => seen.filter((r) => inJob(r, j)), n = (list: readonly unknown[]) => (page ? list.length : null), full = of('ready'), text = of('text'), category = of('category'), more = of('more'), stock = of('stock')
  const cards: JobCard[] = [
    { id: 'ready', n: n(full), what: 'Ready', small: plural(full.reduce((k, r) => k + r.sizes, 0), 'size'), button: <><Send size={13} aria-hidden /> Publish{full.length ? ` ${full.length}` : ''}…</>, primary: true, held: oneByOne && full.length > 1 ? `${channel} is published one by one. Press Publish on a row.` : null, onDo: () => publish(full) },
    { id: 'text', n: n(text), what: 'Only the text', small: 'AI writes, you read', button: <><Sparkles size={13} aria-hidden /> Write{text.length ? ` ${text.length}` : ''}</>, onDo: () => router.push(textsFor(text.map((r) => r.id), page?.spot ?? undefined)) },
    { id: 'category', n: n(category), what: w?.channel === 'AMAZON' ? 'Only the kind' : 'Only the category', small: 'with a suggestion', button: 'Choose', onDo: () => { setJob('category'); if (category[0]) setReady(category[0]) } },
    { id: 'more', n: n(more), what: more.some((r) => r.miss.length === 1) ? 'Something else' : 'More than one', small: more.length ? fromTo(more.map((r) => r.miss.length)) : 'things missing', button: 'Show' },
    { id: 'stock', n: n(stock), what: 'No stock here', small: 'buy it first', button: 'Show' },
  ]
  const search = <Input size={narrow ? 'md' : 'sm'} touch={narrow} type="search" leadingIcon={<Search size={13} aria-hidden />} placeholder="Name or SKU" aria-label="Search what is not listed" value={q} onChange={(e) => setQ(e.target.value)} />
  const where = (
    <div className={l.where} role="group" aria-label="Where">
      {!narrow && <b>Not yet on</b>}
      {chips.map((x) => <FilterChip key={x.key} size="md" pressed={!never && page?.spot === x.key} count={x.n} onClick={() => choose(x.key)}>{placeWord(x.channel, x.market)}</FilterChip>)}
      {!!page?.never.length && <FilterChip size="md" pressed={never} count={page.never.length} onClick={() => setNever((x) => !x)}>Not here</FilterChip>}
    </div>
  )
  const ticked = all.filter((g) => picked.includes(g.id)), can = ticked.filter((g) => !g.miss.length), noText = ticked.filter((g) => g.miss.some((m) => m.id === 'text'))
  const bulk = <GridToolbar count={`${picked.length} ticked`}><GridSelectionActions>
    <Button size="sm" variant="primary" heldReason={!can.length ? 'None of the ticked products is ready.' : oneByOne && can.length > 1 ? `${channel} is published one by one. Press Publish on a row.` : null} onClick={() => publish(can)}><Send size={13} aria-hidden /> <SelectionLabel>Publish{can.length ? ` ${can.length}` : ''}…</SelectionLabel></Button>
    <Button size="sm" heldReason={noText.length ? null : 'All ticked products have their text.'} onClick={() => router.push(textsFor(noText.map((r) => r.id), page?.spot ?? undefined))}><Sparkles size={13} aria-hidden /> <SelectionLabel>Write the texts</SelectionLabel></Button>
    <Button size="sm" heldReason={held} onClick={() => void neverHere(ticked)}><SelectionLabel>Never on {name}</SelectionLabel></Button>
    <Button size="sm" variant="link" onClick={() => grid.current?.deselectAll()}>Clear</Button>
  </GridSelectionActions></GridToolbar>
  const empty = !page ? <EmptyState title={problem ? 'Nexus could not read the products' : 'Reading…'} description={problem ?? undefined} action={problem ? <Button size="sm" onClick={() => void load(spot)}>Try again</Button> : undefined} />
    : !page.spot ? <EmptyState title="No place is connected yet" description="Connect a channel in Channels first." />
      : <EmptyState title={q || job ? 'Nothing matches' : `Everything you sell is on ${name}`} action={q || job ? <Button size="sm" onClick={() => { setQ(''); setJob(null) }}>Show all</Button> : undefined} />
  const exportList = () => downloadCsv(`not-on-${name.toLowerCase().replace(/\s+/g, '-')}`, [['Product', 'SKU', 'Colours', 'Sizes', 'Pieces in 30 days', 'Sells on', `Price (${w?.currency ?? ''})`, 'Here', 'Missing'], ...rows.map((r) => [r.name, r.sku, r.colours, r.sizes, r.sold, r.soldAt ?? '', r.priceCents === null ? '' : r.priceCents / 100, r.here, r.miss.map((m) => m.label).join(', ')])])
  const band = <TabsBand title="Listings" tabs={<ListingsTabs active="missing" base={lock ? readinessPath(lock) : '/listings'} scope={lock} />} status={<LiveNote updatedAt={readAt} live failed={!!problem} reading={reading} onRefresh={() => void load(spot)} />}
    actions={<><Button asChild size="sm"><Link href="/listings/publish-status"><History size={13} aria-hidden /> Publish history</Link></Button><Button size="sm" heldReason={rows.length ? null : 'There is nothing to export.'} onClick={exportList}><Download size={13} aria-hidden /> Export</Button></>} />
  return (
    <TabsPage band={band}>
      <GridDensityProvider value="compact">
        <div className={`${s.page} ${s.docked}`}>
          <div className={s.above}>
            {problem && page && <Banner tone="warning" action={<Button size="sm" onClick={() => void load(spot)}>Try again</Button>}>Could not refresh. {problem} You see what was read before.</Banner>}
            {where}{!never && <Jobs label="The fastest jobs" jobs={cards} at={job} onAt={(id) => setJob(id as Job | null)} />}
          </div>
          {never && page ? (
            <ul className={l.never}>{page.never.map((x) => <li key={x.id}><span><b>{x.name}</b><small>{x.sku}{x.by ? ` · ${x.by} said no` : ''}, {dateWords(new Date(x.at))}</small></span><Button size={narrow ? 'md' : 'sm'} touch={narrow} heldReason={held} onClick={() => void bringBack(x.id)}>Bring it back</Button></li>)}</ul>
          ) : narrow ? (
            <div className={s.cards}>{!rows.length ? <>{search}{empty}</> : <GridCardList<GapRow>
              label={`Not on ${name} yet`} rows={rows} rowId={(r) => r.id} touch search={search} photo={(r) => ({ src: r.photo })}
              columns={['item', 'keep', 'sub', 'sold', 'miss', 'act'].map((colId) => ({ colId, headerName: { item: 'Product', keep: 'Price', sub: 'Sizes', sold: 'Sells', miss: 'Missing', act: 'Do' }[colId], valueGetter: colId === 'item' ? (p) => p.data?.name ?? '' : undefined }))}
              fields={{
                item: { role: 'title', draw: (r) => <span className={s.wrap}>{r.name || 'No name yet'}</span> }, keep: { role: 'aside', draw: (r) => <b>{r.priceCents === null ? '—' : money(r.priceCents)}</b> }, sub: { role: 'subtitle', draw: (r) => <span>{[r.colours, plural(r.sizes, 'size'), `${r.here} here`].filter(Boolean).join(' · ')}</span> },
                sold: { role: 'field', draw: (r) => <span>{r.sold ? `${r.sold} in 30 days, ${r.soldAt}` : r.note}</span> }, miss: { role: 'field', draw: (r) => <Miss row={r} touch /> },
                act: { role: 'footer', draw: (r) => <span className={s.cardBtns}><Button touch variant={r.miss.length ? 'secondary' : 'primary'} heldReason={r.miss.length ? noStock(r) : null} onClick={() => (r.miss.length ? setReady(r) : publish([r]))}>{r.miss.length ? 'Make ready' : 'Publish…'}</Button></span> },
              }}
              count={<><b>{rows.length}</b> {rows.length === 1 ? 'product is' : 'products are'} not on {name}</>}
            />}</div>
          ) : (
            <GridCard dock toolbar={picked.length ? bulk : <GridToolbar count={page ? <><b>{rows.length}</b> {rows.length === 1 ? 'product' : 'products'}, {plural(rows.reduce((k, g) => k + g.sizes, 0), 'size')} {rows.length === 1 ? 'is' : 'are'} not on {name}. What sells best elsewhere is on top</> : '…'} right={<GridSearchSlot compact>{search}</GridSearchSlot>} />}
              footer={<GridSheetFooter count={page ? `${rows.length} of ${plural(all.length, 'product')}` : '…'} hints={KEYS} />}>
              {/* The words of an empty list stand in place of the grid: the grid draws its own only once, so "Reading…" stayed there after an error. */}
              {rows.length ? <NexusGrid<GapRow> fill rows="media" rowData={rows} getRowId={rowId} columnDefs={columns} rowSelection={SELECTION} suppressCellFocus={false}
                onGridReady={onReady} onSelectionChanged={onSelect} /> : <div className={l.noRows}>{empty}</div>}
            </GridCard>
          )}
        </div>
      </GridDensityProvider>
      {ready && page?.spot && <MakeReady key={ready.id} id={ready.id} spot={page.spot} name={ready.name} held={held} onClose={() => setReady(null)} onChanged={() => { void load(page.spot); emitInvalidation({ type: 'product.updated', meta: { productIds: ready.productIds, source: 'make-ready' } }) }} onPublish={(ids, spots) => { setReady(null); if (oneByOne) publish([ready]); else setPublishing({ ids, families: 1, keys: startKeys(spots) }) }} />}
      {markets && <ProductMarkets key={markets} id={markets} ids={rows.map((r) => r.id)} from="Not listed yet" onGo={setMarkets} onClose={() => setMarkets(null)} />}
      {publishing && <ProductsPublishDialog exact forSale productIds={publishing.ids} familyCount={publishing.families} initialKeys={publishing.keys} onClose={() => { setPublishing(null); void load(page?.spot ?? null) }} />}
    </TabsPage>
  )
}
export function MissingClient({ lock }: { lock: ReadinessLock | null }) { return <WithToasts><Missing lock={lock} /></WithToasts> }
