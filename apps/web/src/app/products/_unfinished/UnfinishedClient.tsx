'use client'

/**
 * Products › Not finished (`/products?view=unfinished`): what is still missing? It took the place of the old page "Drafts".
 *
 * One row for each product, not for each size; seven facts as columns; a missing fact is a button with a small window. The cards
 * over the list are the fastest jobs. Delete goes to "Deleted" with Undo. A product that says "Draft" and is on sale says so.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, CircleCheck, ImagePlus, Plus, Printer, Search, Sparkles, Tag as TagIcon, Trash2, TriangleAlert } from 'lucide-react'
import { Banner, EmptyState, Modal, ProgressBar, useNarrow } from '@/design-system/components'
import { GridCard, GridDensityProvider, GridSearchSlot, GridSelectionActions, GridSheetFooter, IdentityCell, NexusGrid, SelectionLabel, actionsColumn, gridSelection, type ColDef, type GridReadyEvent, type ICellRendererParams } from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { GridToolbar } from '@/design-system/patterns'
import { LiveNote } from '@/design-system/patterns/LiveNote'
import { Button, FilterChip, Input, Select } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { emitInvalidation, useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import { useRouter } from '@/lib/workspaces/navigation'
import { usePageKeys } from '@/lib/page-keys'
import { whenWords } from '../../catalog/organize/_families/model'
import { NewProductDialog } from '../next/NewProductDialog'
import { WaitWindow } from '../../orders/_parts/WaitWindow'
import { copiedWords, inParts, statusUndo, type StatusChange } from '../next/quickChangeModel'
import { sendBulk } from '../next/useProductChanges'
import { read, send } from '../_tabs/api'
import { ChannelMark } from '../_tabs/ChannelMark'
import { Jobs, type Job as JobCard } from '../_tabs/Jobs'
import { placeWord, plural, studio, textsFor } from '../_tabs/places'
import { setTabCounts } from '../_tabs/tabCounts'
import { ProductsTabs, TabsBand } from '../_tabs/TabsBand'
import { TabsPage } from '../_tabs/TabsPage'
import { useSay } from '../_tabs/useUndoBar'
import { openPrintSheets } from '../_print/printSheets'
import { AskAmazon } from './AskAmazon'
import { FactButton, type SaveFact } from './FactButton'
import { FACTS, deletedWords, deletes, inChip, inJob, kindWord, onSaleAsk, shownRows, without, type Chip, type Job, type UnfinishedPage, type UnfinishedRow } from './model'
import s from '../_tabs/lists.module.css'
import u from './unfinished.module.css'

const still = { sortable: false, suppressHeaderMenuButton: true } as const
const cell = (C: (p: { row: UnfinishedRow }) => ReactNode) => ({ data }: ICellRendererParams<UnfinishedRow>) => (data ? <C row={data} /> : null)
const tone = (n: number) => (n === 100 ? 'complete' as const : n >= 50 ? 'partial' as const : 'missing' as const)
const sub = (r: UnfinishedRow) => [r.colours.length > 2 ? plural(r.colours.length, 'colour') : r.colours.join(', '), plural(r.sizes, 'size')].filter(Boolean).join(' · ')
type Undo = Record<string, unknown> | null

const rowId = ({ data }: { data: UnfinishedRow }) => data.id, SELECTION = gridSelection<UnfinishedRow>({ selectAll: 'currentPage' })
const KEYS = [{ keyLabel: 'Enter', label: 'open the missing fact' }, { keyLabel: 'Space', label: 'tick the row' }]

export function UnfinishedClient() {
  const narrow = useNarrow(), router = useRouter(), say = useSay(), { status, has } = useAuth()
  const right = (permission: string, words: string) => (status === 'loading' ? 'Checking your access…' : has(permission) ? null : `You do not have the right to ${words}. Ask an owner.`)
  const held = right('products.edit', 'change products'), priceHeld = right('products.price.edit', 'change prices'), deleteHeld = right('products.delete', 'delete products'), createHeld = right('products.create', 'make a new product')
  const [page, setPage] = useState<UnfinishedPage | null>(null), [problem, setProblem] = useState<string | null>(null), [readAt, setReadAt] = useState<number | null>(null), [reading, setReading] = useState(false)
  const [job, setJob] = useState<Job | null>(null), [chip, setChip] = useState<Chip | null>(null), [q, setQ] = useState(''), [picked, setPicked] = useState<string[]>([])
  const [making, setMaking] = useState(false), [amazon, setAmazon] = useState<UnfinishedRow | null>(null), [anyway, setAnyway] = useState<UnfinishedRow[] | null>(null), [deleting, setDeleting] = useState<UnfinishedRow[] | null>(null), [setting, setSetting] = useState<UnfinishedRow[] | null>(null)
  const grid = useRef<{ deselectAll: () => void } | null>(null), run = useRef(0), now = readAt ?? 0
  usePageKeys(narrow ? null : KEYS)

  const load = useCallback(async () => {
    const mine = ++run.current
    setReading(true)
    const a = await read<UnfinishedPage>('/products-tabs/unfinished')
    if (mine !== run.current) return
    setReading(false)
    if (a.data) { setPage(a.data); setProblem(null); setReadAt(Date.now()); setTabCounts({ unfinished: a.data.rows.length }) } else setProblem(a.error)
  }, [])
  useEffect(() => { if (status === 'authed') void load() }, [status, load])
  const timer = useRef<number | null>(null)
  useInvalidationChannel(['product.updated', 'product.created', 'product.deleted'], () => { timer.current ??= window.setTimeout(() => { timer.current = null; void load() }, 1_200) })
  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current) }, [])
  const tell = (ids: readonly string[], type: 'product.updated' | 'product.deleted' | 'product.created' = 'product.updated') => emitInvalidation({ type, meta: { productIds: [...ids], source: 'not-finished' } })

  const patch = useCallback((id: string, next: (r: UnfinishedRow) => UnfinishedRow | null) => setPage((p) => p && { ...p, rows: p.rows.flatMap((r) => { if (r.id !== id) return [r]; const n = next(r); return n ? [n] : [] }), started: p.started.flatMap((r) => { if (r.id !== id) return [r]; const n = next(r); return n ? [n] : [] }) }), [])
  const saveFact = useCallback<SaveFact>(async (row, ask) => {
    const a = await send<{ saved: number; undo: Undo }>('/products-tabs/facts', { id: row.id, ...ask })
    if (a.data === null) return { error: a.error, rows: (a.body?.rows ?? {}) as Record<string, string> }
    const typed = Object.keys(ask.codes ?? {}), all = ask.fact !== 'code' || typed.length >= row.noCode.length, undo = a.data.undo
    patch(row.id, (r) => (all ? { ...without(r, ask.fact), ...(ask.fact === 'name' ? { name: ask.value ?? '' } : {}) } : { ...r, noCode: r.noCode.filter((c) => !typed.includes(c.id)) }))
    tell(row.ids)
    say.done(`${FACTS.find((x) => x.id === ask.fact)!.label} saved for ${row.name || ask.value || row.sku}.`, undo ? async () => { const b = await send('/products-tabs/facts/undo', { undo }); void load(); return b.error } : undefined)
    return null
  }, [patch, say, load])

  const activate = useCallback(async (rows: readonly UnfinishedRow[]) => {
    const ids = rows.flatMap((r) => r.drafts)
    setPage((p) => p && { ...p, rows: p.rows.filter((r) => !rows.some((x) => x.id === r.id)) })
    try {
      const changes: StatusChange[] = []
      for (let i = 0; i < ids.length; i += 200) { const a = await sendBulk('bulk-status', { productIds: ids.slice(i, i + 200), status: 'ACTIVE', includeChildren: false }); if (a.errors?.length) throw new Error(a.errors[0].error); changes.push(...((a.changes ?? []) as StatusChange[])) }
      tell(ids)
      say.done(rows.length === 1 ? `${rows[0].name || rows[0].sku} is active.` : `${plural(rows.length, 'product')} active.`, async () => { try { for (const request of statusUndo(changes)) await sendBulk('bulk-status', request); tell(ids); return null } catch (e) { return e instanceof Error ? e.message : String(e) } finally { void load() } })
    } catch (e) { say.failed(e instanceof Error ? e.message : String(e)); void load() }
    grid.current?.deselectAll()
  }, [say, load])
  const remove = useCallback(async (rows: readonly UnfinishedRow[]) => {
    const ids = rows.flatMap(deletes), sizesOf = new Map(rows.map((r) => [r.id, r.kind === 'family' ? r.ids.length : 1])), weight = (id: string) => sizesOf.get(id) ?? 1
    setDeleting(null); setPage((p) => p && { ...p, rows: p.rows.filter((r) => !rows.some((x) => x.id === r.id)) })
    try {
      const answer = await inParts(ids, (productIds) => sendBulk('bulk-soft-delete', { productIds, includeChildren: true }), weight), failed = new Set(answer.errors?.map((e) => e.id)), gone = ids.filter((id) => !failed.has(id))
      tell(gone, 'product.deleted')
      const words = failed.size ? `${plural(rows.filter((r) => !deletes(r).some((id) => failed.has(id))).length, 'product')} in “Deleted”. The others stay: ${answer.errors![0].error}` : deletedWords(rows)
      say.done(words, async () => { try { const back = await inParts(gone, (productIds) => sendBulk('bulk-restore', { productIds, withSizes: true }), weight); tell(gone, 'product.created'); return back.refused?.length ? back.refused[0].reason : null } catch (e) { return e instanceof Error ? e.message : String(e) } finally { void load() } })
    } catch (e) { say.failed(e instanceof Error ? e.message : String(e)); void load() }
    grid.current?.deselectAll()
  }, [say, load])
  const copy = useCallback(async (row: UnfinishedRow) => {
    try {
      const a = await sendBulk('bulk-duplicate', { productIds: [row.kind === 'family' ? row.id : row.ids[0]], includeChildren: true }), copies = (a.products ?? []).map((p) => p.id)
      tell(copies, 'product.created')
      say.done(copiedWords(row.name || row.sku, a.products ?? [], a.withoutFamily ?? 0), async () => { try { await sendBulk('bulk-soft-delete', { productIds: copies, includeChildren: false }); tell(copies, 'product.deleted'); return null } catch (e) { return e instanceof Error ? e.message : String(e) } })
    } catch (e) { say.failed(e instanceof Error ? e.message : String(e)) }
  }, [say])
  const dropWizard = useCallback(async (row: UnfinishedRow) => {
    const a = await send('/listing-wizard/drafts/bulk-delete', { wizardIds: [row.wizard!.id] })
    if (a.error !== null) { say.failed(a.error); return }
    patch(row.id, (r) => ({ ...r, wizard: null })); say.done(`The listing that was started for ${row.name || row.sku} is thrown away. The product stays.`)
    void load()
  }, [say, patch, load])
  const print = useCallback((ids: readonly string[]) => openPrintSheets(ids), [])

  const all = useMemo(() => page?.rows ?? [], [page]), rows = useMemo(() => (page ? shownRows(page, { job, chip, q }) : []), [page, job, chip, q])
  const Fact = useCallback(({ row, fact, touch }: { row: UnfinishedRow; fact: (typeof FACTS)[number]['id']; touch?: boolean }) => (page ? <FactButton row={row} fact={fact} page={page} touch={touch} held={held} priceHeld={priceHeld} onSave={saveFact} onAmazon={setAmazon} /> : null), [page, held, priceHeld, saveFact])
  const Where = useCallback(({ row }: { row: UnfinishedRow }) => (row.live.length
    ? <IdentityCell noImage title={<span className={s.line} title={row.live.map((l) => placeWord(l.channel, l.market)).join(', ')}><ChannelMark channel={row.live[0].channel} market={row.live[0].market} />{row.live.length > 1 && <span className={s.quiet}>+{row.live.length - 1}</span>}</span>} sub={<span className={`${s.line} ${s.warn}`} title="The word “Draft” is only in Nexus. Buyers can buy it on the channel now."><TriangleAlert size={11} aria-hidden /> on sale already</span>} />
    : row.wizard ? <IdentityCell noImage title={<span className={s.quiet}>Not listed</span>} sub={<span>listing started, step {row.wizard.step}</span>} /> : <span className={s.quiet}>Not listed</span>), [])

  const onReady = useCallback((e: GridReadyEvent<UnfinishedRow>) => { grid.current = e.api }, []), onSelect = useCallback((e: { api: GridReadyEvent<UnfinishedRow>['api'] }) => setPicked(e.api.getSelectedRows().map((r) => r.id)), [])
  const columns = useMemo<ColDef<UnfinishedRow>[]>(() => [
    { ...still, colId: 'item', headerName: 'Product', flex: 1, minWidth: 260, cellRenderer: cell(({ row }) => <IdentityCell image={row.photo} title={<span className={`${s.cut} ${s.strong}`} title={row.name || 'No name yet'}>{row.name || <span className={s.warn}>No name yet</span>}</span>} sub={<span className={s.line}><span className={s.cut}>{sub(row)}</span><span className={s.mono}>{row.sku}</span></span>} />) },
    { ...still, colId: 'done', headerName: 'Finished', width: 128, cellRenderer: cell(({ row }) => <ProgressBar value={row.percent} tone={tone(row.percent)} showValue height={6} ariaLabel={`${row.percent} percent of ${row.sku}`} />) },
    ...FACTS.map((f): ColDef<UnfinishedRow> => ({ ...still, colId: f.id, headerName: f.label, width: f.id === 'code' ? 88 : 74, headerClass: 'ag-center-header', cellRenderer: cell(({ row }) => { const miss = row.miss.includes(f.id); return <span className={s.fact} data-miss={miss || undefined}>{miss ? <Fact row={row} fact={f.id} /> : <Check size={15} aria-label={`${f.label}: there`} />}</span> }) })),
    { ...still, colId: 'where', headerName: 'On a channel', width: 140, cellRenderer: cell(Where) },
    { ...still, colId: 'since', headerName: 'Made', width: 104, cellRenderer: cell(({ row }) => <IdentityCell noImage title={<span className={s.cut}>{whenWords(row.madeAt, now, false)}</span>} sub={<span>{row.madeByMe ? 'You' : row.madeBy ?? ''}</span>} />) },
    actionsColumn<UnfinishedRow>({
      primary: (r: UnfinishedRow) => (r.miss.length || !all.some((x) => x.id === r.id) ? [{ id: 'open', label: 'Open', ariaLabel: () => `Open ${r.sku}`, onClick: () => router.push(studio(r.id)) }] : [{ id: 'on', label: 'Make active', ariaLabel: () => `Make ${r.sku} active`, tone: 'primary' as const, heldReason: held, onClick: () => void activate([r]) }]),
      items: (r: UnfinishedRow) => { const draft = all.some((x) => x.id === r.id); return [
        { id: 'studio', label: 'Open in the studio', onSelect: () => router.push(studio(r.id)) }, { id: 'copy', label: 'Duplicate', disabled: !!held, onSelect: () => void copy(r) }, { id: 'print', label: 'Print sheet…', onSelect: () => print([r.id]) },
        ...(r.miss.includes('text') ? [{ id: 'write', label: 'Write the texts with AI', onSelect: () => router.push(textsFor([r.id])) }] : []),
        ...(draft && r.miss.length ? [{ id: 'on', label: 'Make active anyway…', disabled: !!held, onSelect: () => setAnyway([r]) }] : []),
        ...(r.wizard ? [{ id: 'wizard', label: 'Throw the started listing away', disabled: !!held, onSelect: () => void dropWizard(r) }] : []),
        ...(draft ? [{ id: 'delete', label: 'Delete', tone: 'danger' as const, disabled: !!deleteHeld, onSelect: () => (r.live.length ? setDeleting([r]) : void remove([r])) }] : []),
      ] },
      menuLabel: (r: UnfinishedRow) => `More for ${r.sku}`,
    } as Parameters<typeof actionsColumn<UnfinishedRow>>[0]),
  ], [Fact, Where, now, all, held, deleteHeld, router, activate, copy, print, dropWizard, remove])

  const of = (j: Job) => all.filter((r) => inJob(r, j)), n = (list: readonly unknown[]) => (page ? list.length : null)
  const [ready, noText, noCode, noPhoto, more] = [of('ready'), of('text'), of('code'), of('photo'), of('more')], found = noPhoto.filter((r) => r.suggest.photos?.length)
  const filter = (j: Job | null) => { setChip(null); setJob(j) }
  const cards: JobCard[] = [
    { id: 'ready', n: n(ready), what: 'Finished', small: 'all 7 facts', button: <><CircleCheck size={13} aria-hidden /> Make {ready.length || ''} active</>, primary: true, held, onDo: () => void activate(ready) },
    { id: 'text', n: n(noText), what: 'Only the text', small: 'AI writes, you read', button: <><Sparkles size={13} aria-hidden /> Write {noText.length || ''}</>, onDo: () => router.push(textsFor(noText.map((r) => r.id))) },
    { id: 'code', n: n(noCode), what: 'Only bar codes', small: `for ${plural(noCode.reduce((k, r) => k + r.noCode.length, 0), 'size')}`, button: 'Type them' },
    { id: 'photo', n: n(noPhoto), what: 'Only a photo', small: found.length ? `${found.length} ${found.length === 1 ? 'is' : 'are'} in your library` : 'none is in your library', button: <><ImagePlus size={13} aria-hidden /> Add</> },
    { id: 'more', n: n(more), what: more.some((r) => r.miss.length === 1) ? 'More to do' : 'More than one', small: more.length ? `${Math.min(...more.map((r) => r.miss.length))} to ${Math.max(...more.map((r) => r.miss.length))} facts` : 'facts', button: 'Show' },
  ]
  const search = <Input size={narrow ? 'md' : 'sm'} touch={narrow} type="search" leadingIcon={<Search size={13} aria-hidden />} placeholder="Name or SKU" aria-label="Search the products that are not finished" value={q} onChange={(e) => setQ(e.target.value)} />
  const count = (c: Chip) => all.filter((r) => inChip(r, c)).length, started = (page?.started.length ?? 0) + count('started')
  const press = (c: Chip) => { setJob(null); setChip(chip === c ? null : c) }
  const chips = (
    <div className={s.chips} role="group" aria-label="Show only what misses">
      <FilterChip pressed={!chip && !job} count={all.length} onClick={() => { setChip(null); setJob(null) }}>All</FilterChip>
      {[...FACTS].sort((a, b) => count(b.id) - count(a.id)).filter((f) => count(f.id) > 0 || chip === f.id).map((f) => <FilterChip key={f.id} pressed={chip === f.id} count={count(f.id)} onClick={() => press(f.id)}>No {f.label.toLowerCase()}</FilterChip>)}
      {(count('live') > 0 || chip === 'live') && <FilterChip pressed={chip === 'live'} count={count('live')} onClick={() => press('live')}>On sale already</FilterChip>}
      {(started > 0 || chip === 'started') && <FilterChip pressed={chip === 'started'} count={started} onClick={() => press('started')}>Listing started</FilterChip>}
    </div>
  )
  const ticked = all.filter((r) => picked.includes(r.id)), tNoText = ticked.filter((r) => r.miss.includes('text')), tFull = ticked.filter((r) => !r.miss.length), tLoose = ticked.filter((r) => r.miss.includes('brand') || r.miss.includes('type'))
  const bulk = (
    <GridToolbar count={`${picked.length} ticked`}>
      <GridSelectionActions>
        <Button size="sm" variant="primary" heldReason={tNoText.length ? null : 'All ticked products have their text.'} onClick={() => router.push(textsFor(tNoText.map((r) => r.id)))}><Sparkles size={13} aria-hidden /> <SelectionLabel>Write {tNoText.length || ''} texts</SelectionLabel></Button>
        <Button size="sm" heldReason={held ?? (tFull.length ? null : 'None of the ticked products is finished.')} onClick={() => void activate(tFull)}><CircleCheck size={13} aria-hidden /> <SelectionLabel>Make {tFull.length || ''} active</SelectionLabel></Button>
        <Button size="sm" heldReason={held ?? (tLoose.length ? null : 'All ticked products have a brand and a kind.')} onClick={() => setSetting(tLoose)}><TagIcon size={13} aria-hidden /> <SelectionLabel>Set brand or kind</SelectionLabel></Button>
        <Button size="sm" onClick={() => print(picked)}><Printer size={13} aria-hidden /> <SelectionLabel>Print sheets</SelectionLabel></Button>
        <Button size="sm" heldReason={deleteHeld} onClick={() => (ticked.some((r) => r.live.length) ? setDeleting(ticked) : void remove(ticked))}><Trash2 size={13} aria-hidden /> <SelectionLabel>Delete</SelectionLabel></Button>
        <Button size="sm" variant="link" onClick={() => grid.current?.deselectAll()}>Clear</Button>
      </GridSelectionActions>
    </GridToolbar>
  )
  const filtered = !!(q || chip || job)
  const empty = !page ? <EmptyState title={problem ? 'Nexus could not read the products' : 'Reading…'} description={problem ?? undefined} action={problem ? <Button size="sm" onClick={() => void load()}>Try again</Button> : undefined} />
    : <EmptyState title={filtered ? 'Nothing matches' : 'Every product is finished'} description={filtered ? undefined : 'A new product comes here until it has its 7 facts.'} action={filtered ? <Button size="sm" onClick={() => { setQ(''); setChip(null); setJob(null) }}>Show all</Button> : undefined} />
  const band = <TabsBand title="Products" tabs={<ProductsTabs active="unfinished" />} status={<LiveNote updatedAt={readAt} live failed={!!problem} reading={reading} onRefresh={() => void load()} />}
    actions={<><Button size="sm" heldReason={rows.length ? null : 'There is no product to print.'} onClick={() => print(rows.map((r) => r.id).slice(0, 60))}><Printer size={13} aria-hidden /> Print sheets</Button><Button size="sm" variant="primary" heldReason={createHeld} onClick={() => setMaking(true)}><Plus size={13} aria-hidden /> New product</Button></>}
    phoneActions={<Button size="sm" variant="primary" aria-label="New product" heldReason={createHeld} onClick={() => setMaking(true)}><Plus size={13} aria-hidden /> New</Button>} />
  return (
    <TabsPage band={band}>
      <GridDensityProvider value="compact">
        <div className={`${s.page} ${s.docked}`}>
          <div className={s.above}>
            {problem && page && <Banner tone="warning" action={<Button size="sm" onClick={() => void load()}>Try again</Button>}>Could not refresh. {problem} You see what was read before.</Banner>}
            <Jobs label="The fastest jobs" jobs={cards} at={job} onAt={(id) => filter(id as Job | null)} />{narrow && chips}
          </div>
          {narrow ? (
            <div className={s.cards}>{!page || !rows.length ? <>{search}{empty}</> : <GridCardList<UnfinishedRow>
              label="Products that are not finished" rows={rows} rowId={(r) => r.id} touch search={search} photo={(r) => ({ src: r.photo })}
              columns={['item', 'done', 'sub', 'miss', 'where', 'act'].map((colId) => ({ colId, headerName: { item: 'Product', done: 'Finished', sub: 'Sizes', miss: 'Missing', where: 'Channel', act: 'Do' }[colId], valueGetter: colId === 'item' ? (p) => p.data?.name ?? '' : undefined }))}
              fields={{
                item: { role: 'title', draw: (r) => <span className={s.wrap}>{r.name || 'No name yet'}</span> },
                done: { role: 'aside', draw: (r) => <b className={r.miss.length ? undefined : s.good}>{r.percent} %</b> },
                sub: { role: 'subtitle', draw: (r) => <span>{sub(r)}</span> },
                miss: { role: 'field', draw: (r) => (r.miss.length ? <span className={s.missList}>{r.miss.map((m) => <Fact key={m} touch row={r} fact={m} />)}</span> : <span className={s.good}>nothing</span>) },
                where: { role: 'field', draw: (r) => (r.live.length ? <span className={s.line}><ChannelMark channel={r.live[0].channel} market={r.live[0].market} /> on sale already</span> : <span>Not listed</span>) },
                act: { role: 'footer', draw: (r) => <span className={s.cardBtns}>{r.miss.length || !all.includes(r) ? <Button touch onClick={() => router.push(studio(r.id))}>Open</Button> : <Button touch variant="primary" heldReason={held} onClick={() => void activate([r])}>Make active</Button>}</span> },
              }}
              count={<><b>{rows.length}</b> not finished</>}
            />}</div>
          ) : (
            <GridCard dock toolbar={picked.length ? bulk : <GridToolbar right={<GridSearchSlot compact>{search}</GridSearchSlot>}>{chips}</GridToolbar>}
              footer={<GridSheetFooter count={!page ? '…' : rows.length === all.length && !filtered ? `${plural(all.length, 'product')} not finished · ${plural(all.reduce((k, r) => k + r.sizes, 0), 'size')}` : `${rows.length} of ${plural(all.length, 'product')}`} hints={KEYS} />}>
              <NexusGrid<UnfinishedRow> fill rows="media" rowData={rows} getRowId={rowId} columnDefs={columns} rowSelection={SELECTION} suppressCellFocus={false} noRowsOverlayComponent={() => empty}
                onGridReady={onReady} onSelectionChanged={onSelect} />
            </GridCard>
          )}
        </div>
      </GridDensityProvider>
      <NewProductDialog open={making} onClose={() => setMaking(false)} />
      {amazon && <AskAmazon row={amazon} held={held} onClose={() => setAmazon(null)} />}
      {anyway && <MakeAnyway rows={anyway} onClose={() => setAnyway(null)} onYes={() => { const list = anyway; setAnyway(null); void activate(list) }} />}
      {setting && page && <SetBrandKind rows={setting} page={page} onClose={() => setSetting(null)} onSave={async (ask) => { for (const r of setting) if (r.miss.includes(ask.fact)) { const no = await saveFact(r, ask); if (no) return no.error } return null }} />}
      {deleting?.length === 1 && <DeleteOnSale r={deleting[0]} onClose={() => setDeleting(null)} onYes={() => void remove(deleting)} />}
      {deleting && deleting.length > 1 && (() => { const { lines, rest, note } = onSaleAsk(deleting); return (
        <WaitWindow title={`Delete ${deleting.length} products?`} note={note} lines={lines} yes={rest.length ? (lines.length === 1 ? 'Take it along' : 'Take them along') : 'Delete in Nexus'} no="No, keep them" onYes={() => void remove(deleting)} onLeave={rest.length ? () => void remove(rest) : null} onClose={() => setDeleting(null)} />
      ) })()}
    </TabsPage>
  )
}

function MakeAnyway({ rows, onClose, onYes }: { rows: readonly UnfinishedRow[]; onClose: () => void; onYes: () => void }) {
  const narrow = useNarrow(), [r] = rows
  return (
    <Modal open onClose={onClose} size="sm" sheet={narrow} title={`Make ${r.name || r.sku} active?`} footer={<><span className="grow" /><Button touch={narrow} onClick={onClose}>No, go back</Button><Button touch={narrow} variant="primary" onClick={onYes}>Make it active</Button></>}>
      <p>{r.miss.length === 1 ? 'One fact is' : `${r.miss.length} facts are`} missing: {r.miss.map((m) => FACTS.find((f) => f.id === m)!.label.toLowerCase()).join(', ')}. The status is only in Nexus: nothing goes to a channel. The product leaves this list.</p>
    </Modal>
  )
}
function DeleteOnSale({ r, onClose, onYes }: { r: UnfinishedRow; onClose: () => void; onYes: () => void }) {
  const narrow = useNarrow()
  return (
    <Modal open onClose={onClose} size="sm" sheet={narrow} title={`Delete ${r.name || r.sku}?`} footer={<><span className="grow" /><Button touch={narrow} onClick={onClose}>No, keep it</Button><Button touch={narrow} variant="danger" onClick={onYes}>Delete in Nexus</Button></>}>
      <p>{r.name || r.sku} is on sale on {r.live.map((l) => placeWord(l.channel, l.market)).join(', ')}. Deleting changes only Nexus: buyers can still buy it there. End the listing first if you do not want that.</p>
    </Modal>
  )
}
function SetBrandKind({ rows, page, onClose, onSave }: { rows: readonly UnfinishedRow[]; page: UnfinishedPage; onClose: () => void; onSave: (ask: { fact: 'brand' | 'type'; value: string }) => Promise<string | null> }) {
  const narrow = useNarrow(), [brand, setBrand] = useState(''), [kind, setKind] = useState(''), [busy, setBusy] = useState(false), [wrong, setWrong] = useState<string | null>(null)
  // The box starts empty: a person who came for the kind alone wrote the brand of the shop on every product too. That brand stands first.
  const usual = page.brand?.name, brands = usual ? [usual, ...page.brands.filter((b) => b !== usual)] : page.brands
  const noBrand = rows.filter((r) => r.miss.includes('brand')).length, noKind = rows.filter((r) => r.miss.includes('type')).length
  const save = async () => { setBusy(true); const no = (brand && noBrand ? await onSave({ fact: 'brand', value: brand }) : null) ?? (kind && noKind ? await onSave({ fact: 'type', value: kind }) : null); setBusy(false); if (no) setWrong(no); else onClose() }
  return (
    <Modal open onClose={onClose} size="sm" sheet={narrow} title="Set brand or kind" subtitle="Only where nothing stands yet. Each product has its Undo." footer={<><span className="grow" /><Button touch={narrow} onClick={onClose}>Close</Button><Button touch={narrow} variant="primary" heldReason={busy ? 'Saving…' : (brand && noBrand) || (kind && noKind) ? null : 'Choose a brand or a kind first.'} onClick={() => void save()}>Save</Button></>}>
      <div className={u.form}>
        {noBrand > 0 && <label className={u.form}><b>Brand for {plural(noBrand, 'product')}</b><Select touch={narrow} value={brand} onChange={(e) => setBrand(e.target.value)}><option value="">Leave it empty</option>{brands.map((b) => <option key={b}>{b}</option>)}</Select></label>}
        {noKind > 0 && <label className={u.form}><b>Kind for {plural(noKind, 'product')}</b><Select touch={narrow} value={kind} onChange={(e) => setKind(e.target.value)}><option value="">Leave it empty</option>{page.types.map((t) => <option key={t} value={t}>{kindWord(t)}</option>)}</Select></label>}
        {wrong && <p className={u.wrong} role="alert">{wrong}</p>}
      </div>
    </Modal>
  )
}
