'use client'

import { useCallback, useRef, useState } from 'react'
import { newIdempotencyKey, type ApiClient } from '../../../../../lib/api/client'
import { approveTask, listRejectReasons, rejectTask } from '../../../../home/approvals/api'
import { cancelOrder, closeOrder, getCancelCheck, getOrder, markReady, type Order } from '../../api'
import { isStepUpCancelled, useStepUp } from '../../hooks'
import { readProblem, writeProblem, type OrderAbilities } from '../../model'
import { useEndUndo } from '../../record/take-back/use-end-undo'
// owr-s2-a40a44 (BLOCKS A44; the override kit): the cancel stopped only by its draft work orders → the ONE "Do it anyway…" window.
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { ExtraOutcome } from '@nexus/factory-domain/order-apply/rules'
import { overrideWarningsOf } from '../../../../../lib/window-shell/override'
import type { CancelAsked, OrderCommandActions, OrderCommandModel, WindowCommand } from './model'

/** The customer's cancel ask the Cancel window answers: who asked, their words, and the write its "Cancel order" runs. */
export interface CancelAnswer extends CancelAsked {
  readonly run: (sent: { readonly reason: string; readonly extraOutcome: ExtraOutcome | null; readonly override?: OverrideInput }) => Promise<void>
}

/**
 * F-CP-108 (customer page plan C2b, D8, K2; 10-customer-page §3.1): the row ⋯ "Next steps" door of the Orders sheet — ONE window at a
 * time. Opening reads the order once (GET /sales/orders/:id: the server's wall — an order out of reach answers 404, said neutrally),
 * Cancel order… its impact check too (GET …/cancel-check); A14's rules run on the order as read (view/OrderCommandWindow) and the order
 * page's OWN dialogs draw it. Every write is the order page's route with the order's version as read and an Idempotency-Key (the calls'
 * own; the yes: one key for the yes and its repeat after the code): Mark ready (POST …/ready {version, reason}), Close (POST …/close
 * {version, reason?}), Cancel (POST …/cancel {version, reason, confirmNumber}), the yes (POST /approvals/tasks/:id/approve | reject, the
 * task's version; a fresh code first when its rule asks one). Done: the window closes and the host puts the order where its row stands
 * (rows never jump) with a toast. Refused: the order page's words inside the dialog, what was typed stays; a moved order is read again.
 *
 * A customer's cancel ask opens the same Cancel window first (home/approvals/requests/use-request-review.ts, `CancelAnswer`): its
 * "Cancel order" then runs the ask's own Accept in place of the plain cancel, so the ask is answered, never refused by it.
 */
export function useOrderCommandDoor(
  api: ApiClient,
  input: {
    readonly can: OrderAbilities
    readonly prefix: string
    /** A command went: the order as it answered (null: the yes — the host reads the row again), and what to say. */
    readonly onDone: (done: { readonly id: string; readonly number: string; readonly command: WindowCommand | 'refuse'; readonly order: Order | null; /** The window said it itself: no second message. */ readonly quiet?: boolean }) => void
  },
): { model: OrderCommandModel | null; open: (row: { readonly id: string; readonly number: string }, command: WindowCommand, answer?: CancelAnswer) => void; actions: OrderCommandActions } {
  const [model, setModel] = useState<OrderCommandModel | null>(null)
  // The window as it is now (answers arrive later; one for an earlier window is dropped by its turn).
  const current = useRef<OrderCommandModel | null>(null)
  const turn = useRef(0)
  const stepUp = useStepUp(api)
  const onDone = useRef(input.onDone)
  onDone.current = input.onDone
  const again = useRef<() => void>(() => undefined)
  const ended = useEndUndo(useCallback(() => again.current(), []))
  // owr-s2-a40a44 (BLOCKS A44): what the cancel sent (the window's act sends the same again, with the reason).
  const answering = useRef<CancelAnswer | null>(null)
  const forGood = useRef(false) // the last cancel took pieces off work orders: nothing takes it back
  const askedCancel = useRef<{ readonly reason: string; readonly typed: string; readonly extraOutcome: ExtraOutcome | null } | null>(null)

  const update = (mine: number, change: (now: OrderCommandModel) => OrderCommandModel) => {
    const now = current.current
    if (!now || mine !== turn.current) return
    const next = change(now)
    current.current = next
    setModel(next)
  }

  const read = (mine: number, id: string, command: WindowCommand) => {
    update(mine, (now) => ({ ...now, problem: null }))
    getOrder(api, id)
      .then((order) => update(mine, (now) => ({ ...now, order, problem: null })))
      .catch((error: unknown) => update(mine, (now) => ({ ...now, order: null, problem: readProblem(error) })))
    if (command === 'cancel') readCheck(mine, id)
  }
  const readCheck = (mine: number, id: string) => {
    update(mine, (now) => ({ ...now, cancelCheck: { value: null, problem: null } }))
    getCancelCheck(api, id)
      .then((check) => update(mine, (now) => ({ ...now, cancelCheck: { value: check, problem: null } })))
      .catch((error: unknown) => update(mine, (now) => ({ ...now, cancelCheck: { value: null, problem: readProblem(error) } })))
  }

  const open = (row: { readonly id: string; readonly number: string }, command: WindowCommand, answer?: CancelAnswer) => {
    const mine = ++turn.current
    answering.current = answer ?? null
    const next: OrderCommandModel = { command, target: { id: row.id, number: row.number }, order: null, problem: null, busy: false, dialogProblem: null, cancelCheck: null, refuse: null, refuseReasons: null, stepUp: stepUp.stepUp, can: input.can, prefix: input.prefix, asked: answer ? { customer: answer.customer, words: answer.words } : null }
    current.current = next
    setModel(next)
    read(mine, row.id, command)
  }

  const close = () => {
    // A write on its way finishes first (its answer says what happened).
    if (current.current?.busy) return
    turn.current += 1
    current.current = null
    setModel(null)
  }

  /**
   * The one write of the window: busy, the answer → done (the window closes); a refusal → its words in the dialog (typed kept).
   * owr-s2-a40a44 (BLOCKS A44): `anyway` — a refusal of warnings only opens the ONE "Do it anyway…" window over the dialog instead.
   */
  const write = async (run: (order: Order) => Promise<Order | null>, command: WindowCommand | 'refuse', anyway = false) => {
    const now = current.current
    const mine = turn.current
    if (!now || !now.order || now.busy) return
    const order = now.order
    update(mine, (m) => ({ ...m, busy: true, dialogProblem: null }))
    try {
      const answered = await run(order)
      if (mine !== turn.current) return
      turn.current += 1
      current.current = null
      setModel(null)
      const over = answered !== null && (command === 'cancel' || command === 'close') ? command : null
      onDone.current({ id: order.id, number: order.number, command, order: answered, ...(over ? { quiet: true } : {}) })
      // A cancel and a close say it themselves, with Undo; after it the host reads the row again.
      if (over) {
        again.current = () => onDone.current({ id: order.id, number: order.number, command: over, order: null, quiet: true })
        ended({ kind: over === 'cancel' ? 'CANCEL' : 'CLOSE', id: order.id, number: order.number, forGood: over === 'cancel' && forGood.current })
      }
    } catch (error) {
      if (isStepUpCancelled(error)) return update(mine, (m) => ({ ...m, busy: false }))
      const warnings = anyway ? overrideWarningsOf(error) : null
      if (warnings) return update(mine, (m) => ({ ...m, busy: false, dialogProblem: null, cancelAnyway: { warnings } })) // owr-s2-a40a44 (BLOCKS A44)
      if (current.current?.cancelAnyway) update(mine, (m) => ({ ...m, cancelAnyway: null })) // owr-s2-a40a44: its words show in the dialog
      const words = writeProblem(error)
      update(mine, (m) => ({ ...m, busy: false, dialogProblem: words }))
      // The order moved on (or is gone): read again — the dialog stays with what was typed while the order still allows it.
      if (words.reload) read(mine, order.id, now.command)
    }
  }

  const cancelled = (answer: Awaited<ReturnType<typeof cancelOrder>>): Order => {
    forGood.current = answer.workOrders.applied.length > 0
    return answer.order
  }
  const taskOf = (taskId: string) => (current.current?.order?.openApprovals ?? []).find((task) => task.taskId === taskId) ?? null

  const actions: OrderCommandActions = {
    onClose: close,
    onRetry: () => {
      const now = current.current
      if (now) read(turn.current, now.target.id, now.command)
    },
    onRetryCheck: () => {
      const now = current.current
      if (now) readCheck(turn.current, now.target.id)
    },
    onConfirmedHere: ({ id, number }) => onDone.current({ id, number, command: 'confirm', order: null, quiet: true }),
    onReady: (reason) => void write((order) => markReady(api, order.id, { version: order.version, reason }), 'ready'),
    onCloseOrder: (reason) => void write((order) => closeOrder(api, order.id, { version: order.version, ...(reason ? { reason } : {}) }), 'close'),
    onCancel: (reason, typed, extraOutcome) => {
      askedCancel.current = { reason, typed, extraOutcome: extraOutcome ?? null } // owr-s2-a40a44 (BLOCKS A44)
      const answer = answering.current
      if (answer) return void write(async () => (await answer.run({ reason, extraOutcome: extraOutcome ?? null }), null), 'cancel', true)
      void write(async (order) => cancelled(await cancelOrder(api, order.id, { version: order.version, reason, confirmNumber: typed, ...(extraOutcome ? { extraOutcome } : {}) })), 'cancel', true)
    },
    // owr-s2-a40a44 (BLOCKS A44; the override kit): the window's act — the SAME cancel sent again with `override` (cancelOrder: a new
    // Idempotency-Key per send); a hard stop (`check/DRAFT_WORK_ORDER_SHARED`) or any other refusal: said in the dialog (writeProblem).
    onCancelAnyway: (override: OverrideInput) => {
      const asked = askedCancel.current
      if (!asked || !current.current?.cancelAnyway) return
      const answer = answering.current
      if (answer) return void write(async () => (await answer.run({ reason: asked.reason, extraOutcome: asked.extraOutcome, override }), null), 'cancel', true)
      void write(async (order) => cancelled(await cancelOrder(api, order.id, { version: order.version, reason: asked.reason, confirmNumber: asked.typed, ...(asked.extraOutcome ? { extraOutcome: asked.extraOutcome } : {}), override })), 'cancel')
    },
    onCancelAnywayClose: () => update(turn.current, (m) => (m.busy ? m : { ...m, cancelAnyway: null })), // owr-s2-a40a44: back to the dialog
    yes: {
      // F-OP-101's acts, as the order page's band runs them: the task's version; a fresh code first when the yes's rule asks one.
      onConfirm: (taskId) => {
        const task = taskOf(taskId)
        if (!task) return
        const key = newIdempotencyKey() // the yes and its repeat after the code: the engine answers the second from its receipt
        void write(async () => {
          if (task.requireStepUp) await stepUp.ensureFresh('approval.stepUp')
          await stepUp.guard('approval.stepUp', () => approveTask(api, { id: task.taskId, version: task.version }, null, key))
          return null
        }, 'confirm')
      },
      onRefuse: (taskId) => {
        const mine = turn.current
        if (!taskOf(taskId)) return
        update(mine, (m) => ({ ...m, refuse: { taskId }, refuseReasons: { value: null, problem: null }, dialogProblem: null }))
        listRejectReasons(api)
          .then((reasons) => update(mine, (m) => ({ ...m, refuseReasons: { value: reasons, problem: null } })))
          .catch((error: unknown) => update(mine, (m) => ({ ...m, refuseReasons: { value: null, problem: readProblem(error) } })))
      },
      onRefuseConfirm: (taskId, reasonCode, words) => {
        const task = taskOf(taskId)
        if (!task) return
        void write(async () => {
          await stepUp.guard('approval.stepUp', () => rejectTask(api, { id: task.taskId, version: task.version }, reasonCode, words))
          return null
        }, 'refuse')
      },
      onRefuseReasons: () => {
        const now = current.current
        if (now?.refuse) actions.yes?.onRefuse?.(now.refuse.taskId)
      },
    },
    onRefuseBack: () => update(turn.current, (m) => (m.busy ? m : { ...m, refuse: null, refuseReasons: null, dialogProblem: null })),
    onStepUpSubmit: (code) => void stepUp.submitStepUp(code),
    onStepUpCancel: stepUp.cancelStepUp,
  }

  // The code's dialog state is the step-up hook's own (it lives beside the window's).
  return { model: model ? { ...model, stepUp: stepUp.stepUp } : null, open, actions }
}
