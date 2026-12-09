'use client'

/**
 * Bulk operations › Automation › Waiting for approval (AUTO-1, board Automation-approvals).
 *   banner   the last decision: "Approved 2 changes · Their bulk jobs started" + Open History › Runs, or "Rejected …"
 *   toolbar  "3 waiting" · "Refreshes every 30 s" — or, while changes are ticked, Approve (price changes left out
 *            without 'Price edit': "Approve 1 of 2", held when none is left) · Reject… · Clear
 *   grid     ☐ · Rule · What it will change · Products · Now → New · Queued · Review (approvalColumns.tsx)
 *   windows  Review (ApprovalReviewModal) · Reject with an optional reason (RejectModal)
 *   empty    "Nothing waits for approval" · price and stock changes from rules show here before they run
 */
import { useCallback, useMemo, useRef, useState, type ComponentProps } from 'react'
import { Check, Info, ShieldCheck, X } from 'lucide-react'
import { Banner, EmptyState, useToast } from '@/design-system/components'
import { GridCard, GridNoRowsOverlay, GridSelectionActions, GridToolbar, NexusGrid, SelectionLabel, gridGeometry, type GridApi } from '@/design-system/grid'
import { Button, Skeleton } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { APPROVAL_COLUMNS, type ApprovalCellContext, type ApprovalCellHandlers } from './approvalColumns'
import { ApprovalReviewModal } from './ApprovalReviewModal'
import { RejectModal } from './RejectModal'
import { approveApprovals, rejectApprovals, type ListState } from './automationApi'
import { APPROVALS_NOTE_LEAD, APPROVALS_NOTE_REST, approvalBulk, PRICE_APPROVE_HELD, resultWords, type ApprovalRow } from './automationModel'
import s from './automation.module.css'

interface Note { tone: 'success' | 'neutral' | 'warning' | 'danger'; title: string; desc: string; link: boolean }

export interface ApprovalsPanelProps {
  approvals: ListState<ApprovalRow>
  canPrice: boolean
}

export default function ApprovalsPanel({ approvals, canPrice }: ApprovalsPanelProps) {
  const { toast } = useToast()
  const [api, setApi] = useState<GridApi<ApprovalRow> | null>(null)
  const [ticked, setTicked] = useState<ApprovalRow[]>([])
  const [busy, setBusy] = useState(false)
  const [review, setReview] = useState<ApprovalRow | null>(null)
  const [rejecting, setRejecting] = useState<ApprovalRow[]>([])
  const [note, setNote] = useState<Note | null>(null)

  const rows = approvals.rows
  const clear = useCallback(() => { if (api && !api.isDestroyed()) api.deselectAll() }, [api])

  const approve = useCallback(async (ids: readonly string[]) => {
    if (ids.length === 0) return
    setBusy(true)
    const { done, failed, firstError } = await approveApprovals(ids)
    setBusy(false)
    setReview(null)
    const w = resultWords('Approved', done, failed, 'change')
    setNote({
      tone: w.tone === 'success' ? 'success' : w.tone === 'danger' ? 'danger' : 'warning',
      title: w.words,
      desc: failed > 0 && firstError ? firstError : done === 1 ? 'Its bulk job started.' : 'Their bulk jobs started.',
      link: done > 0,
    })
    clear()
    await approvals.refresh()
  }, [clear, approvals])

  const reject = useCallback(async (reason: string | null) => {
    const ids = rejecting.map((r) => r.id)
    if (ids.length === 0) return
    setBusy(true)
    const { done, failed, firstError } = await rejectApprovals(ids, reason)
    setBusy(false)
    setRejecting([])
    setReview(null)
    const w = resultWords('Rejected', done, failed, 'change')
    if (failed > 0) toast(firstError ? `${w.words}. ${firstError}` : w.words, w.tone)
    setNote({ tone: failed > 0 ? 'warning' : 'neutral', title: w.words, desc: 'Nothing was changed on the products.', link: false })
    clear()
    await approvals.refresh()
  }, [rejecting, toast, clear, approvals])

  const handlers = useRef<ApprovalCellHandlers>({ review: () => {}, now: Date.now() })
  handlers.current = { review: (row) => setReview(row), now: Date.now() }
  const context = useMemo<ApprovalCellContext>(() => ({ get current() { return handlers.current } }), [])

  const rowSelection = useMemo<NonNullable<ComponentProps<typeof NexusGrid<ApprovalRow>>['rowSelection']>>(() => ({
    mode: 'multiRow', checkboxes: true, headerCheckbox: true, enableClickSelection: false,
  }), [])
  const selectionColumnDef = useMemo(() => ({ width: gridGeometry.selectColW, maxWidth: gridGeometry.selectColW, resizable: false }), [])
  const getRowId = useCallback((p: { data: ApprovalRow }) => p.data.id, [])
  const onGridReady = useCallback((e: { api: GridApi<ApprovalRow> }) => setApi(e.api), [])
  const onSelectionChanged = useCallback((e: { api: GridApi<ApprovalRow> }) => setTicked(e.api.getSelectedRows()), [])

  const bulk = approvalBulk(ticked, canPrice)
  const working = busy ? 'Deciding… this takes a few seconds.' : undefined

  const banner = note && (
    <Banner
      tone={note.tone}
      title={note.title}
      onDismiss={() => setNote(null)}
      action={note.link ? <Button asChild size="sm"><Link href="/bulk-operations/history">Open History › Runs</Link></Button> : undefined}
    >
      {note.desc}
    </Banner>
  )

  const windows = (
    <>
      <ApprovalReviewModal
        approval={review}
        canPrice={canPrice}
        busy={busy}
        onClose={() => setReview(null)}
        onApprove={(row) => { void approve([row.id]) }}
        onReject={(row) => setRejecting([row])}
      />
      <RejectModal count={rejecting.length} busy={busy} onClose={() => setRejecting([])} onReject={(reason) => { void reject(reason) }} />
    </>
  )

  if (approvals.error && !rows) {
    return (
      <Banner tone="danger" title="The changes waiting for approval could not be read." action={<Button size="sm" onClick={() => void approvals.refresh()} heldReason={approvals.loading ? 'Reading the list…' : undefined}>Try again</Button>}>
        {approvals.error}
      </Banner>
    )
  }

  return (
    <>
      {banner}
      {approvals.error && (
        <Banner tone="danger" title="The list could not be read again. It shows what was read last." action={<Button size="sm" onClick={() => void approvals.refresh()}>Try again</Button>}>
          {approvals.error}
        </Banner>
      )}
      <GridCard
        toolbar={(
          <GridToolbar count={ticked.length > 0 ? undefined : rows ? <><b>{rows.length.toLocaleString('en-GB')}</b> waiting</> : '—'} wrap>
            {ticked.length > 0 ? (
              <GridSelectionActions>
                <SelectionLabel>{`${ticked.length} selected`}</SelectionLabel>
                <Button size="sm" variant="primary" onClick={() => void approve(bulk.ids)} heldReason={working ?? bulk.heldReason}>
                  <Check size={13} aria-hidden /> {bulk.label}
                </Button>
                <Button size="sm" onClick={() => setRejecting(ticked)} heldReason={working}>
                  <X size={13} aria-hidden /> Reject…
                </Button>
                <Button size="sm" variant="quiet" onClick={clear}>Clear</Button>
                {!canPrice && bulk.ids.length > 0 && bulk.ids.length < ticked.length && <span className={s.selNote}>{PRICE_APPROVE_HELD}</span>}
              </GridSelectionActions>
            ) : (
              <span className={s.toolbarEnd}>Refreshes every 30 s</span>
            )}
          </GridToolbar>
        )}
      >
        {!rows ? (
          <div className={s.pad}><Skeleton height={240} /></div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<ShieldCheck size={24} aria-hidden />}
            title="Nothing waits for approval"
            description="Price and stock changes from rules show here before they run."
          />
        ) : (
          <NexusGrid<ApprovalRow>
            domLayout="autoHeight"
            rows="two-line"
            rowData={rows}
            columnDefs={APPROVAL_COLUMNS}
            getRowId={getRowId}
            context={context}
            rowSelection={rowSelection}
            selectionColumnDef={selectionColumnDef}
            onGridReady={onGridReady}
            onSelectionChanged={onSelectionChanged}
            noRowsOverlayComponent={GridNoRowsOverlay}
          />
        )}
      </GridCard>
      <p className={s.note}>
        <Info size={14} aria-hidden className={s.noteIcon} />
        <span>{APPROVALS_NOTE_LEAD} <Button asChild variant="link" size="sm" inline><Link href="/bulk-operations/history">History › Runs</Link></Button>. {APPROVALS_NOTE_REST}</span>
      </p>
      {windows}
    </>
  )
}
