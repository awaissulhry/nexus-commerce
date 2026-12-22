'use client'

import { CalendarDays, Check, Hourglass, Shirt } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Checkbox, Input, Skeleton } from '@nexus/ui/primitives'
import { WindowShell } from '../../../../../lib/window-shell/view/WindowShell' // owb-of-lm10: THE window frame
import { DoItAnywayWindow } from '../../../../../lib/window-shell/view/DoItAnywayWindow' // owr-s2-ov2a: the override kit's ONE window
import { formatDate } from '../../../../../lib/i18n/format'
import { draftTitleOf, productRowsOf } from '../../../../../lib/order-draft/model'
import type { DraftRecord } from '../../../../../lib/order-draft/schema'
import { useDraftWords } from '../../../../../lib/order-draft/words'
import { anywayReasonOf } from '../../confirm-row/anyway-reason'
import { ConfirmLines, whyWords, type StyleChoice } from '../../confirm-row/view/ConfirmLines' // Session 2 PR 4: the ONE part that asks a line
import { useFlowWords } from '../../record/flow-words'
import { requestTitleOf } from '../request-title' // owr-s2-39a step 1: the ONE title (no first line's style as the subject)
import { confirmAsOf, confirmHeldOf, confirmLinesSaidOf, openDetailsOf, promiseHintOf, promiseSaidOf, textOrderOf } from '../confirm-model'
import type { ConfirmActions, ConfirmOrderLines, ConfirmState } from '../use-confirm-order'
import { YellowLine } from '../../../../../lib/record-sections/YellowLine' // owb-of7 step 4
import { RecordPicture } from '../../../../../lib/record-picture/view/RecordPicture' // owr-s2-4 step 5 (O13)
import type { ReadPictures } from '../../../../../lib/record-picture/cache'
// owr-s2-4 step 5 (M-2): the draft parts' own look comes with the window — opened from Incoming or the sheet (no draft page loaded) its
// two days stood one under the other and its open details had a bullet dot.
import '../../../../../lib/order-draft/order-draft.css'
import './office-draft.css'

export interface ConfirmWindowModel {
  readonly record: DraftRecord
  readonly confirm: ConfirmState
  /** Session 2 PR 4: its lines, as the window asks them. */
  readonly lines: ConfirmOrderLines
  /** The products the customer's order may take (its own and the factory's range); null while read. */
  readonly styles: readonly StyleChoice[] | null
  /** Why nothing can be written (a reader): the window's act holds with it. */
  readonly writeHeld: string | null
  /** Today in the company's zone (YYYY-MM-DD): a promised day before it is refused. */
  readonly today: string
  /** owr-s2-4 step 5 (O13): the order's picture — the page's ONE batch read of the request's picture (absent: a design case, the shirt). */
  readonly picture?: { readonly read: ReadPictures | null } | null
  /** owr-s2-30 (look round 5, S2-16 / M-2; prototype office.js:148 `custOf(o).name · N pieces`): the customer's short name (its trade name,
   * else its legal name: the office read's `party.name`); absent or null while not read: the pieces alone. */
  readonly customer?: string | null
}

/**
 * owb-of5 step 4 (design plan § 5g, § 5zl A; prototype office.js officeModal confirm, core.js confirm) — THE Confirm window, one for the
 * band, the orders sheet and Incoming: the promised day (beside the day the customer wants; a past or empty day refused in words), the
 * open details as yellow lines (only what is NOT a stop today), the lines with what the order still needs (confirm-row: a product or a new
 * one, its colour, its pieces; an order that came as text: the customer's text over them). Draws its model; fetches nothing (the
 * container's hook reads and sends).
 */
export function ConfirmOrderWindowView({ model, actions }: { model: ConfirmWindowModel; actions?: ConfirmActions }) {
  const { t, locale } = useDraftWords()
  const f = useFlowWords()
  const { record, confirm, lines } = model
  const textOrder = textOrderOf(record.request)
  const rows = productRowsOf(record.request, locale)
  const quote = confirmAsOf(lines.asks) === 'QUOTE'
  // owr-s2-ov2a (A14): "No date yet" sends none. PR-3 (B8): said at the field and on the act once the person typed a day or pressed the act
  // (promiseSaidOf) — the window opens without red; nothing goes without a day or "No date yet" (the hook's send).
  const promiseSaid = promiseSaidOf(confirm, model.today)
  const held = lines.ready ? confirmHeldOf(lines.asks, lines.entries, lines.facts) : null
  const open = openDetailsOf(record.request.stillOpen, rows, t)
  const title = draftTitleOf(record.request, t)
  const why = confirm.why ?? []
  const wanted = record.request.requestedDate
  const promiseHint = promiseHintOf(confirm.promise, wanted)
  // The act's held words, the first that holds: who may not write, a send running, the lines not read yet, the promised day, a line's need.
  const actHeld =
    model.writeHeld ??
    (confirm.busy ? t('save.saving') : null) ??
    (lines.ready ? null : f('cr.reading')) ??
    (promiseSaid ? f(promiseSaid) : null) ??
    (held ? (held.seq === 0 ? t('cf.noRows') : f('cr.held', { line: t('row.label', { seq: held.seq }), need: held.needs.map((need) => f(`cr.need.${need}`)).join(', ') })) : null)
  // owb-of-lm10 (LOOK MATCH; prototype office.js officeModal confirm + ui.js modalShell): THE window frame with the design's head (the
  // check in a blue tile, "Confirm the order"), the act "✓ Confirm the order" last, Cancel before it; ⌘ Enter, Escape and the phone sheet
  // (its foot stacked) are the frame's own.
  // owr-s2-ov2a (BLOCKS A12): a custom-size row — "Confirm as order" right beside the quote act (the server asks why: MTM_AS_ORDER).
  // (BLOCKS A8, A12; the override kit): a refusal of warnings only opens the ONE "Do it anyway…" window over it; its act is this
  // Confirm's own and sends the same body again with the reason.
  const anyway = confirm.anyway
  return (
    <>
      <WindowShell
        open
        size="md" /* owr-s2-4 step 5 (M-2): the design's window is 560 wide (prototype office.js officeModal confirm) */
        icon={Check}
        tone="blue"
        onClose={() => actions?.onClose?.()}
        title={quote ? t('cf.windowQuote', { title }) : f('lm.confirm.title')}
        closeHeld={confirm.busy ? t('save.saving') : null}
        act={{ words: quote ? t('cf.goQuote') : f('lm.confirm.act'), icon: <Check aria-hidden />, held: actHeld, onAct: () => actions?.onSend?.() }}
        beside={
          quote ? (
            <Button variant="secondary" heldReason={actHeld} onClick={() => actions?.onSendAsOrder?.()}>
              {f('cf.asOrder')}
            </Button>
          ) : undefined
        }
      >
        <div className="fw-od-dialog">
          <div className="fw-od-cfcard">
            {/* owr-s2-4 step 5 (O13; prototype office.js confirm card): the order's picture through the ONE batch read (the request's
                picture, as the Draft / Sent page draws it); a design case without the read keeps the shirt. */}
            <span className="fw-od-cfcard-pic" aria-hidden="true">
              {model.picture ? <RecordPicture source="portalOrder" recordId={record.request.id} number={record.request.number ?? title} size="board" read={model.picture.read} /> : <Shirt size={26} />}
            </span>
            <span className="fw-od-cfcard-said">
              {/* owr-s2-39a step 1 (look round 7 S2-16 "No-subject"; P/office.js:148): "SEED-RQ-0001 · New order", never the first line's style. */}
              <strong>{requestTitleOf(record.request, { draft: f('owr.band.draft') })}</strong>
              <span className="fw-od-quiet">{[model.customer || null, f('lm.confirm.pieces', { count: record.request.summary.pieces })].filter(Boolean).join(' · ')}</span>
            </span>
          </div>
          {confirm.failed ? (
            // Session 2 PR 4 (point 11): what is known stands at its line; here how many points, and what is about the whole order.
            <Banner tone="danger" title={why.length > 0 ? f('cr.notYet', { count: why.length }) : f(confirm.failed)}>
              {why.some((entry) => entry.lineId === null) ? (
                <ul className="fw-od-notes">
                  {why
                    .filter((entry) => entry.lineId === null)
                    .map((entry) => whyWords(entry.why, f))
                    .map((words) => (
                      <li key={words}>{words}</li>
                    ))}
                </ul>
              ) : null}
            </Banner>
          ) : null}
          {quote ? <Banner tone="info" title={t('cf.quote', { seq: lines.asks.find((ask) => ask.madeToMeasure)!.seq ?? '' })} /> : null}
          {/* The open details: yellow lines — what is still open and does NOT stop the confirm (the history keeps it). */}
          {open.length > 0 ? (
            // owb-of7 step 4: the open details are THE yellow line (lib/record-sections YellowLine). owb-of-lm10 (prototype): words only —
            // the window's ONE act confirms with them open (no second "Go on").
            <YellowLine>
              <strong>{f('cf.openTitle', { count: open.length })}</strong>
              <ul className="fw-od-notes">
                {open.map((entry) => (
                  <li key={entry.id}>
                    {/* owr-s2-27 (look round 3 S2-16; prototype v2.css .openlist li: the whole line semibold). */}
                    <Hourglass size={14} aria-hidden />{' '}
                    <strong>
                      {entry.label}
                      {entry.what ? `: ${entry.what}` : ''}
                    </strong>
                  </li>
                ))}
              </ul>
              <p className="fw-od-quiet">{f('cf.openWhy')}</p>
            </YellowLine>
          ) : null}
          {/* The promised day, beside the day the customer wants: the customer sees it; a past or empty day is refused in words. */}
          {/* owr-s2-4 step 5 (M-2): the two days side by side (one under the other on a phone), as the design. */}
          <div className="fw-od-fields fw-od-two">
            {/* owr-s2-ov2a (BLOCKS A14): "No date yet" under the day — the order goes without a promised day (promised later on the order). */}
            <div>
              <Field label={f('cf.promised')} error={promiseSaid ? f(promiseSaid) : undefined} hint={confirm.noDate ? f('cf.noDateHint') : promiseHint ? f(promiseHint) : undefined}>
                <Input type="date" value={confirm.noDate ? '' : confirm.promise} min={model.today} disabled={confirm.noDate} onChange={(event) => actions?.onPromise?.(event.target.value)} aria-invalid={promiseSaid ? true : undefined} />
              </Field>
              <Checkbox checked={confirm.noDate} onChange={(event) => actions?.onNoDate?.(event.target.checked)} label={f('cf.noDate')} />
            </div>
            <Field label={f('cf.wanted')}>
              <span className="fw-od-cfwanted">{wanted ? formatDate(`${wanted.slice(0, 10)}T12:00:00Z`, { locale }) : f('cf.wantedNone')}</span>
            </Field>
          </div>
          {/* owb-of-lm10 (prototype): the promise said once, in a blue note under the two days. */}
          {/* owr-s2-4 step 5 (M-2): the blue note says its sentence ONCE (the design's words), no bold title repeating it. */}
          {/* owr-s2-27 (look round 3 S2-16; prototype office.js:152 `.note.info`): its first sentence bold, the rest plain ("Production ›"), a
              plain box (no accent rule: fw-od-promise). owr-s2-30 (look round 5): ONE paragraph — the bold sentence inline, then the rest, in
              the page's dark text; no rule at all (order-draft.css). */}
          <Banner className="fw-od-promise" tone="info" icon={<CalendarDays size={18} aria-hidden />}>
            <b>{f('owr.confirm.promiseNoteHead')}</b> {f('owr.confirm.promiseNote')}
          </Banner>
          {textOrder?.text ? <p className="fw-od-cftext">{textOrder.text}</p> : null}
          {lines.ready ? (
            <ConfirmLines
              model={{ lines: confirmLinesSaidOf(record, lines.asks, quote, t, locale), entries: lines.entries, facts: lines.facts, unread: lines.unread, styles: model.styles, customer: model.customer ?? null, seesPrices: record.seesPrices, currency: record.request.currency, why }}
              actions={actions?.lines}
            />
          ) : (
            <Skeleton height={96} />
          )}
        </div>
      </WindowShell>
      <DoItAnywayWindow
        open={anyway !== null}
        onClose={() => actions?.onAnywayClose?.()}
        warnings={anyway?.warnings ?? []}
        reason={anywayReasonOf(anyway?.warnings ?? [], f)}
        act={{ words: anyway?.body.as === 'QUOTE' ? t('cf.goQuote') : f('lm.confirm.act'), run: (override) => actions?.onAnyway?.(override), busy: confirm.busy }}
      />
    </>
  )
}
