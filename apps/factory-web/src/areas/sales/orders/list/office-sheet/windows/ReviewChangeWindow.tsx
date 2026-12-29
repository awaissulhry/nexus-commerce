'use client'

import { useEffect, useState } from 'react'
import type { ExtraOutcome } from '@nexus/factory-domain/order-apply/rules'
import { useOfficeApi, useOfficeSession } from '../../../../../../lib/session/context'
import { useT } from '../../../../../../lib/i18n/provider'
import type { Translate } from '../../../../../../lib/i18n/messages'
import { newIdempotencyKey } from '../../../../../../lib/api/client'
import { abilitiesOf, readProblem, writeProblem } from '../../../model'
import { applyAmendment, getOrder, previewAmendment, type Order } from '../../../api'
import { applyPricedChange } from '../../../depth/api'
import { frozenOffer, frozenProblemsOf, PRICED_EMPTY, pricedBodyOf } from '../../../depth/model'
import { askDefaultOf, bodyLinesOf, bringCustomerWords, customerQuestionOf, movedSizesOf } from '../../../record/lines-draft'
import { askRevisedOrder, askTargetOf } from '../../../record/revised-order-ask' // F-OC-201: the customer's new yes, asked on the revision
import type { LinesTabActions, ReviewState } from '../../../record/lines-tab-model'
import { ReviewSave, type ReviewLine } from '../../../record/view/lines/ReviewSave' // owr-s2-42 item 4: the order page's ONE window, the sheet its second host
import type { SheetRowRead } from '../api'
import { NS } from '../map'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides' // owr-ov-b2 (B45)
import { overrideWarningsOf } from '../../../../../../lib/window-shell/override'
import { sized } from '../../../../../../lib/size'

/**
 * owb-of3 step 3 (L2) — a typed cell of a CONFIRMED order is ONE change (a line's sizes) and opens "Review and save"; never a silent write.
 *
 * owr-s2-42 (item 4, look round 8 W-14e; prototype rec.js:392-405 leReviewModal) — the window is the order page's OWN (`ReviewSave`, the
 * Lines tab's): ONE window, two hosts. This host reads the order, stages the typed sizes, asks the preview (`POST …/amendments/preview`)
 * and keeps the window's choices (Why, the ONE tick, the words for the customer, the cut pieces' outcome, a priced change's fee); Save is
 * the Lines tab's own commands — the amendment at the order's version (or, locked by a company rule, the priced change), then the ask of
 * the customer's yes on the revision it made (`askRevisedOrder`, the Lines tab's helper) when ticked. Cancel closes (nothing saved);
 * Discard drops the typed cell (the sheet reads again). The company's freeze rules are not read here: a rule's lock is the server's
 * answer (the preview names it; a lock for good is refused on Save and said in the window).
 */
const lineNameOf = (order: Pick<Order, 'lines'>, lineId: string, t: Translate): string => {
  const line = order.lines.find((entry) => entry.id === lineId)
  const colour = line?.colourway ? `${line.colourway.code} · ${line.colourway.name}` : ''
  return line ? t('review.line', { seq: line.seq, name: [line.style?.code, colour].filter(Boolean).join(' ') }) : ''
}

/** The window's rows of a typed cell: the line's sizes that move, before and after, or the line gone when none is left. */
export function reviewLinesOf(order: Pick<Order, 'lines'>, lineId: string, sizes: Readonly<Record<string, number>>, t: Translate): ReviewLine[] {
  const line = order.lines.find((entry) => entry.id === lineId)
  const moved = line ? movedSizesOf(line, sizes) : []
  if (!line || moved.length === 0) return []
  const what = lineNameOf(order, lineId, t)
  if (!Object.values(sizes).some((pieces) => pieces > 0)) return [{ key: `${lineId}|removed`, what, field: t('review.field.removed'), before: t('review.piecesN', { count: line.quantity }), after: t(line.progress.inWorkOrders > 0 ? 'review.closesShort' : 'review.removed') }]
  const words = (of: 'before' | 'after') => moved.map((size) => `${sized(size.size)}: ${size[of]}`).join(' · ')
  return [{ key: `${lineId}|sizes`, what, field: t('review.field.sizes'), before: words('before'), after: words('after') }]
}

const REVIEW_START: ReviewState = { key: 'sheet', phase: 'reading', preview: null, problem: null, words: '', ask: null, tell: { words: '' }, extraOutcome: null, fee: '', changedMeanwhile: false }

export function ReviewChangeWindow({ row, lineId, sizes, onClose, onDone }: { row: SheetRowRead; lineId: string; sizes: Readonly<Record<string, number>>; onClose: () => void; onDone: (words: string | null, tone?: 'success' | 'warning') => void }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const can = abilitiesOf(session.permissions)
  const t = useT(NS)
  const o = useT('orders')
  const [order, setOrder] = useState<Order | null>(null)
  const [review, setReview] = useState<ReviewState>(REVIEW_START)
  const [saving, setSaving] = useState(false)
  const [tick, setTick] = useState(0) // Try again: the preview is asked again
  const sizesKey = JSON.stringify(sizes)

  useEffect(() => {
    const control = new AbortController()
    setReview((known) => ({ ...known, phase: 'reading', preview: null, problem: null }))
    void (async () => {
      try {
        const read = await getOrder(api, row.id, control.signal)
        const preview = await previewAmendment(api, row.id, { version: read.version, lines: bodyLinesOf(read, lineId, JSON.parse(sizesKey) as Record<string, number>) }, control.signal)
        if (control.signal.aborted) return
        setOrder(read)
        // Pieces already cut beyond the new figures: "Keep for this customer" pre-picked (the Lines tab's own default).
        setReview((known) => ({ ...known, phase: 'ready', preview, extraOutcome: known.extraOutcome ?? ((preview.workOrders?.extra.length ?? 0) > 0 ? ('LEFTOVER' as ExtraOutcome) : null) }))
      } catch (error) {
        if (!control.signal.aborted) setReview((known) => ({ ...known, phase: 'failed', preview: null, problem: { key: readProblem(error) } }))
      }
    })()
    return () => control.abort()
  }, [api, row.id, lineId, sizesKey, tick])

  const save = async (reason: string | undefined, question: string, override?: OverrideInput) => {
    const preview = review.preview
    if (!order || !preview || review.phase !== 'ready' || saving) return
    const frozen = preview.ok ? [] : frozenProblemsOf(preview.problems)
    // owr-ov-b2 (BLOCKS B45): locked for good and passable — the plain change, "Change anyway" with the kit's reason (never priced).
    const priced = frozen.length > 0 && preview.frozenPassable !== true && frozenOffer(frozen, null) === 'priced'
    const ask = priced ? true : (review.ask ?? askDefaultOf(preview, can.price))
    const lines = bodyLinesOf(order, lineId, sizes)
    const extra = (preview.workOrders?.extra.length ?? 0) > 0 && review.extraOutcome ? { extraOutcome: review.extraOutcome } : {}
    const idempotency = newIdempotencyKey() // one Save, one key (the Lines tab's own rule)
    setSaving(true)
    setReview((known) => ({ ...known, problem: null }))
    try {
      if (ask) await bringCustomerWords(order) // before the save: its question must have its words
      const done = priced
        ? await applyPricedChange(api, row.id, { ...pricedBodyOf({ ...PRICED_EMPTY, fee: can.price ? review.fee : '' }, { lines }, can.price), version: order.version, ...(reason ? { reason } : {}), ...extra, askCustomer: true, ...(override ? { override } : {}) /* s2-lines-tabs */ }, idempotency)
        : await applyAmendment(api, row.id, { version: order.version, lines, ...(reason ? { reason } : {}), ...extra, askCustomer: ask, ...(override ? { override } : {}) }, idempotency)
      // F-OC-201: the ask on the REVISION the save made (a priced change always); its failure never undoes the save — said, the Changes
      // tab asks again. F-OL-08: the words typed, else the default in the customer's language.
      const target = askTargetOf(done)
      let asked = true
      if (ask && target) asked = await askRevisedOrder(api, order, target, customerQuestionOf(order, question), { quotes: can.viewQuotes }).then(() => true, () => false)
      onDone(asked ? t('office.review.saved', { number: row.number ?? '' }) : o('save.askFailed', { customer: order.party?.legalName ?? '' }), asked ? 'success' : 'warning')
    } catch (error) {
      // owr-ov-b2 (BLOCKS B45): refused only by a freeze rule's lock for good — "Change anyway" asks why (the kit's window).
      const warnings = overrideWarningsOf(error)
      if (warnings) {
        setReview((known) => ({ ...known, anyway: { warnings, reason, question } }))
        setSaving(false)
        return
      }
      const words = writeProblem(error)
      // Someone saved meanwhile: the order is read again and its preview asked again; the window says so at the top.
      if (words.key === 'problem.write.moved') {
        setReview((known) => ({ ...known, changedMeanwhile: true }))
        setTick((n) => n + 1)
      } else setReview((known) => ({ ...known, problem: words }))
      setSaving(false)
    }
  }

  const actions: LinesTabActions = {
    onReviewClose: onClose,
    onDiscard: () => onDone(null), // the typed cell goes: the sheet reads its row again
    onReviewRetry: () => setTick((n) => n + 1),
    onReviewWords: (text) => setReview((known) => ({ ...known, words: text })),
    onReviewAsk: (on) => setReview((known) => ({ ...known, ask: on })),
    onReviewTell: (next) => setReview((known) => ({ ...known, tell: { ...known.tell, ...next } })),
    onReviewOutcome: (outcome) => setReview((known) => ({ ...known, extraOutcome: outcome })),
    onReviewFee: (text) => setReview((known) => ({ ...known, fee: text })),
    onSave: ({ reason, question }) => void save(reason, question),
    // owr-ov-b2 (BLOCKS B45)
    onSaveAnyway: (override) => review.anyway && void save(review.anyway.reason, review.anyway.question, override),
    onAnywayClose: () => setReview((known) => ({ ...known, anyway: null })),
  }

  // Before the order is read the SAME window stands with the row's number, no row yet, "Working out what changes…" on Save (a read that
  // failed says it, with Try again).
  const shown = order ?? readingOrderOf(row)
  const body = bodyLinesOf(shown, lineId, sizes)
  const labelOf = (index: number) => {
    const line = body[index]
    return line && 'id' in line ? lineNameOf(shown, line.id, o) : null
  }
  return <ReviewSave order={shown} subject={row.subject ?? null} rows={reviewLinesOf(shown, lineId, sizes, o)} labelOf={labelOf} review={review} seesPrices={can.price} freeze={null} saving={saving} actions={actions} />
}

/** While the order is read: its number from the sheet's row and no line yet (the window's head; nothing else of it is drawn). */
function readingOrderOf(row: SheetRowRead): Order {
  return { id: row.id, number: row.number ?? '', lines: [], party: null, currency: 'EUR', priceBasis: 'NET', vatAmount: 0 } as unknown as Order
}
