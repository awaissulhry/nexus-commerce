'use client'

/**
 * Bulk operations › History › one run (HIST-1, board History-run-detail): a DS DetailModal over the Runs list.
 *   header   the run's name · type · where · items · status + who started it and when · actions · ‹ 2 of 9 › (K / J)
 *   actions  running: Retry failed (held) · Cancel run · Roll back (held) — finished: Retry N failed · Roll back, each
 *            held with the reason when it cannot run (a stock run: "Stock moved since — count it instead")
 *   running  the live JobProgress (the list re-reads every 5 s) and what Cancel does
 *   stock    a warning: roll back is held; "Start a stock count" opens Cycle counts
 *   preview  Roll back or Retry first shows what it changes (Now → New), and for a roll back what it reaches
 *            (the server's rehearsal: live listings, markets, held, refused) and what stays as it is; nothing
 *            changes until "Put back 41 prices" / "Send 3 prices again"
 *   items    chips All · Succeeded · Failed · Skipped (with counts) → SKU · Status · Before → after · Message · Took
 */
import { useCallback, useEffect, useState } from 'react'
import { Info, Radio, UserRound } from 'lucide-react'
import { Banner, Card, Disclosure, JobProgress, useToast } from '@/design-system/components'
import { DetailModal, type DetailNav } from '@/design-system/patterns'
import { ChangeValue } from '@/design-system/grid'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'
import { Button, FilterChip, Pill, Skeleton } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import Link from '@/lib/workspaces/Link'
import { readRetryPreview, readRollbackPreview, retryFailed, rollBack, useItems } from './historyApi'
import {
  ITEMS_READ, RUNNING_NOTE, STOCK_ROLLBACK_HELD, isRunning, itemChanges, itemChips, itemMessageKind, itemStatus, itemTook, itemsShownWords,
  progressDetail, reachWords, reached, retryHeld, retryLabel, retryWords, rollbackHeld, rollbackResultWords, rollbackWords, runMeta, runStatus,
  runSubtitle, shown, type ItemChip, type RetryPreview, type RollbackPreview, type RunRow, jobTitle
} from './historyModel'
import s from './history.module.css'

type Mode = 'none' | 'rollback' | 'retry'
type Preview =
  | { kind: 'rollback'; data: RollbackPreview }
  | { kind: 'retry'; data: RetryPreview }

export interface RunDetailModalProps {
  run: RunRow
  nav?: DetailNav
  onClose: () => void
  onChanged: () => Promise<void> | void
  onCancel: (id: string) => Promise<void> | void
}

/** How many preview lines show before "Show all". */
const PREVIEW_LINES = 4

export function RunDetailModal({ run, nav, onClose, onChanged, onCancel }: RunDetailModalProps) {
  const { toast } = useToast()
  const { user } = useAuth()
  const [mode, setMode] = useState<Mode>('none')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const [chip, setChip] = useState<ItemChip>('all')
  const running = isRunning(run)
  const items = useItems(run.id, chip, running ? reached(run) : -1)
  const st = runStatus(run.status)

  // Another run: start again from its own items, with no preview open.
  useEffect(() => { setMode('none'); setPreview(null); setPreviewError(null); setChip('all'); setShowAll(false) }, [run.id])

  const ask = useCallback(async (next: Mode) => {
    setMode(next)
    setPreview(null)
    setPreviewError(null)
    setShowAll(false)
    if (next === 'none') return
    const res = next === 'rollback' ? await readRollbackPreview(run.id) : await readRetryPreview(run.id)
    if (!res.ok) { setPreviewError(res.error); return }
    setPreview(next === 'rollback'
      ? { kind: 'rollback', data: (res.body as { preview: RollbackPreview }).preview }
      : { kind: 'retry', data: (res.body as { preview: RetryPreview }).preview })
  }, [run.id])

  const go = useCallback(async () => {
    if (!preview) return
    setBusy(true)
    if (preview.kind === 'rollback') {
      const res = await rollBack(run.id)
      setBusy(false)
      if (!res.ok) { toast(res.error, 'danger'); await ask('rollback'); return }
      const { words, tone } = rollbackResultWords(res.body, run.actionType)
      toast(words, tone)
    } else {
      const res = await retryFailed(run.id)
      setBusy(false)
      if (!res.ok) { toast(res.error, 'danger'); return }
      toast(`Retry started: “${res.body.job.jobName}” · ${res.body.job.totalItems.toLocaleString('en-GB')} items. It shows under Runs.`, 'success')
    }
    setMode('none')
    setPreview(null)
    await onChanged()
  }, [preview, run.id, run.actionType, toast, ask, onChanged])

  const rbHeld = rollbackHeld(run)
  const rtHeld = retryHeld(run)
  const actions = (
    <>
      <Button size="sm" aria-pressed={mode === 'retry'} active={mode === 'retry'} heldReason={rtHeld} onClick={() => void ask(mode === 'retry' ? 'none' : 'retry')}>
        {retryLabel(run)}
      </Button>
      {running && (
        <Button size="sm" variant="danger-outline" heldReason={run.status === 'CANCELLING' ? 'This run is already stopping' : undefined} onClick={() => void onCancel(run.id)}>
          Cancel run
        </Button>
      )}
      <Button size="sm" aria-pressed={mode === 'rollback'} active={mode === 'rollback'} heldReason={rbHeld} onClick={() => void ask(mode === 'rollback' ? 'none' : 'rollback')}>
        Roll back
      </Button>
    </>
  )

  return (
    <DetailModal
      open
      onClose={onClose}
      title={jobTitle(run.jobName)}
      subtitle={runSubtitle(run)}
      meta={<><Pill tone={st.tone}>{st.words}</Pill><span>{runMeta(run)}</span></>}
      actions={actions}
      nav={nav}
    >
      <div className={s.detailBody}>
        {running && (
          <Card>
            <JobProgress
              label={jobTitle(run.jobName)}
              value={reached(run)}
              max={run.totalItems || undefined}
              detail={progressDetail(run)}
              startedAt={new Date(run.startedAt ?? run.createdAt).getTime()}
              note={RUNNING_NOTE}
            />
          </Card>
        )}

        {run.actionType === 'INVENTORY_UPDATE' && !running && (
          <Banner
            tone="warning"
            title={`Roll back is held: ${STOCK_ROLLBACK_HELD.toLowerCase()}.`}
            action={<Button asChild size="sm"><Link href="/fulfillment/stock/counts">Start a stock count</Link></Button>}
          >
            Sales, returns and deliveries since this run changed these counts. Putting the old numbers back would wipe them out, and the shop could sell stock it does not have.
          </Banner>
        )}

        {mode !== 'none' && (
          <PreviewCard
            mode={mode}
            run={run}
            preview={preview}
            error={previewError}
            busy={busy}
            showAll={showAll}
            me={user?.displayName ?? null}
            onShowAll={() => setShowAll(true)}
            onRetryRead={() => void ask(mode)}
            onNotNow={() => void ask('none')}
            onGo={() => void go()}
          />
        )}

        <section aria-labelledby={`items-${run.id}`}>
          <div className={s.itemsHead}>
            <h3 id={`items-${run.id}`} className={s.itemsTitle}>Items</h3>
            <div className={s.chips} role="group" aria-label="Show items">
              {itemChips(run).map((c) => (
                <FilterChip key={c.key} pressed={chip === c.key} count={c.count.toLocaleString('en-GB')} onClick={() => setChip(c.key)}>{c.label}</FilterChip>
              ))}
            </div>
          </div>
          <ItemsTable run={run} chip={chip} items={items} />
        </section>
      </div>
    </DetailModal>
  )
}

function PreviewCard({ mode, run, preview, error, busy, showAll, me, onShowAll, onRetryRead, onNotNow, onGo }: {
  mode: Exclude<Mode, 'none'>
  run: RunRow
  preview: Preview | null
  error: string | null
  busy: boolean
  showAll: boolean
  me: string | null
  onShowAll: () => void
  onRetryRead: () => void
  onNotNow: () => void
  onGo: () => void
}) {
  const title = mode === 'retry' ? `${retryLabel(run)} · check before it runs` : 'Roll back · check before it runs'
  if (error) {
    return (
      <Banner tone="danger" title="What this changes could not be read." action={<Button size="sm" onClick={onRetryRead}>Try again</Button>}>{error}</Banner>
    )
  }
  if (!preview) {
    return <Card header={title} description="Reading what it changes…"><Skeleton height={120} /></Card>
  }

  if (preview.kind === 'rollback') {
    const p = preview.data
    const words = rollbackWords(p)
    const goes = p.items.filter((i) => i.putBack)
    const stays = p.items.filter((i) => !i.putBack)
    const lines = showAll ? goes : goes.slice(0, PREVIEW_LINES)
    const reach = p.sends && p.actionType !== 'STATUS_UPDATE' ? reachWords(p.sends) : null
    return (
      <Card header={title} description={p.canRollBack ? `Nothing changes until you press ${words.go}.` : undefined} headingLevel={3}>
        {!p.canRollBack && p.heldReason && <Banner tone="warning" title="Roll back is held.">{p.heldReason}</Banner>}
        {p.canRollBack && <p className={s.previewText}>{words.sentence}</p>}
        <div className={s.reachRow}>
          {reach && <span className={s.reachItem}><Radio size={14} aria-hidden /><b>{reach.reach}</b> {reach.sub}</span>}
          {p.note && <span className={s.reachItem}><Info size={14} aria-hidden />{p.note}</span>}
          {me && <span className={s.reachItem}><UserRound size={14} aria-hidden />Recorded as <b>{me} (you)</b></span>}
        </div>
        {goes.length > 0 && (
          <div>
            <DataGrid ariaLabel="What the roll back puts back" columns={ROLLBACK_COLUMNS} rows={lines} rowKey={(i) => i.itemId} />
            <div className={s.tableMore}>
              {lines.length === p.counts.putBack ? `All ${p.counts.putBack.toLocaleString('en-GB')} shown.` : `${lines.length.toLocaleString('en-GB')} of ${p.counts.putBack.toLocaleString('en-GB')} shown.`}
              {!showAll && goes.length > lines.length && <> <Button size="sm" variant="link" onClick={onShowAll}>Show all</Button></>}
            </div>
          </div>
        )}
        {words.stay && stays.length > 0 && (
          <Disclosure summary={words.stay}>
            <ul className={s.stayList}>
              {stays.map((i) => <li key={i.itemId}><span className={s.mono}>{i.sku ?? '—'}</span> · {i.reason}</li>)}
              {p.moreItems > 0 && <li>{`${p.moreItems.toLocaleString('en-GB')} more not listed here.`}</li>}
            </ul>
          </Disclosure>
        )}
        <div className={s.previewActions}>
          <Button onClick={onNotNow}>Not now</Button>
          <Button variant="warning" onClick={onGo} heldReason={busy ? 'Putting values back… this takes a few seconds.' : p.canRollBack ? undefined : (p.heldReason ?? 'Nothing to put back')}>
            {p.canRollBack ? words.go : 'Roll back'}
          </Button>
        </div>
      </Card>
    )
  }

  const p = preview.data
  const words = retryWords(run, p)
  const lines = showAll ? p.sampleItems : p.sampleItems.slice(0, PREVIEW_LINES)
  return (
    <Card header={title} description={p.canRetry ? `Nothing changes until you press ${words.go}.` : undefined} headingLevel={3}>
      {!p.canRetry && p.heldReason && <Banner tone="warning" title="Retry is held.">{p.heldReason}</Banner>}
      {p.canRetry && <p className={s.previewText}>{words.sentence}</p>}
      {me && <div className={s.reachRow}><span className={s.reachItem}><UserRound size={14} aria-hidden />Recorded as <b>{me} (you)</b></span></div>}
      {lines.length > 0 && (
        <div>
          <DataGrid ariaLabel="What the retry sends again" columns={RETRY_COLUMNS} rows={lines} rowKey={(i) => i.id} />
          <div className={s.tableMore}>
            {lines.length === p.affectedCount ? `All ${p.affectedCount.toLocaleString('en-GB')} shown.` : `${lines.length.toLocaleString('en-GB')} of ${p.affectedCount.toLocaleString('en-GB')} shown.`}
            {!showAll && p.sampleItems.length > lines.length && <> <Button size="sm" variant="link" onClick={onShowAll}>Show all</Button></>}
          </div>
        </div>
      )}
      <div className={s.previewActions}>
        <Button onClick={onNotNow}>Not now</Button>
        <Button variant="warning" onClick={onGo} heldReason={busy ? 'Starting the retry…' : p.canRetry ? undefined : (p.heldReason ?? 'Nothing to retry')}>
          {p.canRetry ? words.go : 'Retry'}
        </Button>
      </div>
    </Card>
  )
}

function ItemsTable({ run, chip, items }: { run: RunRow; chip: ItemChip; items: ReturnType<typeof useItems> }) {
  if (items.error) {
    return <Banner tone="danger" title="The items could not be read." action={<Button size="sm" onClick={() => void items.refresh()}>Try again</Button>}>{items.error}</Banner>
  }
  const said = itemChips(run).find((c) => c.key === chip)?.count
  // The table's own height (40 px of names, 49 px a line, 420 px at most and a line under it): the window does not jump when the items arrive.
  if (!items.rows) return <Skeleton height={Math.min(420, 40 + 49 * Math.max(1, said ?? 4)) + 28} />
  const total = said ?? items.rows.length
  if (items.rows.length === 0) {
    const words = chip !== 'all' ? 'No item has this status.' : isRunning(run) ? 'No item has run yet.' : 'This run kept no record of its items.'
    return <p className={s.reason}>{words}</p>
  }
  return (
    <div>
      <DataGrid ariaLabel="Items of this run" columns={ITEM_COLUMNS} rows={items.rows} rowKey={(i) => i.id} maxHeight={420} />
      <div className={s.tableMore}>
        {itemsShownWords(items.rows.length, Math.max(total, items.rows.length))}
        {items.rows.length >= ITEMS_READ && total > items.rows.length ? ` · the first ${ITEMS_READ.toLocaleString('en-GB')} are listed here` : ''}
      </div>
    </div>
  )
}

type RetryLine = RetryPreview['sampleItems'][number]
type ItemLine = NonNullable<ReturnType<typeof useItems>['rows']>[number]

const ROLLBACK_COLUMNS: Array<Column<RollbackPreview['items'][number]>> = [
  { key: 'sku', label: 'SKU', width: 190, render: (i) => <span className={s.mono}>{i.sku ?? '—'}</span> },
  { key: 'product', label: 'Product', render: (i) => i.name ?? '—' },
  { key: 'change', label: 'Now → New', width: 200, render: (i) => <ChangeValue compact hideLabels changes={[{ label: i.field, from: shown(i.now), to: shown(i.new) }]} /> },
]

const RETRY_COLUMNS: Array<Column<RetryLine>> = [
  { key: 'sku', label: 'SKU', width: 190, render: (i) => <span className={s.mono}>{i.sku ?? '—'}</span> },
  { key: 'product', label: 'Product', render: (i) => i.name ?? '—' },
  {
    key: 'change', label: 'Now → New', width: 220, render: (i) => (i.status === 'skipped'
      ? <span className={s.reason}>{i.reason ?? 'Skipped'}</span>
      : <ChangeValue compact hideLabels changes={[{ label: 'Value', from: shown(i.currentValue), to: shown(i.newValue) }]} />),
  },
]

const ITEM_COLUMNS: Array<Column<ItemLine>> = [
  {
    key: 'sku', label: 'SKU', width: 200, render: (i) => (
      <span className={s.stack}>
        <span className={s.mono}>{i.sku ?? '—'}</span>
        <span className={s.sub}>{i.channelLabel ?? 'Shared product'}</span>
      </span>
    ),
  },
  { key: 'status', label: 'Status', width: 110, render: (i) => { const st = itemStatus(i.status); return <Pill tone={st.tone}>{st.words}</Pill> } },
  {
    key: 'change', label: 'Before → after', width: 230, render: (i) => {
      const changes = itemChanges(i)
      return changes.length ? <ChangeValue compact changes={changes.map((c) => ({ label: c.field, from: shown(c.from), to: shown(c.to) }))} /> : '—'
    },
  },
  {
    key: 'message', label: 'Message', render: (i) => (i.errorMessage
      ? <span className={itemMessageKind(i.status) === 'reason' ? s.reason : s.error}>{itemMessageKind(i.status) === 'reason' && <span className="nds-vh">Reason: </span>}{i.errorMessage}</span>
      : <span className={s.reason}>—</span>),
  },
  { key: 'took', label: 'Took', width: 70, numeric: true, render: (i) => itemTook(i.durationMs) },
]
