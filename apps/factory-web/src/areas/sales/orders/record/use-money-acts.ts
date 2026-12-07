'use client'

import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { applyMoneyPlan, fromDdtsCandidates, getSdi, previewMoneyPlan, recordDepositPayment, sendDepositLink, sendToSdi, stopDepositPage, undoDepositPayment, type DepositLinkAnswer, type DepositReceived, type MoneyPlanBody, type Order, type SdiStatus } from '../api'
import type { useStepUp } from '../hooks'
import { readProblem } from '../model'
// B-W2a-80: the schedule card's verbs (B-W2a-F2's note): open a before-shipping step, invoice a paid step.
import { useScheduleSteps } from './schedule/use-schedule-steps'
import type { MoneyPlanState, OrderRecordActions, OrderRecordModel, Part, RecordActsBase, RecordDialog } from './record-model'
// ---- F-OM-201 / 202 ----
import { listTerms, type PaymentTerms } from '../../../finance/settings/terms/api'
import { getParty, type PartyContact } from '../../quotes/api'
import { fromDdtsHref } from '../list/sheet/overall'
import { codedRefusalOf, planRefusalOf, softLockedOf, type PlanRefusal } from './money/plan'
// ---- end F-OM-201 / 202
import { isApiError } from '../../../../lib/api/errors' // F-OM-301: a check that moved meanwhile is read again
import { acceptPriceDifference, undoPriceAcceptance } from '../price-check/api' // F-OM-301 (B-OM-020)
import { addOrderCostLine, removeOrderCostLine, setOrderMarginTarget } from '../../../finance/margins/api' // F-OM-302 (B-OM-021)
import { PRICE_ACCEPT_REFUSALS, PRICE_ACCEPT_WORDS } from '@nexus/factory-domain/sales/brand-prices/accept' // F-OM-301: the refusals' words (S3)
import { HAND_MARGIN_REFUSALS, HAND_MARGIN_WORDS } from '@nexus/factory-domain/costing/margins/hand-lines' // F-OM-302: the refusals' words (S3)

/** owr-s2-4 step 4 (O15): the take-out waits this long for an Undo before anything is sent (the design's 6 s). */
export const TAKE_OUT_WAIT_MS = 6000

export type MoneyActsModel = Pick<OrderRecordModel, 'sentLink' | 'recorded' | 'scheduleSteps' | 'moneyPlan' | 'takingOut'>
export type MoneyActsActions = Pick<OrderRecordActions, 'onSendLink' | 'onRecordPayment' | 'onSendSdi' | 'scheduleSteps' | 'onPlanPreview' | 'onPlanAct' | 'onUndoPayment' | 'onTakeOutUndo' | 'onPriceAccept' | 'onPriceUnaccept' | 'onCostLineAdd' | 'onCostLineRemove' | 'onMarginTarget' | 'onStopPage'>

/**
 * F-OP-134 (N-5): the Money tab's acts — the deposits and payments: the bank-details page, the payment (with the TD02: a fresh
 * authenticator code), the TD02's send to SDI, and the payment schedule's verbs (B-W2a-80). Mounted by the container
 * (OrderRecord.tsx), which hands what it returns to the view as plain props; a view never imports it. Each SDI state is the
 * container's read (it reads them with the order's parts); a send puts its answer in place.
 *
 * F-OM-201 / 202 (order MONEY tab): + the plan's hand windows — the act's preview (before → after, read again as it is typed; an
 * older answer: none), the act through the page's one write (a fresh code when the server asks one: the terms always), its refusal
 * in this page's words; Undo this payment…; the customer's contacts for Send the page… (parties.view); the payment terms library
 * for Change payment terms… (paymentterms.view); a SOFT-locked month's reason when the API asks it; "Invoice shipped goods…" (this
 * order's DDTs not yet invoiced: Finance's own From-DDTs window, invoices.manage).
 */
export function useMoneyActs(
  input: RecordActsBase & {
    readonly permissions: readonly string[]
    readonly sdi: Record<string, Part<SdiStatus>> | null
    readonly setSdi: Dispatch<SetStateAction<Record<string, Part<SdiStatus>> | null>>
    /** The record's step-up (a fresh authenticator code before the TD02, the SDI send and a waive). */
    readonly stepUp: Pick<ReturnType<typeof useStepUp>, 'ensureFresh' | 'guard'>
    /** A paid step was invoiced: its TD02 draft opens in Finance (the container goes there). */
    readonly onInvoiced: (invoiceId: string) => void
    /** F-OM-203: the order as read (its shipped DDTs not yet invoiced are looked up for "Invoice shipped goods…"); null: not read. */
    readonly order: Order | null
    readonly prefix: string
    /** F-OM-301 / 302: Money's own reads that a write here changes (the price check, the margin): read again after it. */
    readonly rereads?: { readonly priceCheck?: () => void; readonly margin?: () => void }
    /** F-OM-fx3 (W-11): the signed-in person's name, for the hand windows' who line ("Saved as …"). */
    readonly me?: string | null
  },
): { model: MoneyActsModel; actions: MoneyActsActions; opened: (next: RecordDialog | null) => void } {
  const { api, orderId, current, write, setNotice, load, permissions, sdi, setSdi, stepUp, onInvoiced, order, prefix, rereads, me } = input
  const { ensureFresh, guard } = stepUp
  const [sentLink, setSentLink] = useState<DepositLinkAnswer | null>(null)
  const [recorded, setRecorded] = useState<DepositReceived | null>(null)
  // ---- F-OM-201 / 202 ----
  const [preview, setPreview] = useState<MoneyPlanState['preview']>(null)
  const [refused, setRefused] = useState<PlanRefusal | null>(null)
  const [terms, setTerms] = useState<Part<PaymentTerms[]> | null>(null)
  const [contacts, setContacts] = useState<Part<PartyContact[]> | null>(null)
  const [lockAsked, setLockAsked] = useState(false)
  // gh-s1-money-tab (glitch hunt 12-07, C2): the payment whose take-out met a SOFT-locked month — its window, opened again, asks the lock's
  // reason (before, opening it reset the flag: the reason was never asked, and the only undo door could never take the payment out).
  const lockedPayment = useRef<string | null>(null)
  const [invoiceShipped, setInvoiceShipped] = useState<MoneyPlanState['invoiceShipped']>(null)
  const previewRead = useRef<AbortController | null>(null)
  // ---- owr-s2-4 step 4 (O15; prototype rec.js payTakeOut + qUndoToast): "Taking out… · Undo" for 6 s — the take-out is SENT only after
  // the 6 s; Undo sends nothing; the page left or the tab closed before: nothing is taken out (the safe side: the server has no way to
  // put a taken-out payment back, owb-of6). One take-out at a time.
  const [takingOut, setTakingOut] = useState<{ readonly paymentId: string } | null>(null)
  const takeOutTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (takeOutTimer.current) clearTimeout(takeOutTimer.current)
      takeOutTimer.current = null
    },
    [],
  )
  // ---- end owr-s2-4
  const mayInvoice = permissions.includes('invoices.manage')

  // "Invoice shipped goods…": only while the order's settlement says shipped goods wait for their invoice (and the reader drafts them).
  const waitsForInvoice = !!order && mayInvoice && order.settlement.missing.some((gap) => gap.code === 'NOT_INVOICED')
  const orderKey = order ? `${order.id}:${order.version}` : null
  useEffect(() => {
    if (!waitsForInvoice || !order) {
      setInvoiceShipped(null)
      return
    }
    const abort = new AbortController()
    fromDdtsCandidates(api, [order.id], abort.signal)
      .then((answer) => {
        const draft = answer.drafts.find((entry) => entry.orders.some((other) => other.id === order.id) && entry.body.ddtIds.length > 0) ?? null
        setInvoiceShipped(draft ? { href: fromDdtsHref(prefix, draft) } : null)
      })
      .catch(() => setInvoiceShipped(null))
    return () => abort.abort()
    // The read follows the order's id and version (a new shipment or invoice moves it), not each new object of the same read.
  }, [api, orderKey, waitsForInvoice, prefix])
  // ---- end F-OM-201 / 202

  // B-W2a-80: the schedule card's verbs (B-W2a-F2's note): open a before-shipping step, invoice a paid step.
  const scheduleSteps = useScheduleSteps({
    api,
    orderId,
    permissions,
    // gh-s1-reread (C3, C4): a waive or "Open for payment" moves the order (its version, its deposit chain): the order is read again with
    // its parts — the band and Totals stop saying "waits", the opened step's row shows its acts, the next write sends the new version.
    reload: () => void load(),
    onNotice: (words, tone) => setNotice({ tone, words }),
    onInvoiced,
    // B-W2b-16: the owner's waive asks a fresh code (the record's step-up).
    stepUp: { ensureFresh, guard },
  })

  // F-OM-302: one write for Margin's hand commands (one Idempotency-Key per try; the margin read again after it).
  const handMargin = (run: () => Promise<void>, notice: string) => {
    setRefused(null)
    void write(async () => {
      try {
        await run()
      } catch (error) {
        setRefused(codedRefusalOf(error, 'handMargin', HAND_MARGIN_REFUSALS, HAND_MARGIN_WORDS))
        throw error
      }
      rereads?.margin?.()
      return null
    }, notice)
  }

  // F-OM-202 (B-OM-017): the take-out itself — sent by O15's timer only, 6 s after the press (owr-s2-4 step 4).
  const sendTakeOut = ({ paymentId, requestId, reason, lockReason }: { readonly paymentId: string; readonly requestId: string; readonly reason: string; readonly lockReason?: string }) => {
      const key = newIdempotencyKey()
      void write(async () => {
        try {
          await undoDepositPayment(api, paymentId, { depositRequestId: requestId, reason: reason.trim(), ...(lockReason?.trim() ? { periodLockOverride: { reason: lockReason.trim() } } : {}) }, key)
        } catch (error) {
          if (softLockedOf(error)) {
            lockedPayment.current = paymentId
            setLockAsked(true)
          }
          throw error
        }
        return null
      }, 'moneyTab.notice.undone')
  }
  const actions: MoneyActsActions = {
    scheduleSteps: scheduleSteps.actions,
    onSendLink: (requestId, message, contactId) =>
      void write(
        async () => {
          setSentLink(await sendDepositLink(api, requestId, message, contactId))
          return null
        },
        null,
        true,
      ),
    onRecordPayment: (requestId, input) => {
      // One key for the write and its repeat after the code: the API answers the second from its receipt.
      const key = newIdempotencyKey()
      // F-OM-202 (P1-B1): a SOFT-locked month's reason goes with it once the window asked one.
      const body = { depositRequestId: requestId, amount: input.amount, receivedOn: input.receivedOn, externalRef: input.reference, internalNote: input.note || null, issueDepositInvoice: input.issue, ...(input.lockReason?.trim() ? { periodLockOverride: { reason: input.lockReason.trim() } } : {}) }
      void write(
        async () => {
          try {
            if (input.issue) await ensureFresh('stepUp.sentence.td02')
            setRecorded(await guard('stepUp.sentence.td02', () => recordDepositPayment(api, body, key)))
          } catch (error) {
            if (softLockedOf(error)) setLockAsked(true)
            throw error
          }
          return null
        },
        null,
        true,
      )
    },
    onSendSdi: (invoiceId) => {
      const key = newIdempotencyKey()
      void write(
        async () => {
          const before = sdi?.[invoiceId]?.value ?? (await getSdi(api, invoiceId))
          await ensureFresh('stepUp.sentence.sdi')
          const answer = await guard('stepUp.sentence.sdi', () => sendToSdi(api, invoiceId, before.version, key))
          setSdi((known) => ({ ...(known ?? {}), [invoiceId]: { value: answer, problem: null } }))
          return null
        },
        'notice.sdiSent',
      )
    },
    // ---- F-OM-201: the plan's hand windows ----
    onPlanPreview: (body: MoneyPlanBody) => {
      previewRead.current?.abort()
      const abort = new AbortController()
      previewRead.current = abort
      setPreview((known) => ({ value: known?.value ?? null, problem: null }))
      previewMoneyPlan(api, orderId, body, abort.signal)
        .then((answer) => {
          if (!abort.signal.aborted) setPreview({ value: answer, problem: null })
        })
        .catch((error: unknown) => {
          if (!abort.signal.aborted) setPreview({ value: null, problem: readProblem(error) })
        })
    },
    onPlanAct: (body: MoneyPlanBody) => {
      // One key for the act and its repeat after a fresh code (the API answers the second from its receipt).
      const key = newIdempotencyKey()
      const sentence = body.act === 'CHANGE_TERMS' ? 'moneyTab.stepUp.terms' : 'moneyTab.stepUp.plan'
      // The preview said a fresh code follows (new terms; a short deposit beyond the tolerance): ask it first, else when the server asks.
      const fresh = body.act === 'CHANGE_TERMS' || preview?.value?.preview?.needsFreshCode === true
      setRefused(null)
      void write(async () => {
        try {
          if (fresh) await ensureFresh(sentence)
          return await guard(sentence, () => applyMoneyPlan(api, orderId, body, key))
        } catch (error) {
          setRefused(planRefusalOf(error))
          throw error
        }
      }, 'moneyTab.notice.planChanged')
    },
    // ---- F-OM-202 (B-OM-017): Undo this payment… ----
    onUndoPayment: ({ paymentId, requestId, reason, lockReason }) => {
      // owr-s2-4 step 4 (O15): nothing is sent now — the take-out goes after TAKE_OUT_WAIT_MS unless Undo is pressed first.
      if (takeOutTimer.current) return
      setTakingOut({ paymentId })
      takeOutTimer.current = setTimeout(() => {
        takeOutTimer.current = null
        setTakingOut(null)
        sendTakeOut({ paymentId, requestId, reason, lockReason })
      }, TAKE_OUT_WAIT_MS)
    },
    // owr-s2-4 step 4 (O15): Undo within the 6 s — the timer stops; nothing was sent, nothing is sent.
    onTakeOutUndo: () => {
      if (takeOutTimer.current) clearTimeout(takeOutTimer.current)
      takeOutTimer.current = null
      setTakingOut(null)
    },
    // ---- F-OM-202 (B-OM-022): Stop the page — the request's live bank-details page stops working; the request stays open ----
    onStopPage: (requestId, reason) => {
      const linkId = current.current?.chain.depositRequests.find((request) => request.id === requestId)?.link?.id ?? null
      if (!linkId) return
      const key = newIdempotencyKey()
      void write(async () => {
        await stopDepositPage(api, linkId, { reason: reason.trim() }, key)
        return null
      }, 'moneyTab.notice.pageStopped')
    },
    // ---- F-OM-301 (B-OM-020): accept a price difference by hand, or undo the acceptance — then the price check is read again. A
    // refusal (409 priceAccept/<CODE>) stays in the window in the domain's words; a check that moved meanwhile (STALE) is read again.
    onPriceAccept: (body) => {
      const key = newIdempotencyKey()
      setRefused(null)
      void write(async () => {
        try {
          await acceptPriceDifference(api, orderId, body, key)
        } catch (error) {
          setRefused(codedRefusalOf(error, 'priceAccept', PRICE_ACCEPT_REFUSALS, PRICE_ACCEPT_WORDS))
          if (isApiError(error) && error.kind === 'conflict') rereads?.priceCheck?.()
          throw error
        }
        rereads?.priceCheck?.()
        return null
      }, 'moneyTab.notice.priceAccepted')
    },
    onPriceUnaccept: (reason) => {
      const key = newIdempotencyKey()
      setRefused(null)
      void write(async () => {
        try {
          await undoPriceAcceptance(api, orderId, { reason: reason.trim() }, key)
        } catch (error) {
          setRefused(codedRefusalOf(error, 'priceAccept', PRICE_ACCEPT_REFUSALS, PRICE_ACCEPT_WORDS))
          if (isApiError(error) && error.kind === 'conflict') rereads?.priceCheck?.()
          throw error
        }
        rereads?.priceCheck?.()
        return null
      }, 'moneyTab.notice.priceUnaccepted')
    },
    // ---- F-OM-302 (B-OM-021): Margin's hand controls — a cost line added, put back, the target — then the margin is read again; a
    // refusal (409 handMargin/<CODE>) stays in the window in the domain's words.
    onCostLineAdd: (body) => handMargin(() => addOrderCostLine(api, orderId, { ...body, reason: body.reason.trim() }, newIdempotencyKey()), 'moneyTab.notice.costLineAdded'),
    onCostLineRemove: (lineId, reason) => handMargin(() => removeOrderCostLine(api, orderId, lineId, { reason: reason.trim() }, newIdempotencyKey()), 'moneyTab.notice.costLineRemoved'),
    onMarginTarget: (body) => handMargin(() => setOrderMarginTarget(api, orderId, { ...body, reason: body.reason.trim() }, newIdempotencyKey()), body.targetPct === null ? 'moneyTab.notice.targetCleared' : 'moneyTab.notice.targetSet'),
  }

  return {
    model: { takingOut /* owr-s2-4 (O15) */, sentLink, recorded, scheduleSteps: scheduleSteps.model, moneyPlan: { preview, refused, terms, contacts, lockAsked, invoiceShipped, me: me ?? null /* F-OM-fx3 (W-11) */ } },
    actions,
    // A dialog opens or closes: the page sent and the payment recorded by the last one are not said again.
    // F-OM-201 / 202: nor its preview, refusal or locked month; the window that needs a list reads it as it opens.
    opened: (next) => {
      setSentLink(null)
      setRecorded(null)
      previewRead.current?.abort()
      setPreview(null)
      setRefused(null)
      setLockAsked(next?.kind === 'undoPayment' && next.paymentId === lockedPayment.current) // C2
      const value = current.current
      if (next?.kind === 'depositLink' && value && permissions.includes('parties.view')) {
        setContacts({ value: null, problem: null })
        getParty(api, value.partyId)
          .then((party) => setContacts({ value: party.contacts, problem: null }))
          .catch((error: unknown) => setContacts({ value: null, problem: readProblem(error) }))
      }
      if (next?.kind === 'moneyPlan' && next.act === 'CHANGE_TERMS' && value) {
        setTerms({ value: null, problem: null })
        listTerms(api, value.companyId, 'ACTIVE')
          .then((list) => setTerms({ value: list, problem: null }))
          .catch((error: unknown) => setTerms({ value: null, problem: readProblem(error) }))
      }
    },
  }
}
