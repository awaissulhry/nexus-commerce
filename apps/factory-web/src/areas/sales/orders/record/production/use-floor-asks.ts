'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { newIdempotencyKey, type ApiClient } from '../../../../../lib/api/client'
import { readProblem, writeProblem } from '../../model'
import { PART_LOADING, type OrderRecordModel, type Part } from '../record-model'
import { answerProblemOf, askCustomerAnswerSchema, customerAnswerSchema, floorAsksSchema, withAsk, withoutAsk, type FloorAnswering, type FloorAsk, type FloorAsksActions, type FloorAsksModel } from './floor-asks'
import { ANSWER_MAX } from './floor-asks' // owr-s2-f3 (row 5): the worker's one line, at most the call's own note
import { peopleChanged } from '../../../../../lib/chat-panel/profile/bus'
import { answerAsk } from '../../../../home/design-desk/api' // owr-s2-f3 (row 5): the design desk's ONE "Done — tell the worker" call

/**
 * owr-s2-9w G1 (walk 88) — the floor's asks of the order, the container's part (OrderRecord.tsx mounts it; a view never imports it):
 *
 *   GET  /sales/orders/:orderId/floor-asks                         read while Production shows, again when the page says so
 *   POST …/floor-asks/:callId/ask-customer {}                      "Ask the customer": the row turns "With the customer" (its answer)
 *   POST …/floor-asks/:callId/customer-answer { answer }           "Give the answer to the floor": the ask is done, its row goes
 *
 * The server's contract: apps/factory-api/src/modules/sales/orders/walk-gaps-contract.ts. A re-read keeps what is drawn until it
 * answers; a failed re-read keeps the last answer, a failed first read says so (Try again). A refused step says why in the page's words
 * (the notice; in the window while it is open: what was typed stays) and the asks are read again. Another order: nothing is kept.
 */

const path = (orderId: string) => `/sales/orders/${encodeURIComponent(orderId)}/floor-asks`

export const listFloorAsks = (api: ApiClient, orderId: string, signal?: AbortSignal) => api.get(path(orderId), { schema: floorAsksSchema, signal })
export const askFloorCustomer = (api: ApiClient, orderId: string, callId: string) =>
  api.post(`${path(orderId)}/${encodeURIComponent(callId)}/ask-customer`, { body: {}, schema: askCustomerAnswerSchema, idempotencyKey: newIdempotencyKey() })
export const giveFloorAnswer = (api: ApiClient, orderId: string, callId: string, answer: string) =>
  api.post(`${path(orderId)}/${encodeURIComponent(callId)}/customer-answer`, { body: { answer }, schema: customerAnswerSchema, idempotencyKey: newIdempotencyKey() })

/** Puts one designer on the order (the office's own act, orders.manage): from then on the floor's questions reach them. */
export const giveOrderToDesigner = (api: ApiClient, orderId: string, userId: string) => api.post('/sales/orders/designer', { body: { orderIds: [orderId], userId }, idempotencyKey: newIdempotencyKey() })

export function useFloorAsks(input: {
  readonly api: ApiClient
  readonly orderId: string | null
  readonly enabled: boolean
  readonly setNotice: (notice: OrderRecordModel['notice']) => void
  /** A question was answered or given to a designer: what waits on the order moved. */
  readonly onMoved?: () => void
}): { readonly model: FloorAsksModel | null; readonly actions: FloorAsksActions; readonly again: () => void } {
  const { api, orderId, enabled, setNotice } = input
  const moved = useRef(input.onMoved)
  moved.current = input.onMoved
  const [asks, setAsks] = useState<Part<readonly FloorAsk[]> | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [answering, setAnswering] = useState<FloorAnswering | null>(null)
  const [done, setDone] = useState<FloorAnswering | null>(null) // owr-s2-f3 (row 5)
  const turn = useRef(0)
  const read = useCallback(() => {
    if (!orderId || !enabled) return
    const mine = ++turn.current
    setAsks((known) => known ?? PART_LOADING)
    listFloorAsks(api, orderId)
      .then((answer) => mine === turn.current && setAsks({ value: answer.asks, problem: null }))
      .catch((error: unknown) => mine === turn.current && setAsks((known) => (known?.value ? known : { value: null, problem: readProblem(error) })))
  }, [api, orderId, enabled])
  useEffect(() => {
    turn.current++
    setAsks(null)
    setBusy(null)
    setAnswering(null)
    setDone(null)
  }, [orderId])
  useEffect(() => read(), [read])

  const askCustomer = (callId: string) => {
    if (!orderId || busy) return
    setBusy(callId)
    setNotice(null)
    askFloorCustomer(api, orderId, callId)
      .then((answer) => {
        turn.current++
        setAsks((known) => (known?.value ? { value: withAsk(known.value, answer.ask), problem: null } : known))
        setNotice({ tone: 'success', words: { key: 'productionTab.floorAsks.asked' } })
      })
      .catch((error: unknown) => {
        setNotice({ tone: 'danger', words: writeProblem(error) })
        read()
      })
      .finally(() => setBusy(null))
  }

  const send = () => {
    const open = answering
    if (!orderId || !open || open.sending) return
    const problem = answerProblemOf(open.text)
    if (problem) return setAnswering({ ...open, problem: { key: `productionTab.floorAsks.answer.${problem}` } })
    setAnswering({ ...open, sending: true, problem: null })
    giveFloorAnswer(api, orderId, open.ask.callId, open.text.trim())
      .then(() => {
        turn.current++
        setAsks((known) => (known?.value ? { value: withoutAsk(known.value, open.ask.callId), problem: null } : known))
        setAnswering(null)
        setNotice({ tone: 'success', words: { key: 'productionTab.floorAsks.answered' } })
      })
      .catch((error: unknown) => {
        setAnswering((now) => (now && now.ask.callId === open.ask.callId ? { ...now, sending: false, problem: writeProblem(error) } : now))
        read()
      })
  }

  // owr-s2-f3 (row 5; P rec.js:507 `faskDone`): "Done — tell the worker" — the design desk's own answer (answerAsk: the call is solved
  // ANSWERED, the line is what the worker reads); the ask leaves the list, a refusal stays in the window (what was typed stays).
  const sendDone = () => {
    const open = done
    if (!orderId || !open || open.sending) return
    if (open.text.trim().length > ANSWER_MAX) return setDone({ ...open, problem: { key: 'productionTab.floorAsks.answer.long' } })
    setDone({ ...open, sending: true, problem: null })
    answerAsk(api, open.ask.callId, open.text)
      .then(() => {
        turn.current++
        setAsks((known) => (known?.value ? { value: withoutAsk(known.value, open.ask.callId), problem: null } : known))
        setDone(null)
        setNotice({ tone: 'success', words: { key: 'productionTab.floorAsks.answered' } })
        moved.current?.()
      })
      .catch((error: unknown) => {
        setDone((now) => (now && now.ask.callId === open.ask.callId ? { ...now, sending: false, problem: writeProblem(error) } : now))
        read()
      })
  }

  const giveDesigner = (person: { readonly id: string; readonly name: string }) => {
    if (!orderId || busy) return
    setBusy(person.id)
    setNotice(null)
    giveOrderToDesigner(api, orderId, person.id)
      .then(() => {
        setNotice({ tone: 'success', words: { key: 'productionTab.floorAsks.given', params: { name: person.name } } })
        moved.current?.()
        peopleChanged({ recordType: 'SalesOrder', recordId: orderId })
      })
      .catch((error: unknown) => setNotice({ tone: 'danger', words: writeProblem(error) }))
      .finally(() => {
        setBusy(null)
        read()
      })
  }

  const actions: FloorAsksActions = {
    onAskCustomer: askCustomer,
    onGiveDesigner: giveDesigner,
    onAnswerOpen: (callId) => {
      const ask = asks?.value?.find((entry) => entry.callId === callId)
      if (ask) setAnswering({ ask, text: '', sending: false, problem: null })
    },
    onAnswerText: (text) => setAnswering((now) => (now ? { ...now, text, problem: null } : now)),
    onAnswerSend: send,
    onAnswerClose: () => setAnswering((now) => (now?.sending ? now : null)),
    onRetry: read,
    // ---- owr-s2-f3 (row 5) ----
    onDoneOpen: (callId) => {
      const ask = asks?.value?.find((entry) => entry.callId === callId)
      if (ask) setDone({ ask, text: '', sending: false, problem: null })
    },
    onDoneText: (text) => setDone((now) => (now ? { ...now, text, problem: null } : now)),
    onDoneSend: sendDone,
    onDoneClose: () => setDone((now) => (now?.sending ? now : null)),
  }
  // owr-s2-f3 (N3): read on Overview, Changes and Production; once read the answer stays while another tab shows (the Changes count and
  // the waiting list keep ONE number on every tab) — until the order changes.
  return { model: asks ? { asks, busy, answering, done } : null, actions, again: read }
}
