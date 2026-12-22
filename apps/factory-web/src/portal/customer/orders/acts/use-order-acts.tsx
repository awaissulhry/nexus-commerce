'use client'

import { useRef, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { useT } from '../../../../lib/i18n/provider'
import { useUndo } from '../../../../lib/undo/use-undo'
import { usePortalApi, usePortalFrame } from '../../../shell/frame'
import { bringBack, createDraft, discardDraft, draftAgain, holdDiscards, reorderInto } from '../../neworder/api'
import { markUrgency, undoUrgency, type ProductionList, type ProductionRow } from '../../production/api'
import { markReviewOf, reviewAsks, undoLineOf } from '../../production/bulk/model'
import { withdrawAskBatch } from '../../production/bulk/api'
import { useBulk } from '../../production/bulk/useBulk'
import { markedNotice, markRefusal, undoRefusal } from '../../production/model'
import { useReportProblem } from '../../production/problem/useReportProblem'
import { ReportProblemDialog } from '../../production/problem/view/ReportProblemDialog'
import { AskManyReview } from '../../production/view/AskManyReview'
import { BulkReview } from '../../production/view/BulkReview'
import { useProductionPageWords } from '../../production/words'
import { useOffline } from '../hooks'
import { NS as ORDERS_NS } from '../model'
import { LEFT, orderActsOf, type ActId, type ActPerson, type ActTarget, type OrderAct } from './model'

export const ACTS_NS = 'portal-order-acts'

/**
 * The acts on an order, for every place that shows one (a card, a row, the ticked rows, its own page): which there are now (`actsOf`), and
 * what a press does (`run`). An act that can be taken back is done at once with an Undo at the foot of the page; one that needs a word or a
 * day opens its one window (`windows`: draw it once on the page). Everything is written by the server's own commands.
 */
export interface OrderActs {
  readonly actsOf: (target: ActTarget) => OrderAct[]
  readonly run: (id: ActId, target: ActTarget) => void
  /** The acts on ticked orders: how many of them each takes, and the press. */
  readonly many: {
    readonly sooner: { readonly count: (ids: readonly string[]) => number; readonly run: (ids: readonly string[]) => void }
    readonly wait: { readonly count: (ids: readonly string[]) => number; readonly run: (ids: readonly string[]) => void }
    readonly files: { readonly count: (ids: readonly string[]) => number; readonly run: (ids: readonly string[]) => void }
  }
  readonly removeDrafts: (ids: readonly string[]) => void
  readonly windows: ReactNode
}

export function useOrderActs(host: {
  /** The orders in production as the server says them now; null: not read, or not this person's to see. */
  readonly read: ProductionList | null
  /** How the page names an order ("Your order 14"). */
  readonly nameOf: (id: string) => string
  readonly draftVersionOf: (id: string) => number | null
  readonly onChanged: () => void
  readonly onSend: (ids: readonly string[]) => void
  readonly onTakeBack: (id: string) => void
}): OrderActs {
  const frame = usePortalFrame()
  const api = usePortalApi()
  const router = useRouter()
  const offline = useOffline()
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const t = useT(ACTS_NS)
  const words = useProductionPageWords()
  const tOrders = useT(ORDERS_NS)
  const { locale } = words
  const tp = words.t
  const may = (permission: string): boolean => frame.me.permissions.includes(permission)
  const { preview } = frame.me
  const held = preview ? tp('held.preview') : offline ? tp('held.offline') : null
  const busy = useRef(new Set<string>())

  const problem = useReportProblem({
    api,
    locale,
    t: tp,
    writers: words,
    facts: { preview, offline, mayWrite: may('portal.comment'), seesFiles: may('portal.customerDocuments.view'), seesMessages: may('threads.read') },
    onSent: () => host.onChanged(),
  })
  const bulk = useBulk({
    api,
    read: host.read,
    locale,
    t: tp,
    facts: {
      urgencyOn: host.read?.urgencyOn === true,
      mayMark: may('portal.production.urgency'),
      mayAsk: may('portal.salesOrders.ask'),
      mayReport: may('portal.comment'),
      mayFiles: may('portal.customerDocuments.view'),
      preview,
      offline,
      mayApprove: false, // a yes is given in the answers' own window
      mayAnswer: false,
    },
    onChanged: host.onChanged,
    onNotice: (notice) => toast(notice.words, notice.tone),
    onReport: (orders) => problem.open(orders),
    prefix: frame.prefix,
    tOrders,
    day: words.day,
    money: (minor, currency) => words.money(minor, currency),
  })

  const person: ActPerson = {
    mayMark: may('portal.production.urgency'),
    mayAsk: may('portal.salesOrders.ask'),
    mayWrite: may('portal.comment'),
    mayOrder: may('portal.orderRequests.manage'),
    mayDraft: may('portal.orderDrafts.edit'),
    mayChat: may('threads.read') || may('portal.comment'),
    urgencyOn: host.read?.urgencyOn === true,
    readsWork: host.read !== null,
    asks: bulk.askKinds ?? null,
    held,
  }
  const rowsOf = (ids: readonly string[]): ProductionRow[] => (host.read?.items ?? []).filter((row) => ids.includes(row.id))

  /** One press at a time for one order: a second press while the first is on its way does nothing. */
  const once = async (key: string, work: () => Promise<void>): Promise<void> => {
    if (busy.current.has(key)) return
    busy.current.add(key)
    try {
      await work()
    } finally {
      busy.current.delete(key)
    }
  }
  const failed = (error: unknown): void => toast(isApiError(error) && error.message ? markRefusal(error, tp).words : t('said.failed'), 'danger')

  // ---- sooner, and not urgent any more ---------------------------------------------------------------------------------------------
  const mark = (rows: readonly ProductionRow[], urgency: 'URGENT' | 'REGULAR') =>
    once(`mark:${rows.map((row) => row.id).join()}`, async () => {
      try {
        const answer = await markUrgency(api, { orderIds: rows.map((row) => row.id), urgency })
        const one = rows[0]!
        const notice = markedNotice(answer, one, locale, tp)
        const { batchId } = answer
        const done = answer.results.filter((result) => result.done).length
        if (batchId && done > 0) {
          const message = urgency === 'REGULAR' ? t('said.regular', { name: host.nameOf(one.id) }) : rows.length > 1 ? t('said.soonerMany', { count: done }) : t('said.sooner', { name: host.nameOf(one.id) })
          doneWithUndo({ message, undone: t('said.undone'), undo: async (key) => void (await undoUrgency(api, batchId, key)), refusal: (error) => undoRefusal(error, tp), onAnswer: host.onChanged })
        } else if (answer.askBatchId) {
          // It became an ask meanwhile (another order took the last place): the factory answers it, and it can be taken back too.
          const asked = answer.askBatchId
          doneWithUndo({ message: notice.words, undo: async (key) => { toast(undoLineOf(null, await withdrawAskBatch(api, asked, key), tp), 'neutral'); return 'said' }, onAnswer: host.onChanged })
        } else toast(notice.words, notice.tone)
      } catch (error) {
        failed(error)
      }
      host.onChanged()
    })
  const sooner = (ids: readonly string[]) => {
    const rows = rowsOf(ids)
    if (rows.length === 0) return
    const review = markReviewOf(rows, 'URGENT', host.read?.urgentUse ?? null, { mayAsk: person.mayAsk }, locale, tp)
    // Every one can be marked now: it is, with an Undo. One the factory must answer (or that cannot): the window says which, and takes the day.
    if (review.send.length === rows.length && !reviewAsks(review)) void mark(rows, 'URGENT')
    else bulk.actions.onAction('URGENT', ids)
  }

  // ---- order again, change a refused one and send it again ------------------------------------------------------------------------
  const openDraft = (id: string, from?: string) => router.push(`${frame.prefix}/orders/new?draft=${encodeURIComponent(id)}${from ? `&again=${encodeURIComponent(from)}` : ''}`)
  const again = (orderId: string) =>
    once(`again:${orderId}`, async () => {
      toast(t('said.making'), 'neutral')
      let draft: { readonly id: string; readonly version: number } | null = null
      try {
        const made = await createDraft(api, { source: 'REORDER' })
        draft = made.request
        const answer = await reorderInto(api, made.request.id, { version: made.request.version, orderId })
        const left = answer.skipped.length
        toast(left > 0 ? t('said.againLeft', { count: left }) : t('said.again'), left > 0 ? 'warning' : 'success')
        openDraft(made.request.id)
      } catch (error) {
        // Nothing of it can be made today: the empty draft goes, and the page says why.
        if (draft) await discardDraft(api, draft.id, draft.version).catch(() => undefined)
        failed(error)
      }
    })
  const sendAgain = (requestId: string) =>
    once(`again:${requestId}`, async () => {
      try {
        const made = await draftAgain(api, requestId)
        toast(made.filesLeft > 0 ? t('said.againFiles', { count: made.filesLeft }) : t('said.again'), made.filesLeft > 0 ? 'warning' : 'success')
        openDraft(made.request.id, requestId)
      } catch (error) {
        failed(error)
      }
    })

  // ---- a draft deleted, with an Undo ------------------------------------------------------------------------------------------------
  const removeDrafts = (ids: readonly string[]) =>
    void once(`delete:${ids.join()}`, async () => {
      const items = ids.flatMap((id) => {
        const version = host.draftVersionOf(id)
        return version === null ? [] : [{ id, version }]
      })
      if (items.length === 0) return
      try {
        const answer = await holdDiscards(api, items, newIdempotencyKey())
        const gone = answer.results.filter((result) => result.ok).map((result) => result.id)
        const no = answer.results.find((result) => !result.ok)
        if (gone.length > 0)
          doneWithUndo({
            message: t('said.deleted', { count: gone.length }),
            undone: t('said.broughtBack'),
            undo: async (key) => {
              const back = await bringBack(api, gone, key)
              const late = back.results.find((result) => !result.ok)
              if (!late) return 'undone'
              toast(late.words?.[locale === 'it' ? 'it' : 'en'] ?? t('said.failed'), 'danger')
              return 'said'
            },
            onAnswer: host.onChanged,
          })
        if (no) toast(no.words?.[locale === 'it' ? 'it' : 'en'] ?? t('said.failed'), 'danger')
      } catch (error) {
        failed(error)
      }
      host.onChanged()
    })

  const run = (id: ActId, target: ActTarget) => {
    const order = `${frame.prefix}/orders/${encodeURIComponent(target.id)}`
    switch (id) {
      case 'SOONER':
        if (person.urgencyOn && person.mayMark && target.row) sooner([target.id])
        else router.push(`${order}?ask=RUSH`)
        return
      case 'NOT_URGENT':
        if (target.row) void mark([target.row], 'REGULAR')
        return
      case 'WAIT':
        return target.row ? bulk.actions.onAction('ASK_HOLD', [target.id]) : router.push(`${order}?ask=HOLD`)
      case 'GO_ON':
        return bulk.actions.onAction('ASK_RESUME', [target.id])
      case 'WRONG':
        // In production it is a problem of the work; after it left, a complaint with this order filled in.
        if (target.row || !LEFT.includes(target.life)) problem.open([{ id: target.id, name: host.nameOf(target.id) }])
        else router.push(`${order}?wrong=1`)
        return
      case 'CHANGE':
        return router.push(`${order}?tab=lines`)
      case 'CHAT':
        return frame.ask({ type: target.kind === 'ORDER' ? 'SalesOrder' : 'PortalOrderRequest', id: target.id, label: host.nameOf(target.id) })
      case 'AGAIN':
        return void again(target.id)
      case 'SEND':
        return host.onSend([target.id])
      case 'TAKE_BACK':
        return host.onTakeBack(target.id)
      case 'SEND_AGAIN':
        return void sendAgain(target.id)
      case 'DELETE':
        return removeDrafts([target.id])
    }
  }

  const takes = (id: 'URGENT' | 'ASK_HOLD' | 'FILES') => (ids: readonly string[]): number => {
    const rows = rowsOf(ids)
    if (rows.length === 0 || bulk.heldOf(id, rows.map((row) => row.id)) !== null) return 0
    if (id === 'URGENT') return rows.filter((row) => row.urgency !== null && row.urgency.code !== 'URGENT').length
    if (id === 'ASK_HOLD') return rows.filter((row) => !row.marks.onHold && !row.marks.paused).length
    return rows.length
  }

  return {
    actsOf: (target) => orderActsOf(target, person),
    run,
    many: {
      sooner: { count: takes('URGENT'), run: (ids) => sooner(rowsOf(ids).filter((row) => row.urgency !== null && row.urgency.code !== 'URGENT').map((row) => row.id)) },
      wait: { count: takes('ASK_HOLD'), run: (ids) => bulk.actions.onAction('ASK_HOLD', rowsOf(ids).filter((row) => !row.marks.onHold && !row.marks.paused).map((row) => row.id)) },
      files: { count: takes('FILES'), run: (ids) => bulk.actions.onAction('FILES', rowsOf(ids).map((row) => row.id)) },
    },
    removeDrafts,
    windows: (
      <>
        {bulk.review ? <BulkReview model={bulk.review} actions={bulk.actions.review} /> : null}
        {bulk.ask ? <AskManyReview model={bulk.ask} actions={bulk.actions.ask} /> : null}
        {problem.model ? <ReportProblemDialog model={problem.model} actions={problem.actions} /> : null}
      </>
    ),
  }
}
