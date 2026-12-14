'use client'

/**
 * Outbound › Pick lists › Batches (board O12Batches). One GridCard:
 *
 *   Toolbar   "n batches" · the status chips Open + picking (default) · Picked · Cancelled · All, each with its count ·
 *             grow · Batches by order shape · New batch (primary)
 *   Grid      Batch (code, and when it was created / started / picked / cancelled) · Status (dot + Pill) · Mode · Picker ·
 *             Shipments · units ("4 · 6 u", "1 on hold") · Open. The code, Open and a click on the row open the batch (`?batch=<id>`, BatchDetail).
 *   Pager     the page's ONE key hint · grow · "Newest first · 51–100 of 312" · pages. The API is read one page of 50 at
 *             a time, following its nextCursor; the count and the pages come from the API's own counts (the toolbar's
 *             "n batches" is that total, never the rows read). A jump past the pages read so far reads the ones before it.
 *   Empty     "No batch here" + New batch
 *
 * The list reads itself whenever the page reads (`readTick`: the minute poll, the window's focus, Refresh, another tab's
 * change) and when the chip changes. New batch opens NewBatchModal; a created batch is said in a toast, and the page
 * reads again.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { AlertTriangle, ClipboardList, PackagePlus, Plus } from 'lucide-react'
import { Banner, EmptyState, useToast } from '@/design-system/components'
import {
  GridCard, GridLoadingOverlay, GridSheetFooter, NexusGrid, type ColDef, type KeyHint, type ICellRendererParams, type NexusGridProps,
} from '@/design-system/grid'
import { GridToolbar } from '@/design-system/patterns'
import { Button, FilterChip, Pill } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { batchListPath } from './batchApi'
import {
  BATCH_PAGE, BATCH_PERMISSION, batchApiQuery, batchChips, batchModeWords, batchPageCount, batchPageWords, batchStatusTag,
  batchTotal, batchWhenWords, batchWord, createdWords,
  type BatchChip, type PickBatchListAnswer, type PickBatchRow,
} from './batchModel'
import { NewBatchModal } from './NewBatchModal'
import { readErrorWords, type PickListAnswer } from './pickModel'
import { batchSizeWords } from './walkModel'
import s from './batch.module.css'
import ps from './pick.module.css'
import { asSentence } from '../_lib/sentence'

export interface BatchesTabProps {
  /** The To pick read (New batch's warehouses and shipments). */
  toPick: PickListAnswer | null
  me: { id: string; displayName: string } | null
  canCreate: boolean
  /** Bumped each time the page reads: the list reads with it. */
  readTick: number
  /** A batch was made: the page reads again (the tab count, To pick's batch tags). */
  onChanged: () => void
  /** The page's keys, for the sheet footer's `?`. */
  keyHints: readonly KeyHint[]
  /** Open a batch (`?batch=<id>`). */
  onOpen: (id: string) => void
  /** Batches by order shape (O13b). */
  onShapes: () => void
}

const ROW_ID: NonNullable<NexusGridProps<PickBatchRow>['getRowId']> = (p) => p.data.id
const DEFAULT_COLDEF: ColDef<PickBatchRow> = { suppressHeaderMenuButton: true, sortable: false }
/** What a cell needs from the tab now: how to open a batch. */
interface BatchGridContext { open: (id: string) => void }
type Cell = ICellRendererParams<PickBatchRow, unknown, { ref: RefObject<BatchGridContext> }>

const BatchCell = memo(function BatchCell({ data, context }: Cell) {
  if (!data) return null
  return (
    <div className="nds-cell-identity">
      <div className="nds-cell-identity-meta">
        <div className="nds-cell-title-row">
          <Button variant="link" size="sm" inline className={s.code} aria-label={`Open batch ${data.code}`} onClick={() => context?.ref.current?.open(data.id)}>{data.code}</Button>
        </div>
        <div className="nds-cell-sub"><span>{batchWhenWords(data)}</span></div>
      </div>
    </div>
  )
})

const StatusCell = memo(function StatusCell({ data }: Cell) {
  if (!data) return null
  const tag = batchStatusTag(data.status)
  // Visual pass (board O12): a status dot plus Pill.
  return <Pill tone={tag.tone} dot>{tag.label}</Pill>
})

/** "4 · 6 u" (shipments · units) and a "1 on hold" warning pill (board O12; no per-batch ring: a batch is picked at once). */
const SizeCell = memo(function SizeCell({ data }: Cell) {
  if (!data) return null
  return (
    <span className={ps.size} aria-label={batchSizeWords(data)}>
      <span aria-hidden><b>{data.shipments}</b> · {data.units} u</span>
      {data.held ? <Pill tone="warning">{`${data.held} on hold`}</Pill> : null}
    </span>
  )
})

const PickerCell = memo(function PickerCell({ data }: Cell) {
  if (!data) return null
  return data.assignedToName ? <span>{data.assignedToName}</span> : <span className="nds-cell-muted">Nobody yet</span>
})

const OpenCell = memo(function OpenCell({ data, context }: Cell) {
  if (!data) return null
  return <Button size="sm" aria-label={`Open ${data.code}`} onClick={() => context?.ref.current?.open(data.id)}>Open</Button>
})

const COLUMNS: ColDef<PickBatchRow>[] = [
  { colId: 'batch', headerName: 'Batch', valueGetter: (p) => p.data?.code ?? '', cellRenderer: BatchCell, minWidth: 180, flex: 2 },
  { colId: 'status', headerName: 'Status', valueGetter: (p) => p.data?.status ?? '', cellRenderer: StatusCell, minWidth: 110, flex: 1 },
  { colId: 'mode', headerName: 'Mode', valueGetter: (p) => (p.data ? batchModeWords(p.data.mode) : ''), minWidth: 130, flex: 1 },
  { colId: 'picker', headerName: 'Picker', valueGetter: (p) => p.data?.assignedToName ?? '', cellRenderer: PickerCell, minWidth: 130, flex: 1 },
  { colId: 'size', headerName: 'Shipments · units', valueGetter: (p) => p.data?.shipments ?? 0, cellRenderer: SizeCell, minWidth: 170, flex: 1.2 },
  { colId: 'open', headerName: '', headerTooltip: 'Open', cellRenderer: OpenCell, minWidth: 90, width: 100, resizable: false },
]

async function readBatchPage(chip: BatchChip, cursor: string | null, signal: AbortSignal) {
  const res = await fetch(`${getBackendUrl()}${batchListPath(batchApiQuery(chip, cursor))}`, { cache: 'no-store', signal })
  const body = await res.json().catch(() => null) as (PickBatchListAnswer & { error?: unknown }) | null
  return { res, body }
}

const WALK_HELD = 'Reading the pages before it…'

export function BatchesTab({ toPick, me, canCreate, readTick, onChanged, keyHints, onOpen, onShapes }: BatchesTabProps) {
  const { toast } = useToast()
  const [chip, setChip] = useState<BatchChip>('open')
  const [page, setPage] = useState(1)
  // Where each page starts (page n = index n − 1; page 1 starts at the top), for the chip read: learnt from nextCursor.
  const cursors = useRef<{ chip: BatchChip; starts: (string | null)[] }>({ chip: 'open', starts: [null] })
  const [read, setRead] = useState<{ data: PickBatchListAnswer | null; error: string | null; chip: BatchChip | null }>({ data: null, error: null, chip: null })
  const [walking, setWalking] = useState(false)

  const showChip = useCallback((next: BatchChip) => {
    cursors.current = { chip: next, starts: [null] }
    setChip(next)
    setPage(1)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      const start = cursors.current.chip === chip ? cursors.current.starts[page - 1] : undefined
      if (start === undefined) { if (page !== 1) setPage(1); return }
      try {
        const { res, body } = await readBatchPage(chip, start, controller.signal)
        if (controller.signal.aborted) return
        // A failed read keeps the rows it had (and says so).
        if (!res.ok || !body) { setRead((r) => ({ data: r.chip === chip ? r.data : null, error: readErrorWords(res.status, body), chip })); return }
        // A later page that came back empty (its batches moved on): back to the newest.
        if (page > 1 && body.rows.length === 0) { showChip(chip); return }
        cursors.current.starts.length = page
        if (body.nextCursor) cursors.current.starts[page] = body.nextCursor
        setRead({ data: body, error: null, chip })
      } catch (e) {
        if (controller.signal.aborted) return
        setRead((r) => ({ data: r.chip === chip ? r.data : null, error: e instanceof Error ? e.message : 'No answer.', chip }))
      }
    })()
    return () => controller.abort()
  }, [chip, page, readTick, showChip])

  const data = read.chip === chip ? read.data : null
  const rows = useMemo(() => data?.rows ?? [], [data])
  const chips = batchChips(data?.counts ?? null, chip)
  const total = batchTotal(data?.counts ?? null, chip)
  const pageCount = Math.max(page, batchPageCount(total, page))

  // A page whose start is not known yet: read the pages before it (50 at a time) until it is, then show it.
  const goTo = useCallback(async (target: number) => {
    const forChip = chip
    const starts = cursors.current.starts
    if (starts[target - 1] !== undefined) { setPage(target); return }
    setWalking(true)
    try {
      let at = starts.length
      while (starts[target - 1] === undefined && at >= 1 && starts[at - 1] !== undefined && cursors.current.chip === forChip) {
        const { res, body } = await readBatchPage(forChip, starts[at - 1] ?? null, new AbortController().signal)
        if (!res.ok || !body?.nextCursor) break
        starts[at] = body.nextCursor
        at += 1
      }
      if (cursors.current.chip === forChip) setPage(Math.min(target, starts.length))
    } catch {
      // No answer: stay on this page; the next read says what is wrong.
    } finally {
      setWalking(false)
    }
  }, [chip])

  // ── New batch ──
  const [creating, setCreating] = useState(false)
  const newBatch = useCallback(() => setCreating(true), [])
  const created = useCallback((batch: Pick<PickBatchRow, 'id' | 'code'>, count: number) => {
    setCreating(false)
    toast(createdWords(batch.code, count), 'success')
    showChip('open')
    onChanged()
  }, [toast, onChanged, showChip])
  const newHeld = canCreate ? undefined : BATCH_PERMISSION

  // ── Open a batch: the code, Open, or a click anywhere on the row (board O12) ──
  const ctxRef = useRef<BatchGridContext>({ open: onOpen })
  ctxRef.current = { open: onOpen }
  const context = useMemo(() => ({ ref: ctxRef }), [])
  const onRowClicked = useCallback<NonNullable<NexusGridProps<PickBatchRow>['onRowClicked']>>((e) => {
    const target = (e.event?.target ?? null) as HTMLElement | null
    if (target?.closest?.('a, button')) return
    if (e.data) ctxRef.current.open(e.data.id)
  }, [])

  const newButton = (
    <>
      <Button size="sm" onClick={onShapes} heldReason={newHeld}>
        <PackagePlus size={13} aria-hidden /> Batches by order shape
      </Button>
      <Button size="sm" variant="primary" onClick={newBatch} heldReason={newHeld}>
        <Plus size={13} aria-hidden /> New batch
      </Button>
    </>
  )
  const failed = !!read.error && read.chip === chip && !data

  let body: ReactNode
  if (failed) {
    body = (
      <EmptyState
        icon={<AlertTriangle size={20} aria-hidden />}
        title="The batches could not be read"
        description={`${asSentence(read.error)} Nothing changed.`}
        action={<Button size="sm" onClick={onChanged}>Try again</Button>}
      />
    )
  } else if (!data) {
    body = <GridLoadingOverlay rows={4} />
  } else if (rows.length === 0) {
    body = (
      <EmptyState
        icon={<ClipboardList size={20} aria-hidden />}
        title="No batch here"
        description="A batch picks up to 500 shipments of one warehouse in one walk."
        action={<Button size="sm" onClick={newBatch} heldReason={newHeld}>New batch</Button>}
      />
    )
  } else {
    body = (
      <NexusGrid<PickBatchRow>
        fill
        rowData={rows}
        getRowId={ROW_ID}
        columnDefs={COLUMNS}
        defaultColDef={DEFAULT_COLDEF}
        context={context}
        onRowClicked={onRowClicked}
        suppressCellFocus={false}
      />
    )
  }

  return (
    <>
      {read.error && data && (
        <div className={s.notice}>
          <Banner tone="danger" title="The batches could not be refreshed" action={<Button size="sm" onClick={onChanged}>Try again</Button>}>
            {asSentence(read.error)} The rows below are from the last read.
          </Banner>
        </div>
      )}
      <GridCard
        dock
        toolbar={(
          <GridToolbar count={total !== null ? batchWord(total) : undefined} right={newButton}>
            <div className={s.chips} role="group" aria-label="Batch status">
              {chips.map((c) => (
                <FilterChip key={c.id} pressed={c.pressed} count={c.count ?? undefined} onClick={() => showChip(c.id)}>{c.label}</FilterChip>
              ))}
            </div>
          </GridToolbar>
        )}
        // The DS's one sheet footer (round 2, L2): the page's words, the pages (more than one only), the `?`.
        footer={(
          <GridSheetFooter
            count={rows.length > 0 ? batchPageWords(page, rows.length, total) : null}
            hints={keyHints}
            pager={{ page, pageCount, pageSize: BATCH_PAGE, pageSizes: [BATCH_PAGE], onPage: (n) => void goTo(n), onPageSize: () => undefined, heldReason: walking ? WALK_HELD : null }}
          />
        )}
      >
        {body}
      </GridCard>
      <NewBatchModal
        open={creating}
        onClose={() => setCreating(false)}
        toPick={toPick}
        me={me}
        canCreate={canCreate}
        onCreated={created}
        onReread={onChanged}
      />
    </>
  )
}
