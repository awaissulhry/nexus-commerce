'use client'

/**
 * Outbound › Removals (`/fulfillment/outbound/removals`). READ ONLY: which removal orders Amazon has, how far each one is, their
 * parcels, and what our own warehouse received of them. Nexus never asks Amazon to take pieces out of FBA, so the page has no
 * button for it: one line says where a removal is made.
 *
 *   Header   Removals · Refresh (reads Nexus again) · Seller Central (opens there)
 *   Above    how the list stands in one sentence (off, never read, read last night) · Amazon's fault, when the last try had one
 *            · the notice of the last press · the tabs Open and Done with their counts
 *   Card     search · What · "Coming back, not in Inbound" · Export CSV (the page's rows); a row opens its window
 *   Window   the pieces per SKU, the parcels, "Expect it in Inbound" for a parcel that comes back (a draft there, no stock)
 *   Phone    the DS card list
 *
 * Filters and pages are the server's and stand in the address.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { ExternalLink, Info, PackageMinus, RefreshCw, Search } from 'lucide-react'
import { Banner, EmptyState, Tabs, useNarrow } from '@/design-system/components'
import {
  GridCard, GridLoadingOverlay, GridSearchSlot, NexusGrid, csvFileName, downloadCsv, toCsv, useGridShortcuts, type ColDef, type GridShortcut, type NexusGridProps,
} from '@/design-system/grid'
import { GridCardList, useCardList } from '@/design-system/grid/card-list'
import { FilterBar, GridToolbar, type FilterDimension } from '@/design-system/patterns'
import type { DetailNav } from '@/design-system/patterns'
import { Button, Input, Tag } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandConflictMessage, commandKeyFor, sendCommand } from '@/lib/command-key'
import Link from '@/lib/workspaces/Link'
import { SteadyWords } from '../../../../_shared/steady-words/SteadyWords'
import { useAreaLive } from '../../../_area/live/useAreaLive'
import { usePageRouter } from '../../../_area/pageRouter'
import { AreaGridFooter } from '../../../_ui/AreaGridFooter'
import { ReadError } from '../../../_ui/ReadError'
import { outboundHref } from '../../_lib/outboundRoutes'
import { OutboundFrame } from '../../_shell/OutboundShell'
import { OrderLine } from '../../_ui/OrderLine'
import { REMOVAL_DEFAULT_COLDEF, removalColumns, type RemovalVerbs } from './removalsColumns'
import {
  MADE_THERE, REMOVALS_KEY_HINTS, REMOVALS_SUBTITLE, REMOVALS_TABS, REMOVALS_TITLE, SELLER_CENTRAL, TYPE_WORDS, askedWords, emptyWords, filtersOn, lineItems, listUrl,
  otherKindsWords, parcelCell, parseRemovals, problemWords, readExpect, readWords, receivedWords, removalsCsv, removalsSearch, statusTone,
  type Removal, type RemovalParcel, type RemovalsAnswer, type RemovalsParams, type RemovalsView,
} from './removalsModel'
import { RemovalWindow, type RemovalWindowProps } from './RemovalWindow'
import s from './removals.module.css'

const PATH = outboundHref('removals')
const ROW_ID: NonNullable<NexusGridProps<Removal>['getRowId']> = (p) => p.data.id
const CARD_COLUMNS: ColDef<Removal>[] = [
  { colId: 'removal', headerName: 'Removal', valueGetter: (p) => p.data?.orderId ?? '' }, { colId: 'state', headerName: 'State' }, { colId: 'pieces', headerName: 'Pieces' },
  { colId: 'numbers', headerName: 'Numbers' }, { colId: 'parcels', headerName: 'Parcels' },
]
const CARD_FIELDS = {
  state: { role: 'subtitle' as const, draw: (r: Removal) => <><Tag tone={statusTone(r.status)}>{r.statusWords}</Tag> {TYPE_WORDS[r.type]} · {askedWords(r)}{r.account ? ` · ${r.account}` : ''}</> },
  pieces: { role: 'subtitle' as const, draw: (r: Removal) => <OrderLine lines={lineItems(r)} size="card" /> },
  numbers: { role: 'subtitle' as const, draw: (r: Removal) => <>Asked {r.total.asked} · shipped {r.total.shipped} · disposed {r.total.disposed} · cancelled {r.total.cancelled}</> },
  parcels: { role: 'subtitle' as const, draw: (r: Removal) => { const p = parcelCell(r); return r.type === 'DISPOSE' ? null : !r.parcels.length ? <>No parcel yet</> : <>{p.words}{p.sub ? <> · <span className={p.todo ? s.todo : undefined}>{p.sub}</span></> : null} · {receivedWords(r)} received</> } },
}

/** The lines above the card: how the list stands, where a removal is made, and what Amazon did not give. */
export function RemovalsLead({ answer }: { answer: Pick<RemovalsAnswer, 'read' | 'connected'> | null }) {
  const problem = answer ? problemWords(answer.read) : null
  const other = answer ? otherKindsWords(answer.read.otherKinds) : null
  return (
    <>
      <p className={s.lead} role="status">
        <Info size={14} aria-hidden className={s.leadIcon} />
        <span><b>{answer ? readWords(answer) : 'Reading how the list stands…'}</b> {other ? `${other} ` : ''}{MADE_THERE}</span>
      </p>
      {problem && <Banner tone="warning" title={problem.title}><span className={s.wrap}>{problem.text}</span></Banner>}
    </>
  )
}

export default function RemovalsScreen() {
  const router = usePageRouter()
  const search = useSearchParams()
  const narrow = useNarrow()
  const phone = useCardList()

  // ── The address is the state ──
  const query = search?.toString() ?? ''
  const state = useMemo(() => parseRemovals(query), [query])
  const queryRef = useRef(query)
  queryRef.current = query
  const setState = useCallback((change: Partial<RemovalsParams>) => {
    const now = parseRemovals(queryRef.current)
    const next = removalsSearch({ ...now, ...change }, queryRef.current)
    if (next === removalsSearch(now, queryRef.current)) return
    router.replace(`${PATH}${next}`, { scroll: false })
  }, [router])
  const on = filtersOn(state)
  const [draft, setDraft] = useState(state.q)
  useEffect(() => { setDraft(state.q) }, [state.q])
  useEffect(() => {
    if (draft.trim() === state.q) return
    const timer = window.setTimeout(() => setState({ q: draft.trim(), page: 1 }), 300)
    return () => window.clearTimeout(timer)
  }, [draft, state.q, setState])
  const clear = useCallback(() => { setDraft(''); setState({ q: '', type: null, arrive: false, page: 1 }) }, [setState])

  // ── The read ──
  const list = useAreaLive<RemovalsAnswer>({ url: listUrl(state), stream: 'none', intervalMs: 120_000 })
  // Another tab or filter: the counts and the sentence above stay as they were until the new answer is there.
  const kept = useRef<RemovalsAnswer | null>(null)
  if (list.data) kept.current = list.data
  const answer = list.data
  const head = answer ?? kept.current
  const rows = useMemo(() => answer?.rows ?? [], [answer])

  // ── The window ──
  const open = state.removal ? rows.find((r) => r.id === state.removal) ?? null : null
  const hostRef = useRef<HTMLDivElement>(null)
  const lastOpen = useRef<string | null>(null)
  if (state.removal) lastOpen.current = state.removal
  const hrefOf = useCallback((r: Removal) => `${PATH}${removalsSearch({ ...parseRemovals(queryRef.current), removal: r.id }, queryRef.current)}`, [])
  const go = useCallback((id: string | null) => { setNotice(null); setState({ removal: id }) }, [setState])
  const nav = useMemo<DetailNav | undefined>(() => (open ? { ids: rows.map((r) => r.id), current: open.id, onGo: go, noun: 'removal', offset: ((answer?.page ?? 1) - 1) * state.pageSize, total: answer?.total ?? null } : undefined), [open, rows, go, answer, state.pageSize])
  const returnFocusTo = useCallback(() => {
    const order = rows.find((r) => r.id === lastOpen.current)?.orderId
    return [...(hostRef.current?.querySelectorAll<HTMLElement>('a') ?? [])].find((a) => a.textContent === order) ?? null
  }, [rows])

  // ── "Expect it in Inbound": one draft for one parcel ──
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<RemovalWindowProps['notice']>(null)
  const refresh = list.refresh
  const expect = useCallback(async (parcel: RemovalParcel) => {
    setBusy(parcel.id); setNotice(null)
    try {
      const { response, body, conflict } = await sendCommand(commandKeyFor(`removal-expect:${parcel.id}`), `${getBackendUrl()}/api/fulfillment/fba/removals/parcels/${encodeURIComponent(parcel.id)}/expect`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      const made = response.ok && !conflict ? readExpect(body) : null
      setNotice(made ? { bad: false, words: made.made ? 'Inbound expects this parcel now, as a draft.' : 'Inbound expected this parcel already.' }
        : { bad: true, words: `Nothing was made. ${conflict ? commandConflictMessage(conflict, 'press') : (body as { error?: string } | null)?.error ?? `Nexus answered ${response.status}.`}` })
    } catch {
      setNotice({ bad: true, words: 'No clear answer from Nexus. Press again: it cannot be made twice.' })
    } finally {
      setBusy(null)
      refresh()
    }
  }, [refresh])

  // ── Keys ──
  const searchRef = useRef<HTMLInputElement>(null)
  const shortcuts: GridShortcut[] = [
    { key: '/', label: 'Search', run: (e) => { e.preventDefault(); searchRef.current?.focus() } },
    ...REMOVALS_TABS.map((t) => ({ key: t.key, label: t.label, run: () => setState({ view: t.id, page: 1 }) })),
  ]
  useGridShortcuts(hostRef, shortcuts, { enabled: !narrow && !state.removal, fromPage: true })

  // ── Parts ──
  const verbs = useRef<RemovalVerbs>({ hrefOf })
  verbs.current = { hrefOf }
  const columns = useMemo(() => removalColumns(verbs), [])
  const onRowClicked = useCallback<NonNullable<NexusGridProps<Removal>['onRowClicked']>>((e) => {
    const target = (e.event?.target ?? null) as HTMLElement | null
    if (target?.closest?.('a, button, input')) return
    if (e.data) go(e.data.id)
  }, [go])
  const dimensions: FilterDimension[] = [
    { key: 'type', label: 'What', kind: 'select', options: [{ value: '', label: 'Everything' }, { value: 'RETURN', label: TYPE_WORDS.RETURN }, { value: 'DISPOSE', label: TYPE_WORDS.DISPOSE }], value: state.type ?? '', onChange: (v) => setState({ type: v === 'RETURN' || v === 'DISPOSE' ? v : null, page: 1 }) },
    { key: 'arrive', label: 'Coming back, not in Inbound', kind: 'toggle', value: state.arrive, onChange: (v) => setState({ arrive: v, page: 1 }) },
  ]
  const input = (
    <Input ref={searchRef} type="search" size="sm" touch={phone} fieldClassName={phone ? s.phoneSearch : undefined} aria-label="Search a removal, SKU, product or parcel number" placeholder="Removal, SKU or parcel number"
      leadingIcon={<Search size={13} aria-hidden />} value={draft} onChange={(e) => setDraft(e.target.value)} />
  )
  const filterBar = <FilterBar layout="chips" dimensions={dimensions} onClear={clear} activeCount={on} />
  // A filter pressed: the old number stays until the new one is there, and one or many take the same room.
  const count = head ? <><b>{head.total.toLocaleString('en-GB')}</b> <SteadyWords now={head.total === 1 ? 'removal' : 'removals'} all={['removal', 'removals']} /></> : 'Removals'
  const empty = answer && rows.length === 0 ? emptyWords(answer, state) : null
  const emptyCard = empty && <EmptyState icon={<PackageMinus size={20} aria-hidden />} title={empty.title} description={empty.text} action={on ? <Button size="sm" onClick={clear}>Clear filters</Button> : undefined} />
  const failed = list.readFailed ? <ReadError thing="the removals" error={list.error ?? 'Nexus did not answer.'} shown={false} onRetry={refresh} reading={list.loading} /> : null
  const footer = (
    <AreaGridFooter offset={((answer?.page ?? state.page) - 1) * state.pageSize} pageSize={state.pageSize} total={answer ? answer.total : null}
      onPage={(offset) => setState({ page: Math.floor(offset / state.pageSize) + 1 })} onPageSize={(pageSize) => setState({ pageSize, page: 1 })} hints={narrow || state.removal ? null : REMOVALS_KEY_HINTS} />
  )
  const exportCsv = () => downloadCsv(csvFileName('removals', { filtered: on > 0 }), toCsv(rows, removalsCsv(rows)))

  return (
    <OutboundFrame
      kind="sheet"
      title={REMOVALS_TITLE}
      subtitle={phone ? undefined : REMOVALS_SUBTITLE}
      actions={(
        <>
          {!phone && <Button size="sm" onClick={refresh} heldReason={list.loading ? 'Reading…' : undefined}><RefreshCw size={13} aria-hidden /> Refresh</Button>}
          <Button size="sm" touch={phone} asChild><a href={SELLER_CENTRAL} target="_blank" rel="noreferrer noopener"><ExternalLink size={13} aria-hidden /> Seller Central</a></Button>
        </>
      )}
    >
      <div ref={hostRef} className={s.page}>
        <div className={s.above}>
          <RemovalsLead answer={head} />
          {answer && <ReadError thing="the removals" error={list.error} shown at={list.updatedAt} onRetry={refresh} reading={list.loading} />}
          <Tabs ariaLabel="Removals" tabs={REMOVALS_TABS.map((t) => ({ id: t.id, label: t.label, count: head?.counts[t.id] ?? null }))} active={state.view} onChange={(id) => setState({ view: id as RemovalsView, page: 1 })} overflow="scroll" />
        </div>
        <div className={phone ? s.card : s.sheet}>
          {phone ? (
            <>
              <GridCardList<Removal> label="Removals" rows={failed ? [] : answer ? rows : null} rowId={(r) => r.id} columns={CARD_COLUMNS} fields={CARD_FIELDS} hrefOf={hrefOf} linkAs={Link}
                count={count} search={input} tools={filterBar} state={failed ?? emptyCard} touch />
              {answer && footer}
            </>
          ) : (
            <GridCard
              dock
              toolbar={(
                <GridToolbar count={count} right={<Button size="sm" onClick={exportCsv} heldReason={rows.length ? null : 'No rows to export'}>Export CSV</Button>}>
                  <GridSearchSlot>{input}</GridSearchSlot>
                  {filterBar}
                </GridToolbar>
              )}
              footer={footer}
            >
              {failed ?? (!answer ? <GridLoadingOverlay rows={6} /> : emptyCard ?? (
                <NexusGrid<Removal> fill rows="two-line" density="compact" rowData={rows} getRowId={ROW_ID} columnDefs={columns} defaultColDef={REMOVAL_DEFAULT_COLDEF} suppressCellFocus={false} onRowClicked={onRowClicked} />
              ))}
            </GridCard>
          )}
        </div>
      </div>
      <RemovalWindow removal={open} open={!!state.removal} loading={!answer && !list.readFailed} nav={nav} onClose={() => go(null)} busy={busy} onExpect={(p) => void expect(p)} notice={notice} returnFocusTo={returnFocusTo} />
    </OutboundFrame>
  )
}
