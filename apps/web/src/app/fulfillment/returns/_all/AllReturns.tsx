'use client'

/**
 * Returns › All returns: the last 90 days and everything that is open, all days after one press (a search always looks at all), of
 * every channel, Amazon's own ones too (with a lock, never in our work). Views are chips with their counts; a row opens the one
 * return window, J and K walk the list. What is on the screen stands in the address, and Export writes exactly these rows.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Download, Plus, RotateCw, Search, SlidersHorizontal } from 'lucide-react'
import { canOf, gradeName, RETURN_SORTS, RETURN_VIEWS, type AllReturns as Answer, type ReturnRow, type ReturnSort, type ReturnView } from '@nexus/shared/returns'
import { Banner, EmptyState, useNarrow } from '@/design-system/components'
import { actionsColumn, GridCard, GridSearchSlot, GridSelectionActions, gridSelection, NexusGrid, numericColumn, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { FilterBar, GridToolbar, LiveNote, PREFERENCES_DEFAULTS, PreferencesModal, type FilterDimension } from '@/design-system/patterns'
import { Button, FilterChip, Input } from '@/design-system/primitives'
import { useSearchParams } from '@/lib/workspaces/navigation'
import { AreaPage } from '../../_area/AreaShell'
import { AreaGridFooter } from '../../_ui/AreaGridFooter'
import { useAnswer } from '../../../insights/_lib/useAnswer'
import { countryWords } from '../../../insights/_lib/words'
import { clock } from '../../../channels/_lib/words'
import { ChannelMark } from '../../../messages/_parts/ChannelMark'
import { useListGrid } from '../../../orders/_lib/usePageKeys'
import { useOwnViews } from '../../../orders/_lib/useOwnViews'
import { sameQuery } from '../../../orders/_lib/allQuery'
import { SaveView } from '../../../orders/_parts/SaveView'
import { DESK, saveReturnsFile } from '../_lib/api'
import { writeAddress } from '../_lib/address'
import { askOf, COLUMNS, daysWords, fileOf, filtersOn, GRADE_CHOICES, readState, RETURN_VIEW_READER, SHOWN, START, withoutFilters, writeState, type AllState, type FilterKey } from '../_lib/allQuery'
import { returnAddress } from '../_lib/returnsRoutes'
import { useTold } from '../_lib/useTold'
import { cash, eur, plural } from '../_lib/words'
import { BuyerCell, ClockCell, FACT_WIDTH, GoodsCell, MoneyCell, NumberCell, ProductCell, StepPill, WhyCell } from '../_parts/cells'
import { RowLink } from '../_parts/RowLink'
import { useBulk } from '../_parts/useBulk'
import { useReturns } from '../_shell/ReturnsShell'
import { CardTitle, cardTitle, CardWhy, HINTS } from '../_todo/ToDo'
import { openReturn, usePublishReturnList, type ReturnList } from '../_window/returnDoor'
import s from '../_parts/lists.module.css'

type Cell = ICellRendererParams<ReturnRow>
const still = { sortable: false, suppressHeaderMenuButton: true } as const
const quiet = (words: string) => <span className="nds-cell-muted">{words}</span>
/** A short button in the list: the page of the channel by its name. */
const verbLabel = (row: ReturnRow) => (row.verb!.id === 'pay_there' || row.verb!.id === 'answer_there' ? canOf(row.channel).page : row.verb!.id === 'compare' ? 'Compare' : row.verb!.label)

// On a small laptop the money would lie under the buttons of the row: there the column "Costs us" waits in Customise, until a person picks it.
const SHOWN_SMALL = SHOWN.filter((id) => id !== 'cost')
const SMALL = '(max-width: 1339px)'
const useSmallScreen = () => useSyncExternalStore((tell) => { const at = window.matchMedia(SMALL); at.addEventListener('change', tell); return () => at.removeEventListener('change', tell) }, () => window.matchMedia(SMALL).matches, () => false)

export function AllReturns() {
  const { authed, live, tick, refresh, has, now, acts } = useReturns()
  const narrow = useNarrow()
  const told = useTold()
  const params = useSearchParams()
  const at = useMemo(() => readState(params ?? new URLSearchParams()), [params])
  const here = useRef(at)
  useEffect(() => { here.current = at }, [at])
  // The address is the state; it changes without asking the server for the page again.
  const go = useCallback((change: Partial<Omit<AllState, 'filters'>> & { filters?: Partial<AllState['filters']> }) => {
    const was = here.current
    const next: AllState = { ...was, page: 1, ...change, filters: { ...was.filters, ...change.filters } }
    here.current = next
    writeAddress(writeState(next))
  }, [])

  const own = useOwnViews('/returns/views', authed, RETURN_VIEW_READER)
  const small = useSmallScreen()
  const [picked, setPicked] = useState<string[] | null>(null)
  const seesMoney = has('financials.view')
  const columnsNow = useMemo(() => (picked ?? own.columns ?? (small ? SHOWN_SMALL : SHOWN)).filter((id) => seesMoney || !COLUMNS.find((one) => one.id === id)?.money), [picked, own.columns, seesMoney, small])
  const [phoneSize, setPhoneSize] = useState(50)
  const ask = askOf(narrow ? { ...at, page: 1, pageSize: 50 } : at)
  const read = useAnswer<Answer>(authed ? `${DESK}/all?${ask}${narrow && phoneSize > 50 ? `&pageSize=${phoneSize}` : ''}` : null, tick)
  const view = read.data
  const rows = useMemo(() => view?.rows ?? [], [view])

  const [typed, setTyped] = useState(at.search)
  const box = useRef<HTMLInputElement>(null)
  useEffect(() => { setTyped(at.search) }, [at.search])
  useEffect(() => {
    if (typed.trim() === at.search) return
    const timer = window.setTimeout(() => go({ search: typed.trim() }), 250)
    return () => window.clearTimeout(timer)
  }, [typed, at.search, go])

  const list = useListGrid<ReturnRow>(box, useCallback((row: ReturnRow) => openReturn(row.id), []))
  const { ticked, setTicked, clear } = list
  useEffect(() => { clear(); setPhoneSize(50) }, [ask, clear])
  const current = own.views.find((one) => sameQuery(one.query, writeState(at))) ?? null
  const offset = (at.page - 1) * at.pageSize
  const name = current?.name ?? (at.view === 'all' ? 'All returns' : RETURN_VIEWS[at.view])
  usePublishReturnList(useMemo<ReturnList | null>(() => (view ? { name, rows: view.rows, offset: (view.page - 1) * view.pageSize, total: view.total } : null), [view, name]))

  const { press } = acts
  const nowRef = useRef(now)
  nowRef.current = now
  const defs = useMemo<ColDef<ReturnRow>[]>(() => {
    const cell = (draw: (row: ReturnRow) => React.ReactNode) => ({ data }: Cell) => (data ? <>{draw(data)}</> : null)
    const all: Record<string, ColDef<ReturnRow>> = {
      return: { ...still, colId: 'return', headerName: 'Return', width: 138, cellRenderer: cell((row) => <NumberCell row={row} now={nowRef.current} />) },
      item: { ...still, colId: 'item', headerName: 'Product', flex: 1, minWidth: 176, cellRenderer: cell((row) => <ProductCell row={row} />) },
      buyer: { ...still, colId: 'buyer', headerName: 'Buyer and order', flex: 0.5, minWidth: 136, maxWidth: 190, cellRenderer: cell((row) => <BuyerCell row={row} />) },
      why: { ...still, colId: 'why', headerName: 'Why', flex: 0.7, minWidth: 116, cellRenderer: cell((row) => <WhyCell row={row} />) },
      step: { ...still, colId: 'step', headerName: 'Step', width: 138, cellRenderer: cell((row) => <StepPill row={row} />) },
      goods: { ...still, colId: 'goods', headerName: 'The goods', ...FACT_WIDTH.goods, cellRenderer: cell((row) => <GoodsCell row={row} />) },
      money: { ...still, colId: 'money', headerName: 'The money', ...FACT_WIDTH.money, cellRenderer: cell((row) => <MoneyCell row={row} />) },
      cost: { ...still, ...numericColumn, colId: 'cost', headerName: 'Costs us', width: 88, cellRenderer: cell((row) => (row.costEur == null ? quiet(row.step === 'done' || row.step === 'pay' ? 'Not known' : 'not yet') : eur(row.costEur))) },
      grade: { ...still, colId: 'grade', headerName: 'Grade', width: 100, cellRenderer: cell((row) => gradeName(row.pieces[0]?.grade) ?? quiet('–')) },
      clock: { ...still, colId: 'clock', headerName: 'Clock', ...FACT_WIDTH.clock, cellRenderer: cell((row) => <ClockCell row={row} />) },
      paid: { ...still, ...numericColumn, colId: 'paid', headerName: 'The buyer paid', width: 118, cellRenderer: cell((row) => (row.paid ? cash(row.paid) : quiet('Not known'))) },
      back: { ...still, ...numericColumn, colId: 'back', headerName: 'Went back', width: 104, cellRenderer: cell((row) => (row.back ? cash(row.back) : quiet('–'))) },
      country: { ...still, colId: 'country', headerName: 'Country', width: 116, cellRenderer: cell((row) => (row.country ? countryWords(row.country) : quiet('Not known'))) },
      pieces: { ...still, ...numericColumn, colId: 'pieces', headerName: 'Pieces', width: 78, cellRenderer: cell((row) => row.count) },
    }
    return [
      ...columnsNow.map((id) => all[id]),
      actionsColumn<ReturnRow>({ primary: (row) => (row?.verb ? [{ id: 'go', label: verbLabel(row), disabled: () => row.verb!.held ?? null, ariaLabel: () => `${row.verb!.label}: ${row.number}`, onClick: () => press(row) }] : []) as never }),
    ]
  }, [columnsNow, press])

  // ── Filters ──
  const listOf = (key: FilterKey) => at.filters[key].split(',').filter(Boolean)
  const many = (key: FilterKey, label: string, options: Array<{ value: string; label: string }> | null): FilterDimension => ({ key, label, kind: 'multiselect', options: options ?? [], value: listOf(key), onChange: (next) => go({ filters: { [key]: next.join(',') } }), heldReason: options ? null : 'The list is read…' })
  const choices = view?.choices
  const named = (rows_: ReadonlyArray<{ id: string; name: string }> | undefined) => rows_?.map((one) => ({ value: one.id, label: one.name })) ?? null
  const dims: FilterDimension[] = [many('channel', 'Channel', named(choices?.channels)), many('country', 'Country', named(choices?.countries)), many('reason', 'Why', named(choices?.reasons)), many('grade', 'Grade', GRADE_CHOICES)]
  const more: FilterDimension[] = [{ key: 'asked', label: 'Asked', kind: 'dateRange', from: at.filters.dateFrom, to: at.filters.dateTo, onChange: (dateFrom, dateTo) => go({ filters: { dateFrom, dateTo } }) }, { key: 'ships', label: 'Who ships', kind: 'select', options: [{ value: 'US', label: 'We shipped it' }, { value: 'AMAZON', label: 'Amazon ships' }], value: at.filters.ships, placeholder: 'Any', onChange: (next) => go({ filters: { ships: next } }) }]
  const active = filtersOn(at)
  const [custom, setCustom] = useState(false)
  const [saving, setSaving] = useState(false)
  const save = async (ids: readonly string[] = []) => {
    setSaving(true)
    const file = await saveReturnsFile(`${DESK}/all/export.csv?${fileOf(at, ids)}`, 'returns.csv')
    setSaving(false)
    if (file.problem) told.fail(`The file was not made. ${file.problem}`)
    else told.done(file.cut ? 'Saved, but not all returns fit in one file. Take a filter for the rest.' : `${file.rows === null ? 'The returns are' : `${plural(file.rows, 'return')} ${file.rows === 1 ? 'is' : 'are'}`} in the file.`, undefined, file.cut ? 'warning' : 'success')
  }
  const exportHeld = !has('fulfillment.export') ? 'You do not have the right to export. Ask the owner.' : saving ? 'Making the file…' : view && view.total === 0 ? 'There is no row to export' : null
  // Cmd+K › Export returns.
  const saver = useRef({ save, exportHeld })
  saver.current = { save, exportHeld }
  useEffect(() => { const go_ = () => { if (!saver.current.exportHeld) void saver.current.save() }; window.addEventListener('nexus:returns:export', go_); return () => window.removeEventListener('nexus:returns:export', go_) }, [])
  const bulk = useBulk({ rows: rows.filter((row) => ticked.includes(row.id)), narrow, clear, onExport: () => void save(ticked), saving })

  const period = daysWords(view, at)
  const periodPress = period.press && <> · <Button size={narrow ? 'md' : 'sm'} touch={narrow} variant="link" inline={!narrow} onClick={() => go({ filters: { days: period.press!.days } })}>{period.press.label}</Button></>
  const counts = new Map(view?.views.map((one) => [one.id, one.count]))
  const chips = (
    <div className={s.views} role="group" aria-label="Views">
      {(Object.keys(RETURN_VIEWS) as ReturnView[]).map((id) => <FilterChip key={id} pressed={!current && at.view === id} count={counts.has(id) ? counts.get(id)!.toLocaleString('en-GB') : '…'} onClick={() => go({ view: id })}>{RETURN_VIEWS[id]}</FilterChip>)}
      {own.views.map((one) => <FilterChip key={one.id} pressed={current?.id === one.id} onClick={() => { const next = readState(new URLSearchParams(one.query)); if (one.columns) setPicked(one.columns); go(current?.id === one.id ? START : next) }}>{one.name}</FilterChip>)}
      {!narrow && <SaveView own={own} query={writeState(at)} columns={columnsNow} current={current} onGone={() => go(START)} held={active || at.search || at.sort !== 'newest' ? null : 'Choose a filter, a search or a sort first'} />}
      {view && !narrow && <span className={`${s.push} ${s.live}`}>{period.words} · {plural(view.pieces, 'piece')}{periodPress}</span>}
    </div>
  )
  const search = <Input ref={box} size={narrow ? 'md' : 'sm'} type="search" leadingIcon={<Search size={14} aria-hidden />} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={narrow ? 'Order or SKU' : 'Order, product, SKU, EAN'} aria-label="Search all returns" />
  const bar = (
    <FilterBar
      layout="chips" dimensions={dims} more={{ dimensions: more }} activeCount={active} onClear={active ? () => go(withoutFilters(at)) : undefined}
      sort={{ options: (Object.keys(RETURN_SORTS) as ReturnSort[]).filter((id) => seesMoney || id !== 'cost').map((id) => ({ value: id, label: RETURN_SORTS[id], short: RETURN_SORTS[id] })), value: at.sort, onChange: (next) => go({ sort: next as ReturnSort }) }}
    />
  )
  // A filter of a link that no control draws stays in sight, and one press takes it off.
  const odd = at.filters.product && <FilterChip pressed aria-label="Take the filter of one product off" onClick={() => go({ filters: { product: '' } })}>{rows[0]?.pieces[0] ? `Only ${[rows[0].pieces[0].name.split(',')[0], rows[0].pieces[0].size].filter(Boolean).join(' ')}` : 'Only one product'} ×</FilterChip>

  let nothing: React.ReactNode = null
  if (!view) nothing = read.error ? <EmptyState title={read.noRight ? 'You cannot see returns' : 'The returns could not be read'} description={read.noRight ? 'Ask an owner for the right to see returns.' : read.error} action={read.noRight ? undefined : <Button variant="primary" onClick={read.again}><RotateCw size={14} aria-hidden />Try again</Button>} /> : null
  else if (view.total === 0 && view.older > 0) nothing = <EmptyState title={`Nothing in the last ${view.days} days`} description={`${plural(view.older, 'return')} ${view.older === 1 ? 'is' : 'are'} older.`} action={<Button variant="primary" onClick={() => go({ filters: { days: 'all' } })}>Show all days</Button>} />
  else if (view.total === 0) nothing = active || at.search
    ? <EmptyState title="No return matches" description={at.search ? `No return has “${at.search}”${active ? ' with these filters' : ''}.` : 'Take a filter off.'} action={<Button onClick={() => { setTyped(''); go(withoutFilters(at)) }}>Clear</Button>} />
    : <EmptyState title={at.view === 'all' ? 'No return yet' : 'Nothing here'} description={at.view === 'all' ? 'The first return of a channel comes by itself. A buyer asked in another way? Make one by hand.' : 'No return stands in this view now.'} action={at.view === 'all' ? <Button onClick={() => acts.make()}>Make a return</Button> : <Button onClick={() => go({ view: 'all' })}>See all returns</Button>} />

  return (
    <AreaPage
      title="All returns"
      actions={<><Button size="sm" heldReason={has('returns.process') ? null : 'You do not have the right for this. Ask the owner.'} onClick={() => acts.make()}><Plus size={14} aria-hidden /> New return</Button><LiveNote updatedAt={read.at} live={live} pollSeconds={60} failed={!!read.error && !!view} reading={read.reading} onRefresh={refresh} /></>}
    >
      <div className={s.page} data-returns-fill="">
        <div className={s.above}>
          {chips}
          {read.error && view && <Banner tone="warning" title={`Could not refresh. Last read ${read.at ? clock(new Date(read.at)) : 'at the start'}`} action={<Button size="sm" onClick={read.again}>Try again</Button>}>{read.error}</Banner>}
          {odd && <div className={s.chips}>{odd}</div>}
          {narrow && bar}
        </div>
        {narrow ? (
          <div className={s.cards}>
            <GridCardList<ReturnRow>
              label="All returns" rows={view ? rows : read.error ? [] : null} rowId={(row) => row.id} hrefOf={(row) => returnAddress(row.id)} linkAs={RowLink} photo={(row) => ({ src: row.pieces[0]?.image ?? null })} state={nothing ?? undefined}
              columns={['item', 'step', 'why', 'buyer', 'goods', 'money', 'act'].map((colId) => ({ colId, headerName: { item: 'Product', step: 'Step', why: 'Why', buyer: 'Buyer', goods: 'Goods', money: 'Money', act: 'Do' }[colId], valueGetter: colId === 'item' ? (p) => cardTitle(p.data) : undefined }))}
              fields={{
                item: { role: 'title', draw: (row) => <CardTitle row={row} /> }, step: { role: 'aside', draw: (row) => <StepPill row={row} /> }, why: { role: 'subtitle', draw: (row) => <CardWhy row={row} /> },
                buyer: { role: 'field', draw: (row) => <span className={s.tags}>{row.channel !== 'UNKNOWN' && <ChannelMark channel={row.channel} market={row.market} />} {row.buyer ?? 'Not known'}</span> },
                goods: { role: 'field', draw: (row) => <span>{[row.goods.words, row.goods.sub].filter(Boolean).join(' · ')}</span> }, money: { role: 'field', draw: (row) => <span>{[row.money.words, row.money.sub].filter(Boolean).join(' · ')}</span> },
                act: { role: 'footer', draw: (row) => <span className={s.cardBtns}>{row.verb && <Button touch heldReason={row.verb.held ?? null} onClick={() => press(row)}>{verbLabel(row)}</Button>}<Button touch onClick={() => openReturn(row.id)}>Open</Button></span> },
              }}
              count={view ? <><b>{view.total.toLocaleString('en-GB')}</b> {view.total === 1 ? 'return' : 'returns'}</> : undefined} meta={<span className={s.live}>{period.words}{periodPress}</span>} search={search} touch
              selection={{ selected: ticked, onChange: (ids) => setTicked([...ids]), actions: bulk }}
              more={view && rows.length < view.total && phoneSize < 200 ? { label: 'Show 50 more', onMore: () => setPhoneSize((n) => n + 50), held: read.reading ? 'Reading…' : null } : null}
            />
          </div>
        ) : (
          <GridCard
            dock className={s.card}
            toolbar={ticked.length ? <GridToolbar count={`${ticked.length} ticked`}><GridSelectionActions>{bulk}<Button size="sm" variant="link" onClick={clear}>Clear</Button></GridSelectionActions></GridToolbar> : (
              <GridToolbar right={<><Button size="sm" onClick={() => setCustom(true)}><SlidersHorizontal size={13} aria-hidden /> Customise</Button><Button size="sm" heldReason={exportHeld} onClick={() => void save()}><Download size={13} aria-hidden /> Export{view ? ` ${view.total.toLocaleString('en-GB')}` : ''}</Button></>}>
                <GridSearchSlot compact>{search}</GridSearchSlot>{bar}
              </GridToolbar>
            )}
            footer={<AreaGridFooter offset={offset} pageSize={at.pageSize} total={view?.total ?? null} onPage={(first) => go({ page: Math.floor(first / at.pageSize) + 1 })} onPageSize={(size) => go({ pageSize: size })} hints={HINTS} />}
          >
            {nothing ? <div className={s.state}>{nothing}</div> : (
              <NexusGrid<ReturnRow> key={columnsNow.join()} fill rows="media" rowData={view ? rows : undefined} loading={!view || read.old} getRowId={ROW_ID} columnDefs={defs} rowSelection={SELECTION} suppressCellFocus={false} {...list.on} />
            )}
          </GridCard>
        )}
      </div>
      {custom && (
        <PreferencesModal
          open onClose={() => setCustom(false)} title="Customise this list" allColumns={COLUMNS.filter((one) => seesMoney || !one.money).map((one) => ({ key: one.id, label: one.label, ...(one.id === 'return' ? { alwaysShown: true } : {}) }))} defaultVisible={SHOWN}
          value={{ ...PREFERENCES_DEFAULTS, visibleColumns: columnsNow, pageSize: at.pageSize }} pageSizeChoices={[25, 50, 100, 200]} sortFieldOptions={[]} showSticky={false}
          onConfirm={(next) => { setCustom(false); setPicked(null); if (next.pageSize !== at.pageSize) go({ pageSize: next.pageSize }); void own.saveColumns(next.visibleColumns).then((wrong) => { if (wrong) told.fail(`Your columns were not kept. ${wrong}`) }) }}
        />
      )}
    </AreaPage>
  )
}
const ROW_ID = (p: { data: ReturnRow }) => p.data.id
const SELECTION = gridSelection<ReturnRow>({ selectAll: 'currentPage' })
