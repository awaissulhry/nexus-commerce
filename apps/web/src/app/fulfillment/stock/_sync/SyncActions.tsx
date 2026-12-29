'use client'

/**
 * ISR v2 ST-14 — the parts of a bulk sync action that the main page (S13) and the product sync page (S17) share, moved
 * out of SyncScreen unchanged in behaviour and words:
 *
 *   useSyncRun     one action: its confirm (or the end-time dialog), POST /sync-control/actions, the Amazon EU 409 → one
 *                  confirm and a resend with expandEuAligned, the answer read once (readAnswer); a PARTIAL or a refusal
 *                  keeps the ticks, an ok clears them. It renders the end-time and EU dialogs (`dialogs`).
 *   ProblemBanner  the page's one problem banner after an action (S13s): eBay zero refused, PARTIAL, all Inactive, offer
 *                  actions moved, too many rows, 409, failed
 *   BulkBar        the bulk bar while rows are ticked: the 7 actions with ACTION_HELP, Buffer + Apply, Push now (held:
 *                  it says where it is), Clear
 *   BufferField    the Buffer number + Apply (the phone's bottom bar uses it alone)
 */
import { useCallback, useState, type ReactNode } from 'react'
import { Send } from 'lucide-react'
import { Banner } from '@/design-system/components'
import { Button, Input } from '@/design-system/primitives'
import { useConfirm } from '@/components/ui/ConfirmProvider'
import { emitInvalidation } from '@/lib/sync/invalidation-channel'
import Link from '@/lib/workspaces/Link'
import { ConflictBanner } from '../../_ui/AreaStates'
import { Tip, TipText } from '../sync-control/SyncTip'
import { END_TIME_ACTIONS, useSyncActionDialog, type SyncActionAnswer } from '../sync-control/SyncActionDialog'
import { ACTION_HELP, BULK_ACTIONS, CONTROL_HELP, actionLabel } from '../sync-control/sync-control-shared'
import { countProblem, typedCount } from '@/lib/typed-count'
import { useEuConfirm } from './SyncDialogs'
import { OLD_PAGES, postSyncAction } from './syncApi'
import { readAnswer, type ActionAnswer, type Row } from './syncModel'
import s from './sync.module.css'

/** The bulk bar's ticks may be products and shared eBay lines, which a push names by listing: it is one tab further. */
export const PUSH_ELSEWHERE = 'Push now is on the Push health tab of this page, in a product\'s Stock window under Channels, and in the product studio Matrix.'

/** The page's problem banner after an action (S13s), one at a time. */
export type Problem = Exclude<ActionAnswer, { kind: 'ok' | 'euExpand' }>

export interface LastRun { action: string; buffer?: number; extra: Partial<SyncActionAnswer> }

/** What one action sends and asks: the body, the confirm's words, and whether Pin may take a number (shared alone). */
export interface PreparedAction {
  body: Record<string, unknown>
  title: string
  description: string
  allowQuantity?: boolean
}

export interface UseSyncRunOptions {
  /** Build the action from the ticks now; a string is a notice instead (nothing to act on). */
  prepare: (action: string, opts: { buffer?: number }) => PreparedAction | string
  /** After an ok (the ticks are cleared). */
  clearTicks: () => void
  /** After an ok or a PARTIAL: read the page again. */
  refresh: () => void
  /** The invalidation's source word. */
  source: string
  /** The page's listings: the Amazon EU confirm shows each SKU with its name and photo. */
  rows: readonly Row[]
}

export function useSyncRun({ prepare, clearTicks, refresh, source, rows }: UseSyncRunOptions) {
  const confirm = useConfirm()
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [problem, setProblem] = useState<Problem | null>(null)
  const [lastRun, setLastRun] = useState<LastRun | null>(null)
  const { dialog: endDialog, ask: askEnd } = useSyncActionDialog()
  const { dialog: euDialog, ask: askEu } = useEuConfirm(rows)

  const run = useCallback(async (action: string, opts: { buffer?: number } = {}, again?: LastRun) => {
    const prepared = prepare(action, opts)
    if (typeof prepared === 'string') { setNotice(prepared); return }
    const { body, title, description, allowQuantity = false } = prepared
    let extra: Partial<SyncActionAnswer> = again?.extra ?? {}
    if (!again) {
      if (END_TIME_ACTIONS.has(action)) {
        const answer = await askEnd({ action, title, description, allowQuantity })
        if (!answer) return
        extra = answer
      } else if (!(await confirm({ title, description, confirmLabel: 'Apply' }))) return
    }
    setBusy(action)
    setNotice(null)
    setProblem(null)
    try {
      let res = await postSyncAction({ ...body, ...extra })
      let answer = readAnswer(action, res.status, res.body)
      if (answer.kind === 'euExpand') {
        const ok = await askEu({ action, sentence: answer.sentence, preview: answer.preview, addedRows: answer.addedRows })
        if (!ok) return
        res = await postSyncAction({ ...body, ...extra, expandEuAligned: true })
        answer = readAnswer(action, res.status, res.body)
      }
      setLastRun({ action, buffer: opts.buffer, extra })
      if (answer.kind === 'ok') {
        setNotice(answer.notice)
        clearTicks()
      } else if (answer.kind === 'euExpand') {
        setProblem({ kind: 'failed', sentence: answer.sentence })
      } else {
        // PARTIAL and every refusal keep the ticks: the re-run is one click.
        setProblem(answer)
      }
      if (answer.kind === 'ok' || answer.kind === 'partial') {
        emitInvalidation({ type: 'listing.updated', meta: { source, action } })
        refresh()
      }
    } catch (e) {
      setProblem({ kind: 'failed', sentence: `${actionLabel(action)} failed: ${e instanceof Error ? e.message : String(e)}` })
    } finally {
      setBusy(null)
    }
  }, [prepare, askEnd, askEu, confirm, clearTicks, refresh, source])

  const dialogs = <>{endDialog}{euDialog}</>
  return { run, busy, notice, setNotice, problem, setProblem, lastRun, dialogs }
}

export interface ProblemBannerProps {
  problem: Problem | null
  onDismiss: () => void
  run: (action: string, opts?: { buffer?: number }, again?: LastRun) => void
  lastRun: LastRun | null
  tickCount: number
  actionHeld: string | null
  reading: boolean
  onReload: () => void
}

export function ProblemBanner({ problem, onDismiss, run, lastRun, tickCount, actionHeld, reading, onReload }: ProblemBannerProps) {
  if (!problem) return null
  switch (problem.kind) {
    case 'ebayZero':
      return <Banner tone="danger" title="Not changed — eBay would end these listings" onDismiss={onDismiss}
        action={<Button size="sm" heldReason={actionHeld} onClick={() => void run('PAUSE')}>Hold stock sync instead…</Button>}>{problem.sentence}</Banner>
    case 'partial':
      return <Banner tone="warning" title={problem.sentence} onDismiss={onDismiss}
        action={lastRun && <Button size="sm" variant="primary" heldReason={actionHeld} onClick={() => void run(lastRun.action, { buffer: lastRun.buffer }, lastRun)}>{`Run again on the same ${tickCount}`}</Button>}>
        Re-run the same action to continue (committed rows are no-ops).
      </Banner>
    case 'allInactive':
      return <Banner tone="warning" title="Every ticked listing is Inactive" onDismiss={onDismiss}
        action={<Link href={OLD_PAGES.productSheet} className="nds-cell-title-link">Open the product sheet</Link>}>{problem.sentence}</Banner>
    case 'offerMoved':
      return <Banner tone="info" title="Close / reopen offer moved" onDismiss={onDismiss}>{problem.sentence}</Banner>
    case 'tooMany':
      return <Banner tone="warning" title="Too many rows for one run" onDismiss={onDismiss}>
        One run takes at most 2 000 listings (3 000 for a product bulk). Narrow the filters, or run it in parts. ({problem.sentence})
      </Banner>
    case 'conflict':
      return <ConflictBanner sentence={problem.sentence} onReload={() => { onDismiss(); onReload() }} reading={reading} />
    default:
      return <Banner tone="danger" title={problem.sentence} onDismiss={onDismiss} />
  }
}

/** The Buffer number + Apply. */
export function BufferField({ run, actionHeld, phone }: { run: (action: string, opts?: { buffer?: number }) => void; actionHeld: string | null; phone?: boolean }) {
  const [value, setValue] = useState('')
  const buffer = typedCount(value)
  return (
    <span className={s.bufferField}>
      <TipText help={ACTION_HELP.BUFFER}>Buffer</TipText>
      <Tip help={CONTROL_HELP.bufferInput}>
        <Input size="sm" touch={phone} className={s.bufferInput} inputMode="numeric" aria-label="Buffer" placeholder="0" value={value} aria-invalid={buffer === undefined || undefined}
          onChange={(e) => setValue(e.target.value)} />
      </Tip>
      <Tip help={CONTROL_HELP.bufferApply}>
        <Button size="sm" touch={phone} heldReason={actionHeld ?? (buffer === undefined ? countProblem(value)! : buffer === null ? 'Type a number first' : null)} onClick={() => { if (typeof buffer === 'number') void run('BUFFER', { buffer }) }}>Apply</Button>
      </Tip>
    </span>
  )
}

/** One bulk action button (end-time actions read "Pin…"). */
export function bulkButtons(run: (action: string) => void, actionHeld: string | null, phone?: boolean, help?: (action: string) => string): ReactNode {
  return BULK_ACTIONS.map(([a, label]) => (
    <Tip key={a} help={help ? help(a) : ACTION_HELP[a]}>
      <Button size="sm" touch={phone} heldReason={actionHeld} onClick={() => void run(a)}>{END_TIME_ACTIONS.has(a) ? `${label}…` : label}</Button>
    </Tip>
  ))
}

export interface BulkBarProps {
  tickLine: ReactNode
  tickCount: number
  run: (action: string, opts?: { buffer?: number }) => void
  actionHeld: string | null
  onClear: () => void
  /** An action's help (the product page adds "Scoped to THIS family only."). */
  help?: (action: string) => string
}

/** The bulk bar while rows are ticked (desktop). */
export function BulkBar({ tickLine, tickCount, run, actionHeld, onClear, help }: BulkBarProps) {
  if (tickCount === 0) return null
  return (
    <div className={s.bulk} role="region" aria-label="Bulk actions">
      <span className={s.bulkLine}>{tickLine}</span>
      <div className={s.bulkButtons}>
        {bulkButtons(run, actionHeld, false, help)}
        <BufferField run={run} actionHeld={actionHeld} />
        <Button size="sm" variant="ghost" heldReason={PUSH_ELSEWHERE}><Send size={13} aria-hidden /> Push now</Button>
        <Tip help={CONTROL_HELP.clearSelection}><Button size="sm" variant="link" onClick={onClear}>Clear</Button></Tip>
      </div>
    </div>
  )
}
