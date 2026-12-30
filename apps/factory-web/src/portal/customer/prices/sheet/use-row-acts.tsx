'use client'

import { useMemo, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { isApiError } from '../../../../lib/api/errors'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { afterSend, joinedNoteOf, reviewDraftOf, sendResultsOf, type ReviewDraft } from '../../../../lib/order-draft/review-send'
import { ReviewSendWindow } from '../../../../lib/order-draft/view/ReviewSendWindow'
import type { InPlaceAct } from '../../../../lib/prices-sheet/model'
import type { PriceOrder } from '../../../../lib/prices-sheet/schema'
import { pictureReader } from '../../../../lib/record-picture/api'
import { usePortalApi, usePortalFrame } from '../../../shell/frame'
import { changeHeader, fetchDraft, sendDraft, takeTodaysPrices, withdrawSent } from '../../neworder/api'
import { useOffline } from '../../orders/hooks'
import { SHEET_NS } from '../../orders/sheet/view/SheetParts'
import { portalOrderHref } from './model'

/**
 * owr-s4-f7 (finish audit PORTAL H11; prototype sheet.js:91-92 + core.js:715, :721) — the Prices sheet's act column acts IN PLACE, with
 * EXACTLY the mechanics of S2's portal Orders sheet (OrdersPage.tsx `openReview` / `sendReviewed` / `withdrawOne` / the `?ask=CANCEL`
 * door; the lead, 2026-12-03: both sheets act the same, S2's file unchanged):
 *   Send…          "Review and send" for that draft (its version, lines and list prices read first), then Send (the note joins the draft's
 *                  own message first) — the shared ReviewSendWindow.
 *   × Withdraw     asks first ("Withdraw “…”? …": an act that cannot be undone asks first — kept, named), then withdraws the sent order
 *                  (kept under "Withdrawn").
 *   × Ask to cancel  the order's Ask window at Cancel (its page, `?ask=CANCEL`), as S2's sheet.
 * Its words are S2's (`portal-ordering` ordersSheet.*, `order-draft`): the page loads those namespaces. `reload` reads the prices again.
 */
export function usePricesRowActs(reload: () => void): { readonly onRowAct: (order: PriceOrder, act: InPlaceAct) => void; readonly parts: ReactNode } {
  const api = usePortalApi()
  const frame = usePortalFrame()
  const router = useRouter()
  const ts = useT(SHEET_NS)
  const locale = useLocale()
  const offline = useOffline()
  const pictures = useMemo(() => pictureReader(api), [api])
  const mayOrder = frame.me.permissions.includes('portal.orderRequests.manage') && !frame.me.preview
  const [review, setReview] = useState<{ drafts: ReviewDraft[]; currency: string; busy: boolean; note: string; results: ReturnType<typeof sendResultsOf> | null; refused?: unknown; pricesRefused?: unknown } | null>(null)
  const [askWithdraw, setAskWithdraw] = useState<PriceOrder | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const heldOffline = offline ? ts('held.offline') : null
  const titleOf = (order: Pick<PriceOrder, 'subject'>) => order.subject.trim() || ts('ordersSheet.noSubject')
  /** A refusal in S2's sheet's words, by its kind (never the API's sentence). */
  const refusalWords = (error: unknown): string => {
    const kind = isApiError(error) ? error.kind : null
    return kind === 'conflict' ? ts('ordersSheet.refusedConflict') : kind === 'forbidden' ? ts('ordersSheet.refusedAccess') : ts('ordersSheet.failed')
  }

  const openReview = async (order: PriceOrder) => {
    setReview({ drafts: [], currency: 'EUR', busy: true, note: '', results: null })
    try {
      const record = await fetchDraft(api, order.id)
      setReview({ drafts: [reviewDraftOf(record, titleOf(order))], currency: record.request.currency, busy: false, note: '', results: null })
    } catch (error) {
      setReview(null)
      setNotice(refusalWords(error))
    }
  }
  const sendReviewed = async () => {
    if (!review || review.busy) return
    const draft = review.drafts[0]
    if (!draft) return
    setReview({ ...review, busy: true, refused: null, pricesRefused: null })
    try {
      const note = joinedNoteOf(draft.note, review.note)
      const version = note === null ? draft.version : (await changeHeader(api, draft.id, { version: draft.version, note }, newIdempotencyKey())).request.version
      await sendDraft(api, draft.id, version, newIdempotencyKey())
      setReview(null)
      setNotice(`${ts('ordersSheet.sentOne', { title: draft.title })} ${ts('ordersSheet.sentBody')}`)
      frame.refreshTasks()
      reload()
    } catch (error) {
      // Why is said in the window, beside what it is now.
      const now = afterSend(draft, review.note, await fetchDraft(api, draft.id).catch(() => null), locale)
      if (now.gone) {
        setReview(null)
        if (now.sent) setNotice(`${ts('ordersSheet.sentOne', { title: draft.title })} ${ts('ordersSheet.sentBody')}`)
        reload()
      } else setReview((shown) => (shown ? { ...shown, busy: false, refused: error, note: now.note, drafts: [now.draft] } : shown))
    }
  }
  /** A price changed since it was shown: today's are taken here, and the order can be sent. */
  const takePrices = async (draft: ReviewDraft) => {
    setReview((now) => (now ? { ...now, busy: true, refused: null, pricesRefused: null } : now))
    try {
      const record = await takeTodaysPrices(api, draft.id, draft.version)
      setReview((now) => (now ? { ...now, busy: false, drafts: [{ ...draft, ...reviewDraftOf(record, draft.title, locale) }] } : now))
    } catch (error) {
      // A colleague may have changed it: read again, or every next press would be refused as well.
      const fresh = afterSend(draft, '', await fetchDraft(api, draft.id).catch(() => null), locale)
      setReview((now) => (now && !fresh.gone ? { ...now, busy: false, pricesRefused: error, drafts: [fresh.draft] } : null))
      if (fresh.sent) setNotice(`${ts('ordersSheet.sentOne', { title: draft.title })} ${ts('ordersSheet.sentBody')}`)
      if (fresh.gone) reload()
    }
  }
  const withdrawOne = async (order: PriceOrder) => {
    setBusy(true)
    try {
      const record = await fetchDraft(api, order.id)
      await withdrawSent(api, order.id, record.request.version, newIdempotencyKey())
      setNotice(ts('ordersSheet.withdrawnOne'))
      frame.refreshTasks()
    } catch (error) {
      setNotice(refusalWords(error))
    } finally {
      setBusy(false)
      reload()
    }
  }

  const onRowAct = (order: PriceOrder, act: InPlaceAct) => {
    if (act === 'send') void openReview(order)
    else if (act === 'withdraw') setAskWithdraw(order)
    else router.push(`${portalOrderHref(frame.prefix, order)}?ask=CANCEL`)
  }

  const parts = (
    <>
      {askWithdraw ? (
        <Banner
          tone="warning"
          title={ts('ordersSheet.withdrawOne', { title: titleOf(askWithdraw) })}
          action={
            <span className="fw-pos-acts">
              <Button size="sm" onClick={() => setAskWithdraw(null)}>
                {ts('ordersSheet.cancel')}
              </Button>
              <Button
                size="sm"
                variant="danger"
                heldReason={heldOffline ?? (busy ? ts('ordersSheet.busy') : null)}
                onClick={() => {
                  const order = askWithdraw
                  setAskWithdraw(null)
                  void withdrawOne(order)
                }}
              >
                {ts('ordersSheet.withdraw')}
              </Button>
            </span>
          }
        />
      ) : null}
      {notice ? (
        <Banner
          tone="info"
          title={notice}
          action={
            <button type="button" className="fw-pos-chip" onClick={() => setNotice(null)}>
              {ts('ordersSheet.ok')}
            </button>
          }
        />
      ) : null}
      {review ? (
        <ReviewSendWindow
          model={{
            open: true,
            drafts: review.drafts,
            currency: review.currency,
            note: review.note,
            noteDoor: true,
            held: review.busy && review.drafts.length === 0 ? ts('ordersSheet.busy') : mayOrder ? heldOffline : ts('ordersSheet.sendNotYours'),
            busy: review.busy,
            results: review.results,
            refused: review.refused,
            pricesRefused: review.pricesRefused,
            pictures: { read: pictures, source: 'customerRequest' },
          }}
          actions={{ onClose: () => setReview((now) => (now?.busy ? now : null)), onNote: (text) => setReview((now) => (now ? { ...now, note: text } : now)), onSend: () => void sendReviewed(), onTakePrices: (one) => void takePrices(one), onOpenDraft: (one) => router.push(`${frame.prefix}/orders/requests/${one.id}`) }}
        />
      ) : null}
    </>
  )
  return { onRowAct, parts }
}
