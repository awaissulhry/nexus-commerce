'use client'

/**
 * Returns › To do: every open return of every channel that needs a person, the one that costs the most money first. The strip is the way
 * of a return; a press shows only that step. Each row has two facts (the goods, the money), the clock with what happens when it runs
 * out, and ONE button: the right one for this channel. An empty list = nothing to do.
 */
import { useCallback, useMemo, useRef, useState } from 'react'
import { AlarmClock, Plus, RotateCw, Search } from 'lucide-react'
import { STEPS, type ReturnRow, type ReturnsToDo, type StepId } from '@nexus/shared/returns'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Banner, EmptyState, useNarrow } from '@/design-system/components'
import { actionsColumn, GridCard, GridSearchSlot, GridSelectionActions, GridSheetFooter, gridSelection, NexusGrid, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { GridToolbar, LiveNote } from '@/design-system/patterns'
import { Button, FilterChip, Input, Skeleton } from '@/design-system/primitives'
import { usePageKeys } from '@/lib/page-keys'
import { AreaPage } from '../../_area/AreaShell'
import { useAnswer } from '../../../insights/_lib/useAnswer'
import { clock } from '../../../channels/_lib/words'
import { SteadyWords } from '../../../_shared/steady-words/SteadyWords'
import { ChannelMark } from '../../../messages/_parts/ChannelMark'
import { useListGrid } from '../../../orders/_lib/usePageKeys'
import { DESK, saveReturnsFile } from '../_lib/api'
import { useAddress } from '../_lib/address'
import { returnAddress } from '../_lib/returnsRoutes'
import { useSmallScreen } from '../_lib/useSmallScreen'
import { useTold } from '../_lib/useTold'
import { cash, dayIn, eur, pieceName, plural, quoted, rowHas, saysOf, sizeWords } from '../_lib/words'
import { ClockCell, DueWords, FACT_WIDTH, GoodsCell, MoneyCell, OrderCell, ProductCell, WhyCell } from '../_parts/cells'
import { RowLink } from '../_parts/RowLink'
import { useBulk } from '../_parts/useBulk'
import { useReturns } from '../_shell/ReturnsShell'
import { openReturn, usePublishReturnList, type ReturnList } from '../_window/returnDoor'
import s from '../_parts/lists.module.css'

const still = { sortable: false, suppressHeaderMenuButton: true } as const
const cell = (Cell: (p: { row: ReturnRow }) => React.ReactNode) => ({ data }: ICellRendererParams<ReturnRow>) => (data ? <Cell row={data} /> : null)
export const HINTS = [{ keyLabel: 'J K', label: 'next and previous return' }, { keyLabel: 'Enter', label: 'open the return' }, { keyLabel: 'X', label: 'tick the return' }, { keyLabel: '/', label: 'search' }]
const KEYS = ['step', 'chip', 'search'] as const
export const PART: Record<string, string> = { amazon: 'the list of Amazon', money: 'the payments', stock: 'the stock' }

export function ToDo() {
  const { authed, live, tick, refresh, has, acts, now } = useReturns()
  const narrow = useNarrow()
  const told = useTold()
  const [at, go] = useAddress(KEYS)
  const [typed, setTyped] = useState(at.search)
  const [saving, setSaving] = useState(false)
  const box = useRef<HTMLInputElement>(null)
  const step = at.step in STEPS ? at.step as StepId : null
  const query = new URLSearchParams({ ...(step ? { step } : {}), ...(at.chip ? { chip: at.chip } : {}) }).toString()
  const read = useAnswer<ReturnsToDo>(authed ? `${DESK}/to-do${query ? `?${query}` : ''}` : null, tick)
  const view = read.data
  const rows = useMemo(() => (view?.rows ?? []).filter((row) => rowHas(row, typed)), [view, typed])
  const list = useListGrid<ReturnRow>(box, useCallback((row: ReturnRow) => openReturn(row.id), []))
  usePageKeys(narrow ? null : HINTS)
  const { ticked, setTicked, clear } = list
  const name = step ? STEPS[step].name : 'To do'
  usePublishReturnList(useMemo<ReturnList | null>(() => (view ? { name, rows } : null), [view, rows, name]))

  const { press } = acts
  const small = useSmallScreen()
  const columns = useMemo<ColDef<ReturnRow>[]>(() => [
    { ...still, colId: 'item', headerName: 'Product', flex: 1, minWidth: 167, cellRenderer: cell(ProductCell) },
    { ...still, colId: 'order', headerName: 'Order and buyer', flex: 0.7, minWidth: 172, maxWidth: 200, cellRenderer: cell(OrderCell) },
    { ...still, colId: 'why', headerName: small ? 'Why' : 'What the buyer says', flex: 1.3, minWidth: 113, cellRenderer: cell(WhyCell) },
    { ...still, colId: 'goods', headerName: 'The goods', ...FACT_WIDTH.goods, cellRenderer: cell(GoodsCell) },
    { ...still, colId: 'money', headerName: 'The money', ...FACT_WIDTH.money, cellRenderer: cell(MoneyCell) },
    { ...still, colId: 'clock', headerName: 'Clock', ...FACT_WIDTH.clock, cellRenderer: cell(ClockCell) },
    actionsColumn<ReturnRow>({ primary: (row) => (row?.verb ? [{ id: 'go', label: row.verb.label, tone: 'primary' as const, disabled: () => row.verb!.held ?? null, ariaLabel: () => `${row.verb!.label}: ${row.order?.number ?? row.number}`, onClick: () => press(row) }] : []) as never }),
  ], [press, small])

  const pickStep = (id: string | null) => { clear(); go({ step: id === null || id === 'all' || id === step ? null : id, chip: null }) }
  const pickChip = (id: string) => { clear(); go({ chip: id === 'all' || id === at.chip ? null : id }) }
  const wait = !view && !read.error
  const strip = (
    <StageBar
      variant="flow" label="The way of a return" phone="scroll" current={step ?? 'all'} onSelect={pickStep} status={view ? 'ready' : wait ? 'loading' : 'failed'}
      segments={(view?.steps ?? [{ id: 'all' as const, name: 'Needs you', says: '', count: 0 }, ...(['answer', 'way', 'check', 'pay', 'look'] as const).map((id) => ({ id, name: STEPS[id].name, says: STEPS[id].says, count: 0 }))])
        .map((one) => ({ id: one.id, label: one.name, value: view ? one.count : null, sub: one.says, ...(one.id === 'look' ? { branch: true, ...(one.count > 0 ? { tone: 'bad' as const } : {}) } : {}) }))}
    />
  )
  const soon = view?.monday
  const showThem = `Show ${soon?.count === 1 ? 'it' : `the ${soon?.count}`}`
  const size = narrow ? 'md' as const : 'sm' as const
  const risk = !view ? <Skeleton height={63} radius={10} /> : (
    <div className={s.risk} data-tone={soon!.count > 0 ? 'danger' : undefined}>
      <AlarmClock size={20} aria-hidden />
      <span className={s.riskWords}>
        <b>{soon!.loseEur > 0 ? `${eur(soon!.loseEur)} can be lost` : soon!.count > 0 ? `${plural(soon!.count, 'clock')} ${soon!.count === 1 ? 'ends' : 'end'} before Monday` : 'No clock ends before Monday'}</b>
        <small>{soon!.count === 0 ? 'Nothing is lost if you wait until then' : soon!.loseEur > 0 ? `${plural(soon!.count, 'clock')} ${soon!.count === 1 ? 'ends' : 'end'} before Monday` : 'What can be lost is not known'}</small>
      </span>
      {soon!.count > 0 && <Button size={size} touch={narrow} active={at.chip === 'monday' && !step} aria-pressed={at.chip === 'monday' && !step} onClick={() => { clear(); go(at.chip === 'monday' && !step ? { chip: null } : { step: null, chip: 'monday' }) }}><SteadyWords now={at.chip === 'monday' && !step ? 'Show all' : showThem} all={['Show all', showThem]} /></Button>}
    </div>
  )
  const search = <Input ref={box} size={size} type="search" leadingIcon={<Search size={14} aria-hidden />} value={typed} onChange={(e) => { setTyped(e.target.value); go({ search: e.target.value.trim() || null }) }} placeholder={narrow ? 'Order or buyer' : 'Order, buyer or product'} aria-label="Search the open returns" />
  const chips = view && (
    <div className={s.chips} role="group" aria-label="Show less">
      {view.chips.map((chip, i) => [
        chip.kind === 'channel' && view.chips[i - 1]?.kind === 'time' && !narrow ? <span key={`${chip.id}-`} className={s.split} aria-hidden /> : null,
        <FilterChip key={chip.id} pressed={(at.chip || 'all') === chip.id} count={chip.count} onClick={() => pickChip(chip.id)}>{chip.label}</FilterChip>,
      ])}
    </div>
  )
  const chosen = useMemo(() => (view?.rows ?? []).filter((row) => ticked.includes(row.id)), [view, ticked])
  const exportTicked = async () => {
    setSaving(true)
    const file = await saveReturnsFile(`${DESK}/all/export.csv?ids=${encodeURIComponent(ticked.join())}`, 'returns.csv')
    setSaving(false)
    if (file.problem) told.fail(`The file was not made. ${file.problem}`); else told.done(`${plural(file.rows ?? ticked.length, 'return')} in the file.`)
  }
  const bulk = useBulk({ rows: chosen, narrow, clear, onExport: () => void exportTicked(), saving })

  const less = !!typed.trim() || !!at.chip
  const nextWay = view?.way
  let nothing: React.ReactNode = null
  if (!view) nothing = read.error ? <EmptyState title={read.noRight ? 'You cannot see returns' : 'The returns could not be read'} description={read.noRight ? 'Ask an owner for the right to see returns.' : read.error} action={read.noRight ? undefined : <Button variant="primary" onClick={read.again}><RotateCw size={14} aria-hidden />Try again</Button>} /> : null
  else if (rows.length === 0) nothing = less ? <EmptyState title="No return matches" description={typed.trim() ? `Nothing with “${typed.trim()}” here. All returns can have it.` : undefined} action={<Button onClick={() => { setTyped(''); go({ search: null, chip: null }) }}>Show all</Button>} />
    : <EmptyState title={step === 'way' ? 'Nothing is on the way' : step ? 'Nothing waits in this step' : 'Nothing waits for you'} description={step || !nextWay?.count ? undefined : `${plural(nextWay.count, 'return')} ${nextWay.count === 1 ? 'is' : 'are'} on the way.${nextWay.nextAt ? ` The next one comes on ${dayIn(nextWay.nextAt, now)}.` : ''}`} action={step ? <Button onClick={() => pickStep(null)}>Show all that wait</Button> : undefined} />
  const total = view?.rows.length ?? 0
  const words = !view ? 'Reading…' : rows.length !== total ? `${rows.length} of ${plural(total, 'return')}` : step === 'way' ? `${plural(total, 'return')} on the way` : `${plural(total, 'return')} ${total === 1 ? 'needs' : 'need'} you`

  return (
    <AreaPage
      title="To do"
      actions={<><Button size="sm" heldReason={has('returns.process') ? null : 'You do not have the right for this. Ask the owner.'} onClick={() => acts.make()}><Plus size={14} aria-hidden /> New return</Button><LiveNote updatedAt={read.at} live={live} pollSeconds={60} failed={!!read.error && !!view} reading={read.reading} onRefresh={refresh} /></>}
    >
      <div className={s.page} data-returns-fill="">
        <div className={s.above}>
          <div className={s.top}>{risk}{strip}</div>
          {read.error && view && <Banner tone="warning" title={`Could not refresh. Last read ${read.at ? clock(new Date(read.at)) : 'at the start'}`} action={<Button size="sm" onClick={read.again}>Try again</Button>}>{read.error}</Banner>}
          {!!view?.notRead.length && <Banner tone="warning" title="A part could not be read">{view.notRead.map((part) => PART[part] ?? part).join(', ')}. What you see is not everything.</Banner>}
          {narrow && chips}
        </div>
        {narrow ? (
          <div className={s.cards}>
            <GridCardList<ReturnRow>
              label="Returns to do" rows={view ? rows : read.error ? [] : null} rowId={(row) => row.id} hrefOf={(row) => returnAddress(row.id)} linkAs={RowLink} photo={(row) => ({ src: row.pieces[0]?.image ?? null })} state={nothing ?? undefined}
              columns={['item', 'due', 'why', 'order', 'goods', 'money', 'then', 'act'].map((colId) => ({ colId, headerName: { item: 'Product', due: 'Clock', why: 'Why', order: 'Buyer', goods: 'Goods', money: 'Money', then: 'Then', act: 'Do' }[colId], valueGetter: colId === 'item' ? (p) => cardTitle(p.data) : undefined }))}
              fields={{
                item: { role: 'title', draw: (row) => <CardTitle row={row} /> },
                due: { role: 'aside', draw: (row) => <DueWords row={row} /> },
                why: { role: 'subtitle', draw: (row) => <CardWhy row={row} /> },
                order: { role: 'field', draw: (row) => <span className={s.tags}>{row.channel !== 'UNKNOWN' && <ChannelMark channel={row.channel} market={row.market} />} {row.buyer ?? 'Not known'}</span> },
                goods: { role: 'field', draw: (row) => <span>{[row.goods.words, row.goods.sub].filter(Boolean).join(' · ')}</span> },
                money: { role: 'field', draw: (row) => <span>{row.money.words} · {row.toPay ? cash(row.toPay) : cash(row.paid)}</span> },
                then: { role: 'field', draw: (row) => <span>{row.clock ? row.clock.then.replace(/^Then /, '') : '–'}</span> },
                act: { role: 'footer', draw: (row) => <span className={s.cardBtns}>{row.verb ? <Button touch variant="primary" heldReason={row.verb.held ?? null} onClick={() => press(row)}>{row.verb.label}</Button> : <Button touch onClick={() => openReturn(row.id)}>Open</Button>}</span> },
              }}
              count={view ? <><b>{rows.length}</b> {step === 'way' ? 'on the way' : rows.length === 1 ? 'return needs you' : 'returns need you'}</> : undefined}
              meta={<LiveNote updatedAt={read.at} live={live} pollSeconds={60} failed={!!read.error} reading={read.reading} />} search={search} touch
              selection={{ selected: ticked, onChange: (ids) => setTicked([...ids]), actions: bulk }}
            />
            <div className={s.phoneAdd}><Button touch heldReason={has('returns.process') ? null : 'You do not have the right for this. Ask the owner.'} onClick={() => acts.make()}><Plus size={14} aria-hidden /> New return</Button></div>
          </div>
        ) : (
          <GridCard
            dock className={s.card}
            toolbar={ticked.length ? <GridToolbar count={`${ticked.length} ticked`}><GridSelectionActions>{bulk}<Button size="sm" variant="link" onClick={clear}>Clear</Button></GridSelectionActions></GridToolbar> : <GridToolbar right={<GridSearchSlot compact>{search}</GridSearchSlot>}>{chips}</GridToolbar>}
            footer={<GridSheetFooter count={words} hints={HINTS} />}
          >
            {nothing ? <div className={s.state}>{nothing}</div> : (
              <NexusGrid<ReturnRow> fill rows="media" rowData={view ? rows : undefined} loading={!view || read.old} getRowId={ROW_ID} columnDefs={columns} rowSelection={SELECTION} suppressCellFocus={false} {...list.on} />
            )}
          </GridCard>
        )}
      </div>
    </AreaPage>
  )
}
/** The name of a card: also the words of its link. */
export const cardTitle = (row: ReturnRow | undefined): string => (row?.pieces[0] ? [pieceName(row.pieces[0]), sizeWords(row.pieces[0])].filter(Boolean).join('\u00a0·\u00a0') : 'Not known yet')
export const CardTitle = ({ row }: { row: ReturnRow }) => <span className={s.wrap}>{cardTitle(row)}</span>
export function CardWhy({ row }: { row: ReturnRow }) {
  const { en, own } = saysOf(row)
  return <span className={s.wrap}><b>{row.reason.words}.</b> {en ?? (own ? quoted(own) : '')}</span>
}
const ROW_ID = (p: { data: ReturnRow }) => p.data.id
const SELECTION = gridSelection<ReturnRow>({ selectAll: 'currentPage' })
