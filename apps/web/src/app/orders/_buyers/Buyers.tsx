'use client'

/**
 * Orders › Buyers: who bought, over all channels, and the jobs that wait: a buyer to decide, a company without tax data. One buyer
 * opens as a window with everything on one page. Amazon hides its buyers: they are counted, never listed.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Download, Lock, Merge, RotateCw, Search, ShieldCheck, SlidersHorizontal, Tag as TagIcon } from 'lucide-react'
import { BUYER_SORT_LABELS, BUYER_SORTS, BUYER_VIEW_LABELS, BUYER_VIEWS, RETURNS_A_LOT, type BuyerRow, type BuyerSort, type BuyersView } from '@nexus/shared/buyers'
import { Banner, EmptyState, Modal, useNarrow } from '@/design-system/components'
import { actionsColumn, GridCard, GridSearchSlot, GridSelectionActions, gridSelection, IdentityCell, NexusGrid, numericColumn, SelectionLabel, type ColDef, type ICellRendererParams, type RowVerb } from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { FilterBar, GridToolbar, LiveNote, PREFERENCES_DEFAULTS, PreferencesModal, type FilterDimension } from '@/design-system/patterns'
import { Button, FilterChip, Input, Pill } from '@/design-system/primitives'
import { useSearchParams } from '@/lib/workspaces/navigation'
import { AreaPage } from '../../fulfillment/_area/AreaShell'
import { AreaGridFooter } from '../../fulfillment/_ui/AreaGridFooter'
import { useAnswer } from '../../insights/_lib/useAnswer'
import { clockWords, countryWords, euros } from '../../insights/_lib/words'
import { useNow } from '../../messages/_lib/useNow'
import { ChannelMark } from '../../messages/_parts/ChannelMark'
import type { OrderChoices } from '@nexus/shared/orders'
import { sameQuery } from '../_lib/allQuery'
import { BUYER_COLUMNS, BUYER_KEY, BUYER_VIEW_READER, BUYERS_SHOWN, BUYERS_START, buyersOn, readBuyers, writeBuyers, type BuyersState } from '../_lib/buyersQuery'
import { saveOrdersFile } from '../_lib/file'
import { useListGrid } from '../_lib/usePageKeys'
import { useOwnViews } from '../_lib/useOwnViews'
import { boughtWords, plural } from '../_lib/words'
import { TagsCell } from '../_parts/cells'
import { useWide } from '../_parts/useWide'
import { buyerAddress, RowLink } from '../_parts/RowLink'
import { SaveView } from '../_parts/SaveView'
import { useTold } from '../_parts/useTold'
import { useOrders } from '../_shell/OrdersShell'
import * as act from '../_window/acts'
import { openOrder } from '../_window/orderDoor'
import { Foot } from '../_window/Foot'
import { TagWindow } from '../_window/TagWindow'
import { changedOrder } from '../_window/useOrder'
import s from '../_parts/lists.module.css'
import { BuyerWindow } from './BuyerWindow'
import { closeBuyer, forgetBuyerSteps, openBuyer } from './buyerDoor'
import b from './buyers.module.css'
import { sinceWords, stateOf } from './words'

type Cell = ICellRendererParams<BuyerRow>
const still = { sortable: false, suppressHeaderMenuButton: true } as const
const HINTS = [{ keyLabel: 'J K', label: 'next and previous buyer' }, { keyLabel: 'Enter', label: 'open the buyer' }, { keyLabel: 'X', label: 'tick the buyer' }, { keyLabel: '/', label: 'search' }]
const SHORT_SORT: Record<BuyerSort, string> = { work: 'Needs you first', last: 'Last order', orders: 'Orders', spent: 'Bought for', name: 'Name' }
const SORT_WORDS: Record<BuyerSort, string> = { ...BUYER_SORT_LABELS, work: 'Needs you first, then the newest order' }
const NO_RIGHT = 'You do not have the right to change buyers. Ask the owner.'
const muted = (words: string) => <span className="nds-cell-muted">{words}</span>
const nameOf = (row: Pick<BuyerRow, 'name' | 'email'>) => row.name ?? row.email

/** Where they buy: two channels by name, the others as a number that tells them. */
const Marks = ({ row }: { row: BuyerRow }) => <>{row.channels.slice(0, 2).map((one) => <ChannelMark key={one.id} channel={one.id} market={one.id === row.newest?.channel ? row.market : null} />)}{row.channels.length > 2 && <b title={row.channels.slice(2).map((one) => one.label).join(', ')}>+{row.channels.length - 2}</b>}</>
const Name = ({ row, now }: { row: BuyerRow; now: Date }) => <IdentityCell noImage title={<b className={b.cut} title={nameOf(row)}>{nameOf(row)}</b>} sub={<span className={b.line}><Marks row={row} /><span className={b.keep}>{sinceWords(row, now)}</span>{row.joined > 0 && <span className={b.cut} title={`${row.joined + 1} buyers joined into one`}>· {row.joined + 1} joined</span>}</span>} />
/** From here on every column has its own room; below, each gives a little, so that "State" and the button never hide each other. */
const WIDE = 1350
const From = ({ row }: { row: BuyerRow }) => <IdentityCell noImage title={row.city ?? muted('Not known')} sub={row.country ? countryWords(row.country) : undefined} />
const Back = ({ row }: { row: BuyerRow }) => (row.returns ? <span className={row.returns >= RETURNS_A_LOT ? b.many : undefined}>{row.returns} of {row.sentBackOf}</span> : muted('0'))
const Spent = ({ row }: { row: BuyerRow }) => (row.spentCents === undefined ? <span className="nds-cell-muted" title="Ask an owner for the right to see money">Hidden for you</span> : <>{euros(row.spentCents)}</>)
function State({ row }: { row: BuyerRow }) {
  const state = stateOf(row)
  if (!state) return muted('OK')
  const pill = <Pill tone={state.tone} dot size="sm">{state.words}</Pill>
  return state.why ? <IdentityCell noImage title={pill} sub={<span className={b.cut} title={state.why}>{state.why}</span>} /> : pill
}

export function Buyers() {
  const { authed, live, tick, refresh, has } = useOrders()
  const narrow = useNarrow()
  const now = useNow(60_000)
  const told = useTold()
  const params = useSearchParams()
  const at = useMemo(() => readBuyers(params ?? new URLSearchParams()), [params])
  const here = useRef(at)
  useEffect(() => { here.current = at }, [at])
  const go = useCallback((change: Partial<BuyersState>) => {
    const next: BuyersState = { ...here.current, page: 1, ...change }
    here.current = next
    const url = new URL(window.location.href)
    const query = new URLSearchParams(writeBuyers(next))
    for (const key of ['order', 'section', 'parcel', BUYER_KEY]) { const value = url.searchParams.get(key); if (value) query.set(key, value) }
    const words = query.toString()
    window.history.replaceState(null, '', `${url.pathname}${words ? `?${words}` : ''}`)
  }, [])

  const own = useOwnViews('/buyers/views', authed, BUYER_VIEW_READER)
  const [picked, setPicked] = useState<string[] | null>(null)
  const columnsNow = useMemo(() => picked ?? own.columns ?? BUYERS_SHOWN, [picked, own.columns])
  const [phoneSize, setPhoneSize] = useState(50)
  const ask = new URLSearchParams({ ...writeBuyers(narrow ? { ...at, page: 1, pageSize: 50 } : at), ...(narrow && phoneSize > 50 ? { pageSize: String(phoneSize) } : {}) }).toString()
  const read = useAnswer<BuyersView>(authed ? `/buyers${ask ? `?${ask}` : ''}` : null, tick)
  const choices = useAnswer<OrderChoices>(authed ? '/orders/all/choices' : null, 0)
  const view = read.data
  const rows = useMemo(() => view?.rows ?? [], [view])

  const [typed, setTyped] = useState(at.search)
  const box = useRef<HTMLInputElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const wide = useWide(sheet, WIDE)
  useEffect(() => { setTyped(at.search) }, [at.search])
  useEffect(() => {
    if (typed.trim() === at.search) return
    const timer = window.setTimeout(() => go({ search: typed.trim() }), 250)
    return () => window.clearTimeout(timer)
  }, [typed, at.search, go])

  const list = useListGrid<BuyerRow>(box, useCallback((row: BuyerRow) => openBuyer(row.id), []))
  const { ticked, setTicked, clear } = list
  useEffect(() => { clear() }, [ask, clear])

  // ── The one window ──
  const buyerId = params?.get(BUYER_KEY) ?? null
  const [wantsTax, setWantsTax] = useState(false)
  useEffect(() => { if (!buyerId) { forgetBuyerSteps(); setWantsTax(false) } }, [buyerId])
  const open = useCallback((row: BuyerRow, tax = false) => { setWantsTax(tax); openBuyer(row.id) }, [])
  const press = useCallback((row: BuyerRow) => {
    if (row.verb.id === 'write' && row.newest) openOrder(row.newest.id, 'messages', { write: true })
    else open(row, row.verb.id === 'tax')
  }, [open])

  const nowRef = useRef(now)
  nowRef.current = now
  const defs = useMemo<ColDef<BuyerRow>[]>(() => {
    const cell = (draw: (row: BuyerRow) => React.ReactNode) => ({ data }: Cell) => (data ? <>{draw(data)}</> : null)
    const all: Record<string, ColDef<BuyerRow>> = {
      name: { ...still, colId: 'name', headerName: 'Buyer', flex: 1.3, minWidth: 206, cellRenderer: cell((row) => <Name row={row} now={nowRef.current} />) },
      from: { ...still, colId: 'from', headerName: 'From', flex: 0.7, minWidth: wide ? 110 : 96, cellRenderer: cell((row) => <From row={row} />) },
      orders: { ...still, ...numericColumn, colId: 'orders', headerName: 'Orders', headerTooltip: 'Without cancelled and paid-back orders', width: 74, cellRenderer: cell((row) => row.orders) },
      spent: { ...still, ...numericColumn, colId: 'spent', headerName: 'Bought for', width: wide ? 118 : 104, cellRenderer: cell((row) => <Spent row={row} />) },
      returns: { ...still, ...numericColumn, colId: 'returns', headerName: 'Sent back', width: 94, cellRenderer: cell((row) => <Back row={row} />) },
      last: { ...still, colId: 'last', headerName: 'Last order', width: wide ? 116 : 100, cellRenderer: cell((row) => (row.lastOrderAt ? boughtWords(row.lastOrderAt, nowRef.current) : muted('Not known'))) },
      sizes: { ...still, colId: 'sizes', headerName: 'Usual size', flex: 1, minWidth: wide ? 140 : 104, cellRenderer: cell((row) => (row.sizes ? <span className={b.cut} title={row.sizes}>{row.sizes}</span> : muted('Not known'))) },
      tags: { ...still, colId: 'tags', headerName: 'Tags', ...(wide ? { flex: 0.6, minWidth: 122 } : { width: 92 }), cellRenderer: cell((row) => <TagsCell tags={[...(row.company ? ['Company'] : []), ...row.tags].map((name) => ({ id: name, name, colour: null }))} />) },
      state: { ...still, colId: 'state', headerName: 'State', flex: 1.4, minWidth: wide ? 204 : 178, cellRenderer: cell((row) => <State row={row} />) },
      first: { ...still, colId: 'first', headerName: 'First order', width: 116, cellRenderer: cell((row) => (row.firstOrderAt ? boughtWords(row.firstOrderAt, nowRef.current) : muted('Not known'))) },
      email: { ...still, colId: 'email', headerName: 'E-mail', width: 210, cellRenderer: cell((row) => <span className={b.cut} title={row.email}>{row.email}</span>) },
    }
    return [
      ...columnsNow.map((id) => all[id]),
      actionsColumn<BuyerRow>({ primary: (row) => (row ? [{ id: row.verb.id, label: row.verb.label, tone: row.verb.id === 'write' ? undefined : 'primary', ariaLabel: () => `${row.verb.label}: ${nameOf(row)}`, disabled: () => (row.verb.id === 'write' && !row.newest ? 'This buyer has no order to write about' : null), onClick: () => press(row) } satisfies RowVerb<BuyerRow>] : []) }),
    ]
  }, [columnsNow, wide, press])

  // ── Filters and what the ticked ones can do ──
  const many = (key: 'channel' | 'country', label: string, options: Array<{ id: string; label: string }> | undefined): FilterDimension => ({ key, label, kind: 'multiselect', options: (options ?? []).map((one) => ({ value: one.id, label: one.label })), value: at[key].split(',').filter(Boolean), onChange: (next) => go({ [key]: next.join(',') }), heldReason: options ? null : 'The list is read…' })
  const dims = [many('channel', 'Channel', choices.data?.channels.filter((one) => one.id !== 'AMAZON')), many('country', 'Country', choices.data?.countries.map((one) => ({ id: one.id, label: countryWords(one.id) })))]
  const active = buyersOn(at)
  const [custom, setCustom] = useState(false)
  const [saving, setSaving] = useState(false)
  const [asked, setAsked] = useState<'tag' | 'join' | null>(null)
  const [busy, setBusy] = useState(false)
  /** What stopped a question: it stands in its foot until the next press. */
  const [stopped, setStopped] = useState<string | null>(null)
  const question = (what: 'tag' | 'join' | null) => { setStopped(null); setAsked(what) }
  const chosen = rows.filter((row) => ticked.includes(row.id))
  const held = !has('customers.edit') ? NO_RIGHT : busy ? 'One moment…' : null
  const knownTags = useMemo(() => [...new Set(rows.flatMap((row) => row.tags))].sort(), [rows])
  const save = async (ids: readonly string[] = []) => {
    setSaving(true)
    const { page: _page, pageSize: _size, ...words } = writeBuyers(at)
    const file = await saveOrdersFile(`/buyers/export.csv?${new URLSearchParams({ ...words, ...(ids.length ? { ids: ids.join(',') } : {}) })}`, 'buyers.csv')
    setSaving(false)
    if (file.problem) told.fail(`The file was not made. ${file.problem}`); else told.done(`${plural(ids.length || view?.total || 0, 'buyer')} in the file.`)
  }
  const forAll = async (work: (row: BuyerRow) => Promise<string | null>, words: string, undo?: (row: BuyerRow) => Promise<string | null>) => {
    setBusy(true); setStopped(null)
    const list = chosen
    const wrong: string[] = []
    for (const row of list) { const problem = await work(row); if (problem) wrong.push(problem) }
    setBusy(false)
    // Nothing changed at all: the window stays with what was typed, and the buyers stay ticked.
    if (asked && list.length && wrong.length === list.length) { setStopped([...new Set(wrong)].slice(0, 2).join(' ')); changedOrder(null); return }
    setAsked(null)
    if (wrong.length < list.length) { clear(); told.done(`${plural(list.length - wrong.length, 'buyer')}: ${words}`, undo && (async () => { for (const row of list) { const problem = await undo(row); if (problem) return problem } return null })) }
    if (wrong.length) told.fail(`${plural(wrong.length, 'buyer')} not: ${[...new Set(wrong)].slice(0, 2).join(' ')}`)
    changedOrder(null)
  }
  const before = (row: BuyerRow) => act.decide(row.id, row.decision?.id === 'OLD_MARK' ? null : row.decision?.id ?? null)
  const bulk = (
    <>
      <Button size={narrow ? 'md' : 'sm'} touch={narrow} variant="primary" heldReason={held} onClick={() => question('tag')}><TagIcon size={13} aria-hidden /> <SelectionLabel>Tag</SelectionLabel></Button>
      <Button size={narrow ? 'md' : 'sm'} touch={narrow} heldReason={held} onClick={() => void forAll((row) => act.decide(row.id, 'SAFE'), 'safe.', before)}><ShieldCheck size={13} aria-hidden /> <SelectionLabel>Mark safe</SelectionLabel></Button>
      <Button size={narrow ? 'md' : 'sm'} touch={narrow} heldReason={held ?? (ticked.length === 2 ? null : 'Tick exactly 2 buyers: they become one')} onClick={() => question('join')}><Merge size={13} aria-hidden /> <SelectionLabel>Join two into one</SelectionLabel></Button>
      <Button size={narrow ? 'md' : 'sm'} touch={narrow} heldReason={saving ? 'Making the file…' : null} onClick={() => void save(ticked)}><Download size={13} aria-hidden /> <SelectionLabel>Export</SelectionLabel></Button>
    </>
  )
  /** The one with more orders stays the name; the other stands under it. */
  const [into, other] = [...chosen].sort((x, y) => y.orders - x.orders)
  const join = async () => {
    if (!into || !other) return
    setBusy(true); setStopped(null)
    const wrong = await act.joinBuyers(into.id, other.id)
    setBusy(false)
    if (wrong) { setStopped(wrong); return }
    setAsked(null)
    clear()
    told.done(`${nameOf(into)} and ${nameOf(other)} are one buyer now.`, () => act.takeApart(other.id))
    changedOrder(null)
  }

  const current = own.views.find((one) => sameQuery(one.query, writeBuyers(at))) ?? null
  const counts = new Map(view?.views.map((one) => [one.id, one.count]))
  const amazon = view && view.onAmazon > 0 ? <span className={s.live}><Lock size={13} aria-hidden />{view.onAmazon.toLocaleString('en-GB')} more {view.onAmazon === 1 ? 'buyer is' : 'buyers are'} on Amazon. Amazon hides who they are.</span> : null
  const chips = (
    <div className={s.views} role="group" aria-label="Views">
      {BUYER_VIEWS.map((id) => <FilterChip key={id} pressed={!current && at.view === id} count={counts.has(id) ? counts.get(id)!.toLocaleString('en-GB') : '…'} onClick={() => go({ view: id })}>{BUYER_VIEW_LABELS[id]}</FilterChip>)}
      {own.views.map((one) => <FilterChip key={one.id} pressed={current?.id === one.id} onClick={() => { if (one.columns) setPicked(one.columns); go(current?.id === one.id ? BUYERS_START : readBuyers(new URLSearchParams(one.query))) }}>{one.name}</FilterChip>)}
      {!narrow && (current || active || at.search) ? <SaveView own={own} query={writeBuyers(at)} columns={columnsNow} current={current} onGone={() => go(BUYERS_START)} held={null} /> : null}
      {!narrow && amazon && <span className={s.push}>{amazon}</span>}
    </div>
  )
  const search = <Input ref={box} size={narrow ? 'md' : 'sm'} type="search" leadingIcon={<Search size={14} aria-hidden />} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={narrow ? 'Name or order' : 'Name, e-mail or order'} aria-label="Search buyers" />
  const bar = <FilterBar layout="chips" dimensions={dims} sort={{ options: BUYER_SORTS.map((id) => ({ value: id, label: SORT_WORDS[id], short: SHORT_SORT[id] })), value: at.sort, onChange: (next) => go({ sort: next as BuyerSort }) }} activeCount={active} onClear={active ? () => go({ channel: '', country: '', tags: '' }) : undefined} />

  let nothing: React.ReactNode = null
  if (!view) nothing = read.error ? <EmptyState title={read.noRight ? 'You cannot see buyers' : 'The buyers could not be read'} description={read.noRight ? 'Ask an owner for the right to see buyers.' : read.error} action={read.noRight ? undefined : <Button variant="primary" onClick={read.again}><RotateCw size={14} aria-hidden />Try again</Button>} /> : null
  else if (view.total === 0) nothing = active || at.search
    ? <EmptyState title="No buyer matches" description={at.search ? `No buyer has “${at.search}”.` : 'Take a filter off.'} action={<Button onClick={() => { setTyped(''); go({ search: '', channel: '', country: '', tags: '' }) }}>Clear</Button>} />
    : <EmptyState title={at.view === 'check' ? 'No buyer waits for a decision' : at.view === 'tax' ? 'No tax data is missing' : at.view === 'blocked' ? 'Nobody is blocked' : at.view === 'all' ? 'No buyer yet' : 'Nobody here'} description={at.view === 'all' ? 'They come with the first order outside Amazon.' : 'Nobody stands in this view now.'} action={at.view === 'all' ? undefined : <Button onClick={() => go({ view: 'all' })}>See all buyers</Button>} />

  return (
    <AreaPage title="Buyers" actions={<LiveNote updatedAt={read.at} live={live} pollSeconds={60} failed={!!read.error && !!view} reading={read.reading} onRefresh={refresh} />}>
      <div ref={sheet} className={s.page} data-orders-fill="">
        <div className={s.above}>
          {chips}
          {read.error && view && <Banner tone="warning" title={`Not read since ${read.at ? clockWords(read.at) : 'the start'}`} action={<Button size="sm" onClick={read.again}>Read again</Button>}>{read.error}</Banner>}
          {narrow && bar}
        </div>
        {narrow ? (
          <div className={s.cards}>
            <GridCardList<BuyerRow>
              label="Buyers" rows={view ? rows : read.error ? [] : null} rowId={(row) => row.id} hrefOf={(row) => buyerAddress(row.id)} linkAs={RowLink} state={nothing ?? undefined}
              columns={['name', 'state', 'from', 'orders', 'last', 'act'].map((colId) => ({ colId, headerName: { name: 'Buyer', state: 'State', from: 'From', orders: 'Orders', last: 'Last order', act: 'Action' }[colId], valueGetter: colId === 'name' ? (p) => (p.data ? nameOf(p.data) : '') : undefined }))}
              fields={{
                name: { role: 'title', draw: (row) => nameOf(row) },
                state: { role: 'aside', draw: (row) => { const state = stateOf(row); return state ? <Pill size="sm" dot tone={state.tone}>{state.words}</Pill> : muted('OK') } },
                from: { role: 'subtitle', draw: (row) => <span className={s.tags}>{row.channels.slice(0, 2).map((one) => <ChannelMark key={one.id} channel={one.id} market={one.id === row.newest?.channel ? row.market : null} />)} {[row.city ?? 'City not known', row.country && countryWords(row.country)].filter(Boolean).join(', ')}</span> },
                orders: { role: 'field', draw: (row) => <span>{row.orders} · <Spent row={row} /> · {row.returns} sent back</span> },
                last: { role: 'field', draw: (row) => <span>{row.lastOrderAt ? boughtWords(row.lastOrderAt, now) : 'Not known'}</span> },
                act: { role: 'footer', draw: (row) => <span className={s.cardBtns}><Button touch variant={row.verb.id === 'write' ? 'secondary' : 'primary'} heldReason={row.verb.id === 'write' && !row.newest ? 'No order to write about' : null} onClick={() => press(row)}>{row.verb.label}</Button><Button touch onClick={() => open(row)}>Open</Button></span> },
              }}
              beforeHeader={amazon ?? undefined} count={view ? <><b>{view.total.toLocaleString('en-GB')}</b> buyers</> : undefined} search={search} touch
              selection={{ selected: ticked, onChange: (ids) => setTicked([...ids]), actions: bulk }}
              more={view && rows.length < view.total && phoneSize < 200 ? { label: 'Show 50 more', onMore: () => setPhoneSize((n) => n + 50), held: read.reading ? 'Reading…' : null } : null}
            />
          </div>
        ) : (
          <GridCard
            dock className={s.card}
            toolbar={ticked.length ? <GridToolbar count={`${ticked.length} ticked`}><GridSelectionActions>{bulk}<Button size="sm" variant="link" onClick={clear}>Clear</Button></GridSelectionActions></GridToolbar> : (
              <GridToolbar right={<><Button size="sm" onClick={() => setCustom(true)}><SlidersHorizontal size={13} aria-hidden /> Customise</Button><Button size="sm" heldReason={saving ? 'Making the file…' : view?.total === 0 ? 'There is no row to export' : null} onClick={() => void save()}><Download size={13} aria-hidden /> Export</Button></>}>
                <GridSearchSlot compact>{search}</GridSearchSlot>{bar}
              </GridToolbar>
            )}
            footer={<AreaGridFooter offset={(at.page - 1) * at.pageSize} pageSize={at.pageSize} total={view?.total ?? null} onPage={(first) => go({ page: Math.floor(first / at.pageSize) + 1 })} onPageSize={(size) => go({ pageSize: size })} hints={HINTS} />}
          >
            {nothing ? <div className={s.state}>{nothing}</div> : (
              <NexusGrid<BuyerRow>
                key={`${wide}${columnsNow.join()}`} fill rows="media" rowData={view ? rows : undefined} loading={!view || read.old} getRowId={ROW_ID} columnDefs={defs} rowSelection={SELECTION} suppressCellFocus={false}
                {...list.on}
              />
            )}
          </GridCard>
        )}
      </div>
      {buyerId && <BuyerWindow buyerId={buyerId} ids={rows.map((row) => row.id)} listName={at.view === 'all' ? 'Buyers' : BUYER_VIEW_LABELS[at.view]} offset={view ? (view.page - 1) * view.pageSize : 0} total={view?.total ?? null} tags={knownTags} away={!!params?.get('order')} wantsTax={wantsTax} onGo={openBuyer} onClose={closeBuyer} />}
      {asked === 'tag' && <TagWindow count={chosen.length} what="buyer" used={knownTags} has={chosen.length === 1 ? chosen[0].tags : []} busy={busy} problem={stopped} onClose={() => question(null)} onTag={(name, on) => void forAll((row) => act.buyerTags(row.id, on ? [...new Set([...row.tags, name])] : row.tags.filter((tag) => tag !== name)), on ? `tag “${name}” on.` : `tag “${name}” off.`, (row) => act.buyerTags(row.id, row.tags))} />}
      {asked === 'join' && into && other && (
        <Modal open onClose={() => { if (!busy) question(null) }} size="sm" sheet title="Are these two the same person?" subtitle="Their orders, chats and notes stand together then. You can take them apart again."
          footer={<Foot problem={stopped}><Button data-autofocus onClick={() => question(null)}>No</Button><Button variant="primary" heldReason={busy ? 'One moment…' : null} onClick={() => void join()}>Yes, join them</Button></Foot>}>
          <p className={b.address}><b>{nameOf(into)}</b><br />{into.email} · {plural(into.orders, 'order')} · this name stays</p>
          <p className={b.address}><b>{nameOf(other)}</b><br />{other.email} · {plural(other.orders, 'order')}</p>
        </Modal>
      )}
      {custom && (
        <PreferencesModal
          open onClose={() => setCustom(false)} title="Customise this list" allColumns={BUYER_COLUMNS.map((one) => ({ key: one.id, label: one.label, ...(one.id === 'name' ? { alwaysShown: true } : {}) }))} defaultVisible={BUYERS_SHOWN}
          value={{ ...PREFERENCES_DEFAULTS, visibleColumns: columnsNow, pageSize: at.pageSize }} pageSizeChoices={[25, 50, 100, 200]} sortFieldOptions={[]} showSticky={false}
          onConfirm={(next) => { setCustom(false); setPicked(null); if (next.pageSize !== at.pageSize) go({ pageSize: next.pageSize }); void own.saveColumns(next.visibleColumns).then((wrong) => { if (wrong) told.fail(`Your columns were not kept. ${wrong}`) }) }}
        />
      )}
    </AreaPage>
  )
}
const ROW_ID = (p: { data: BuyerRow }) => p.data.id
const SELECTION = gridSelection<BuyerRow>({ selectAll: 'currentPage' })
