'use client'

/**
 * Outbound › Pick lists › Batches (board O12Batches). One GridCard:
 *
 *   Toolbar   "n batches" · the status chips Open + picking (default) · Picked · Cancelled · All, each with its count ·
 *             grow · New batch (primary)
 *   Grid      Batch (code, and when it was created / started / picked / cancelled) · Status · Mode · Picker · Shipments ·
 *             Units · Open
 *   Pager     the page's ONE key hint · grow · "Newest first · 51–100 of 312" · pages. The API is read one page of 50 at
 *             a time, following its nextCursor; the count and the pages come from the API's own counts (the toolbar's
 *             "n batches" is that total, never the rows read). A jump past the pages read so far reads the ones before it.
 *   Empty     "No batch here" + New batch
 *
 * The list reads itself whenever the page reads (`readTick`: the minute poll, the window's focus, Refresh, another tab's
 * change) and when the chip changes. New batch opens NewBatchModal; a created batch is said in a toast, and the page
 * reads again. A batch's own view (`?batch=<id>`, Open and the row) comes with ov2/pick-batch-detail: Open is held.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, ClipboardList, Plus } from 'lucide-react'
import { Banner, EmptyState, useToast } from '@/design-system/components'
import {
  GridCard, GridLoadingOverlay, GridPager, NexusGrid, type ColDef, type ICellRendererParams, type NexusGridProps,
} from '@/design-system/grid'
import { GridToolbar } from '@/design-system/patterns'
import { Button, FilterChip, Tag } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { comingLater } from '../_lib/heldWords'
import { batchListPath } from './batchApi'
import {
  BATCH_PAGE, BATCH_PERMISSION, batchApiQuery, batchChips, batchModeWords, batchPageCount, batchPageWords, batchStatusTag,
  batchTotal, batchWhenWords, batchWord, createdWords,
  type BatchChip, type PickBatchListAnswer, type PickBatchRow,
} from './batchModel'
import { NewBatchModal } from './NewBatchModal'
import { readErrorWords, type PickListAnswer } from './pickModel'
import s from './batch.module.css'

export interface BatchesTabProps {
  /** The To pick read (New batch's warehouses and shipments). */
  toPick: PickListAnswer | null
  me: { id: string; displayName: string } | null
  canCreate: boolean
  /** Bumped each time the page reads: the list reads with it. */
  readTick: number
  /** A batch was made: the page reads again (the tab count, To pick's batch tags). */
  onChanged: () => void
  /** The page's key hint, left of the pager. */
  keyHint: ReactNode
}

const OPEN_LATER = comingLater("a batch's own view (Pile, Per order, Start picking, Mark batch picked) is the next build step")
const ROW_ID: NonNullable<NexusGridProps<PickBatchRow>['getRowId']> = (p) => p.data.id
const DEFAULT_COLDEF: ColDef<PickBatchRow> = { suppressHeaderMenuButton: true, sortable: false }
type Cell = ICellRendererParams<PickBatchRow>

const BatchCell = memo(function BatchCell({ data }: Cell) {
  if (!data) return null
  return (
    <div className="nds-cell-identity">
      <div className="nds-cell-identity-meta">
        <div className="nds-cell-title-row"><span className={`nds-cell-title ${s.mono}`}>{data.code}</span></div>
        <div className="nds-cell-sub"><span>{batchWhenWords(data)}</span></div>
      </div>
    </div>
  )
})

const StatusCell = memo(function StatusCell({ data }: Cell) {
  if (!data) return null
  const tag = batchStatusTag(data.status)
  return <Tag tone={tag.tone}>{tag.label}</Tag>
})

const PickerCell = memo(function PickerCell({ data }: Cell) {
  if (!data) return null
  return data.assignedToName ? <span>{data.assignedToName}</span> : <span className="nds-cell-muted">Nobody yet</span>
})

const OpenCell = memo(function OpenCell({ data }: Cell) {
  if (!data) return null
  return <Button size="sm" heldReason={OPEN_LATER} aria-label={`Open batch ${data.code}`}>Open</Button>
})

const COLUMNS: ColDef<PickBatchRow>[] = [
  { colId: 'batch', headerName: 'Batch', valueGetter: (p) => p.data?.code ?? '', cellRenderer: BatchCell, minWidth: 180, flex: 2 },
  { colId: 'status', headerName: 'Status', valueGetter: (p) => p.data?.status ?? '', cellRenderer: StatusCell, minWidth: 110, flex: 1 },
  { colId: 'mode', headerName: 'Mode', valueGetter: (p) => (p.data ? batchModeWords(p.data.mode) : ''), minWidth: 130, flex: 1 },
  { colId: 'picker', headerName: 'Picker', valueGetter: (p) => p.data?.assignedToName ?? '', cellRenderer: PickerCell, minWidth: 130, flex: 1 },
  { colId: 'shipments', headerName: 'Shipments', field: 'shipments', type: 'rightAligned', minWidth: 100, width: 120 },
  { colId: 'units', headerName: 'Units', field: 'units', type: 'rightAligned', minWidth: 80, width: 100 },
  { colId: 'open', headerName: '', headerTooltip: 'Open', cellRenderer: OpenCell, minWidth: 90, width: 100, resizable: false },
]

async function readBatchPage(chip: BatchChip, cursor: string | null, signal: AbortSignal) {
  const res = await fetch(`${getBackendUrl()}${batchListPath(batchApiQuery(chip, cursor))}`, { cache: 'no-store', signal })
  const body = await res.json().catch(() => null) as (PickBatchListAnswer & { error?: unknown }) | null
  return { res, body }
}

const WALK_HELD = 'Reading the pages before it…'

export function BatchesTab({ toPick, me, canCreate, readTick, onChanged, keyHint }: BatchesTabProps) {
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

  const newButton = (
    <Button size="sm" variant="primary" onClick={newBatch} heldReason={newHeld}>
      <Plus size={13} aria-hidden /> New batch
    </Button>
  )
  const failed = !!read.error && read.chip === chip && !data

  let body: ReactNode
  if (failed) {
    body = (
      <EmptyState
        icon={<AlertTriangle size={20} aria-hidden />}
        title="The batches could not be read"
        description={`${read.error} Nothing changed.`}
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
        domLayout="autoHeight"
        rowData={rows}
        getRowId={ROW_ID}
        columnDefs={COLUMNS}
        defaultColDef={DEFAULT_COLDEF}
        suppressCellFocus={false}
      />
    )
  }

  return (
    <>
      {read.error && data && (
        <Banner tone="danger" title="The batches could not be refreshed" action={<Button size="sm" onClick={onChanged}>Try again</Button>}>
          {read.error} The rows below are from the last read.
        </Banner>
      )}
      <GridCard
        toolbar={(
          <GridToolbar count={total !== null ? batchWord(total) : undefined} right={newButton}>
            <div className={s.chips} role="group" aria-label="Batch status">
              {chips.map((c) => (
                <FilterChip key={c.id} pressed={c.pressed} count={c.count ?? undefined} onClick={() => showChip(c.id)}>{c.label}</FilterChip>
              ))}
            </div>
          </GridToolbar>
        )}
        footer={rows.length > 0 ? (
          <GridPager
            page={page}
            pageCount={pageCount}
            pageSize={BATCH_PAGE}
            onPage={(n) => void goTo(n)}
            onPageSize={() => undefined}
            left={keyHint}
            count={batchPageWords(page, rows.length, total)}
            heldReason={walking ? WALK_HELD : null}
            hidePageSize
          />
        ) : undefined}
      >
        {body}
      </GridCard>
      <NewBatchModal
        open={creating}
        onClose={() => setCreating(false)}
        toPick={toPick}
        batches={rows}
        me={me}
        canCreate={canCreate}
        onCreated={created}
        onReread={onChanged}
      />
    </>
  )
}
