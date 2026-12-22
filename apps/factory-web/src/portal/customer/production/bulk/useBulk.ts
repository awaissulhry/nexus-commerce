'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { DEFAULT_TIME_ZONE } from '../../../../lib/i18n/format'
import type { Locale } from '../../../../lib/i18n/locales'
import { saveBytes } from '../../orders/hooks'
import { downloadProduction, markUrgency, saveUrgentOrder, undoUrgency, type ProductionList, type ProductionRow, type UndoAnswer, type UrgencyAnswer } from '../api'
import { rowName, type Notice } from '../model'
import type { ProblemOrder } from '../problem/model'
import type { BulkReviewActions, BulkReviewModel } from '../view/BulkReview'
import { downloadFilesZip, withdrawAskBatch, type WithdrawAnswer } from './api'
// ---- F-PR-23b: Approve N and Ask N
import type { AskManyReviewActions, AskManyReviewModel } from '../view/AskManyReview'
import type { BulkApproveActions, BulkApproveDialogModel } from '../../waiting/view/BulkApproveDialog'
import { useApproveMany } from './useApproveMany'
import { useAskMany } from './useAskMany'
import type { BulkAskKind } from './api'
// ---- end F-PR-23b
import {
  askKindOfAction,
  bulkBarOf,
  doneLineOf,
  markReviewOf,
  outcomeOf,
  pickedRowsOf,
  problemOrdersOfRows,
  refusedOutcomeOf,
  reviewAsks,
  reviewHeldOf,
  reviewLeadOf,
  reviewSaveOf,
  reviewTitleOf,
  topReviewOf,
  undoLineOf,
  undoProblemOf,
  zipNameOf,
  zipProblemOf,
  type BulkActionId,
  type BulkFacts,
  type BulkOutcome,
  type Review,
  type ReviewKind,
  type RowResult,
} from './model'

/**
 * The windows and files of the acts on orders in production, for one order or for the ticked ones (the board's card, a row, the band over
 * the list): the review before Send of Mark urgent · Mark regular · Move to top (one command with one Idempotency-Key kept while the same
 * thing is sent again: a retry after a lost answer is the same request), the result per row, Undo (the urgency batch put back; what a Mark
 * urgent asked of us withdrawn), the asks and the approvals of many, Report a problem, Download files (one zip) and Export (the server's
 * file of these rows). The caller says which orders; at most 50.
 */

type Translate = (key: string, params?: Readonly<Record<string, string | number>>) => string

export interface BulkSetup {
  readonly api: ApiClient
  readonly read: ProductionList | null
  readonly locale: Locale
  readonly t: Translate
  readonly facts: Omit<BulkFacts, 'busy'>
  /** The list is read again (after a send, an Undo, a refusal that moved it). */
  readonly onChanged: () => void
  /** A window closed with its work done: the ticks may go. */
  readonly onDone?: () => void
  /** A notice under the band (a file made or not). */
  readonly onNotice: (notice: Notice) => void
  /** Opens THE Report a problem dialog (F-PR-24) with these orders named. */
  readonly onReport: (orders: ProblemOrder[]) => void
  // ---- F-PR-23b
  /** The portal's address prefix (`/p/<party>`). */
  readonly prefix: string
  /** The order page's words (`portal-orders`): an ask's verdicts and impact, as F-PR-13 says them. */
  readonly tOrders: Translate
  readonly day: (iso: string) => string
  readonly money: (minor: number, currency: string) => string
  // ---- end F-PR-23b
}

interface ReviewState {
  readonly kind: ReviewKind
  /** The ids picked when the review opened. */
  readonly ids: readonly string[]
  readonly needBy: string
  readonly phase: 'ready' | 'saving' | 'done'
  /** The review as sent: the rows do not move under their results while the list is read again. */
  readonly sent: Review | null
  readonly outcome: BulkOutcome | null
  readonly problem: string | null
  readonly undo: 'idle' | 'busy' | 'done'
  /** After an Undo: what it did, or why it did not (the Done line). */
  readonly undoLine: string | null
}

/** Today in the site's zone (`YYYY-MM-DD`): the earliest need-by date, and the zip's day. */
const todayInZone = (): string => new Intl.DateTimeFormat('en-CA', { timeZone: DEFAULT_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())

/** One key per thing sent on one channel: the same body again (a retry) is the same request; anything else a new one. */
function useKeySlot(): { readonly keyFor: (body: unknown) => string; readonly reset: () => void } {
  const slot = useRef<{ body: string; key: string } | null>(null)
  return useMemo(
    () => ({
      keyFor: (body: unknown) => {
        const text = JSON.stringify(body)
        if (slot.current?.body !== text) slot.current = { body: text, key: newIdempotencyKey() }
        return slot.current.key
      },
      reset: () => {
        slot.current = null
      },
    }),
    [],
  )
}

export interface BulkActions {
  readonly onAction: (id: BulkActionId, ids: readonly string[]) => void
  readonly review: BulkReviewActions
  readonly approve: BulkApproveActions // F-PR-23b
  readonly ask: AskManyReviewActions // F-PR-23b
}

export function useBulk(setup: BulkSetup): {
  /** Why the act cannot be done with these orders now, in words; null: it can. */
  readonly heldOf: (id: BulkActionId, ids: readonly string[]) => string | null
  /** The asks this customer may send (null: being read; undefined: this person asks nothing). */
  readonly askKinds: readonly BulkAskKind[] | null | undefined
  readonly review: BulkReviewModel | null
  readonly approve: BulkApproveDialogModel | null
  readonly ask: AskManyReviewModel | null
  readonly actions: BulkActions
} {
  const { api, read, locale, t, facts, onChanged, onNotice, onReport, prefix, tOrders, day, money } = setup
  const rows = useMemo(() => read?.items ?? [], [read])
  const [state, setState] = useState<ReviewState | null>(null)
  const [filing, setFiling] = useState(false)
  const [exporting, setExporting] = useState(false)
  const send = useKeySlot()
  const undoKey = useKeySlot()
  const withdrawKey = useKeySlot()

  // ---- F-PR-23b: Approve N (the approvals waiting on the picked orders) and Ask N (one request per order, one batch)
  const names = useMemo(() => new Map(rows.map((row) => [row.id, rowName(row, locale, t)])), [rows, locale, t])
  const approve = useApproveMany({ api, locale, t, prefix, facts: { preview: facts.preview, offline: facts.offline, mayAnswer: facts.mayAnswer ?? false }, nameOf: (id) => names.get(id) ?? null, onChanged, onDone: () => setup.onDone?.() })
  const ask = useAskMany({ api, locale, t, tOrders, day, money, facts: { preview: facts.preview, offline: facts.offline }, onChanged, onDone: () => setup.onDone?.() })
  // The asks the customer's limits open: read once, from one of its orders.
  const first = rows[0]?.id ?? null
  const readKinds = ask.readKinds
  useEffect(() => {
    if (facts.mayAsk && first) readKinds(first)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [facts.mayAsk, first])
  // ---- end F-PR-23b

  const busy = state?.phase === 'saving' || filing || exporting || approve.busy || ask.busy
  const allFacts: BulkFacts = { ...facts, busy, askKinds: facts.mayAsk ? (ask.kinds === undefined ? null : ask.kinds) : undefined }

  // ── the review: computed from the list as it is while it waits for Send; as sent afterwards ─────────────────────────────
  const live = useMemo((): Review | null => {
    if (!state || state.phase !== 'ready') return null
    const inReview = pickedRowsOf(rows, state.ids)
    return state.kind === 'TOP' ? topReviewOf(inReview, rows, locale, t) : markReviewOf(inReview, state.kind, read?.urgentUse ?? null, facts, locale, t)
  }, [state, rows, read, facts, locale, t])
  const shown = state?.phase === 'ready' ? live : (state?.sent ?? null)

  const openReview = (kind: ReviewKind, picked: readonly ProductionRow[]) => {
    if (picked.length === 0) return
    send.reset()
    setState({ kind, ids: picked.map((row) => row.id), needBy: '', phase: 'ready', sent: null, outcome: null, problem: null, undo: 'idle', undoLine: null })
  }

  const save = async () => {
    if (!state || state.phase !== 'ready' || !live || !read) return
    if (reviewHeldOf(live, allFacts, t)) return
    const review = live
    setState({ ...state, phase: 'saving', sent: review, problem: null })
    try {
      let answer: UrgencyAnswer
      if (review.kind === 'TOP') {
        const body = { orderIds: review.order ?? [], asOf: read.asOf }
        answer = await saveUrgentOrder(api, body, send.keyFor(body))
      } else {
        const body = { orderIds: [...review.send], urgency: review.kind, ...(reviewAsks(review) && state.needBy ? { requestedDate: state.needBy } : {}) }
        answer = await markUrgency(api, body, send.keyFor(body))
      }
      send.reset()
      const outcome = outcomeOf(review, answer, locale, t)
      setState((current) => (current ? { ...current, phase: 'done', outcome } : current))
      onChanged()
    } catch (error) {
      const refused = refusedOutcomeOf(review, error, t)
      if (refused.outcome) {
        send.reset()
        const outcome = refused.outcome
        setState((current) => (current ? { ...current, phase: 'done', outcome } : current))
        onChanged()
      } else {
        // Not sent (or no answer): the review stays; Send tries again with the same key (nothing is done twice).
        setState((current) => (current ? { ...current, phase: 'ready', sent: null, problem: refused.problem } : current))
      }
    }
  }

  const undo = async () => {
    const targets = state?.outcome?.undo
    if (!state || state.phase !== 'done' || !targets || state.undo !== 'idle') return
    setState({ ...state, undo: 'busy' })
    let urgency: UndoAnswer | null = null
    let asks: WithdrawAnswer | null = null
    let problem: string | null = null
    if (targets.batchId) {
      const body = { undo: targets.batchId }
      try {
        urgency = await undoUrgency(api, targets.batchId, undoKey.keyFor(body))
      } catch (error) {
        problem = undoProblemOf(error, t)
      }
    }
    if (targets.askBatchId) {
      const body = { withdraw: targets.askBatchId }
      try {
        asks = await withdrawAskBatch(api, targets.askBatchId, withdrawKey.keyFor(body))
      } catch (error) {
        problem = problem ?? undoProblemOf(error, t)
      }
    }
    const any = urgency !== null || asks !== null
    if (any) {
      undoKey.reset()
      withdrawKey.reset()
    }
    setState((current) => {
      if (!current || !current.outcome) return current
      // Nothing put back: Undo stays offered, with why.
      if (!any) return { ...current, undo: 'idle', undoLine: problem }
      const results: Record<string, RowResult> = {}
      for (const [id, result] of Object.entries(current.outcome.results)) results[id] = result.ok ? { ok: true, words: t('bulk.result.undone'), tone: 'neutral' } : result
      const line = [undoLineOf(urgency, asks, t), problem].filter((part): part is string => !!part).join(' ')
      return { ...current, undo: 'done', undoLine: line, outcome: { ...current.outcome, results, undo: null } }
    })
    if (any) onChanged()
  }

  const close = () => {
    if (!state || state.phase === 'saving' || state.undo === 'busy') return
    const finished = state.phase === 'done'
    setState(null)
    if (finished) setup.onDone?.()
  }

  // ── More ▾ ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
  const files = async (picked: readonly ProductionRow[]) => {
    if (filing || picked.length === 0) return
    setFiling(true)
    try {
      const bytes = await downloadFilesZip(api, picked.map((row) => row.id))
      saveBytes(zipNameOf(todayInZone(), t), bytes, 'application/zip')
      onNotice({ tone: 'success', words: t('bulk.filesDone', { count: picked.length }) })
    } catch (error) {
      onNotice({ tone: 'warning', words: zipProblemOf(error, t) })
    } finally {
      setFiling(false)
    }
  }

  const exportPicked = async (picked: readonly ProductionRow[]) => {
    if (exporting || picked.length === 0) return
    setExporting(true)
    try {
      const file = await downloadProduction(api, { chip: null, q: null, locale: locale === 'it' ? 'it' : 'en', orderIds: picked.map((row) => row.id) })
      saveBytes(file.fileName ?? `${t('list.fileName')}.csv`, file.bytes, file.contentType)
    } catch {
      onNotice({ tone: 'warning', words: t('notice.exportFailed') })
    } finally {
      setExporting(false)
    }
  }

  const actionOf = (id: BulkActionId, picked: readonly ProductionRow[]) => {
    const bar = bulkBarOf(picked, rows.length, allFacts, t)
    return [...bar.actions, ...(bar.ask ?? []), ...bar.more].find((entry) => entry.id === id) ?? null
  }
  const heldOf = (id: BulkActionId, ids: readonly string[]): string | null => {
    const action = actionOf(id, pickedRowsOf(rows, ids))
    return action ? action.held : t('held.role')
  }
  const onAction = (id: BulkActionId, ids: readonly string[]) => {
    const picked = pickedRowsOf(rows, ids)
    const action = actionOf(id, picked)
    if (!action || action.held) return
    switch (id) {
      case 'URGENT':
      case 'REGULAR':
      case 'TOP':
        openReview(id, picked)
        return
      case 'REPORT':
        onReport(problemOrdersOfRows(picked, locale, t))
        return
      case 'FILES':
        void files(picked)
        return
      case 'EXPORT':
        void exportPicked(picked)
        return
      // F-PR-23b
      case 'APPROVE':
        approve.open(picked.map((row) => row.id))
        return
      case 'ASK_HOLD':
      case 'ASK_CANCEL':
      case 'ASK_RESUME': {
        const kind = askKindOfAction(id)
        if (kind) ask.open(kind, picked)
        return
      }
    }
  }

  const outcome = state?.outcome ?? null
  const review: BulkReviewModel | null =
    state && shown
      ? {
          title: reviewTitleOf(shown, t),
          lead: reviewLeadOf(shown, read?.urgentUse ?? null, t),
          rows: shown.rows,
          needBy: shown.kind === 'URGENT' && reviewAsks(shown) ? { value: state.needBy, min: todayInZone() } : null,
          phase: state.phase,
          results: outcome?.results ?? null,
          doneLine: outcome ? (state.undoLine ? { line: state.undoLine, tone: state.undo === 'done' ? 'success' : 'warning' } : doneLineOf(outcome, t)) : null,
          save: reviewSaveOf(shown, t),
          held: state.phase === 'ready' ? reviewHeldOf(shown, allFacts, t) : null,
          problem: state.phase === 'done' ? null : state.problem,
          undo: state.phase === 'done' && outcome?.undo && state.undo !== 'done' ? { busy: state.undo === 'busy' } : null,
        }
      : null

  return {
    heldOf,
    askKinds: facts.mayAsk ? ask.kinds ?? null : undefined,
    review,
    approve: approve.model,
    ask: ask.model,
    actions: {
      approve: approve.actions,
      ask: ask.actions,
      onAction,
      review: {
        onNeedBy: (day) => setState((current) => (current && current.phase === 'ready' ? { ...current, needBy: day } : current)),
        onSave: () => void save(),
        onUndo: () => void undo(),
        onClose: close,
      },
    },
  }
}
