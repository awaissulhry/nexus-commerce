'use client'

import { Check, Shirt } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Skeleton } from '@nexus/ui/primitives'
import { WindowShell } from '../../../../../lib/window-shell/view/WindowShell' // owb-of-lm10: THE window frame
import { productRowsOf } from '../../../../../lib/order-draft/model'
import type { DraftRecord } from '../../../../../lib/order-draft/schema'
import { useDraftWords } from '../../../../../lib/order-draft/words'
import { ConfirmLines, whyWords, type StyleChoice } from '../../confirm-row/view/ConfirmLines' // Session 2 PR 4: the ONE part that asks a line
import { useFlowWords } from '../../record/flow-words'
import { requestTitleOf } from '../request-title' // owr-s2-39a step 1: the ONE title (no first line's style as the subject)
import { confirmHeldOf, confirmNeedsOf, confirmLinesSaidOf, hasMadeToMeasure, openDetailsOf, promiseSaidOf, textOrderOf } from '../confirm-model'
import { openCount, questionsShown } from '../questions'
import type { ConfirmActions, ConfirmOrderLines, ConfirmState } from '../use-confirm-order'
import { RecordPicture } from '../../../../../lib/record-picture/view/RecordPicture' // owr-s2-4 step 5 (O13)
import type { ReadPictures } from '../../../../../lib/record-picture/cache'
// owr-s2-4 step 5 (M-2): the draft parts' own look comes with the window — opened from Incoming or the sheet (no draft page loaded) its
// two days stood one under the other and its open details had a bullet dot.
import '../../../../../lib/order-draft/order-draft.css'
import './office-draft.css'
import type { Ahead } from '../look-api'
import { AheadList } from './AheadList'
import { ConfirmDays, ConfirmQuestions } from './ConfirmQuestions'
import { NewAddresses } from './NewAddresses'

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
  /** The reader may make quotes of this customer (absent: as before, the server says no). */
  readonly mayQuote?: boolean
  /** What stands in the way, all of it; `prefix` for its links. */
  readonly ahead?: readonly Ahead[]
  readonly prefix?: string
}

/**
 * owb-of5 step 4 (design plan § 5g, § 5zl A) — THE Confirm window, one for the band, the orders sheet, Incoming and Today: the day we promise
 * beside the day the customer wants, every question the server would ask with its answer where it stands (view/ConfirmQuestions), the lines with
 * what the order still needs (confirm-row: a product or a new one, its colour, its pieces; an order that came as text: the customer's text over
 * them). No second window: what comes up only with the press joins the questions here. Draws its model; fetches nothing (the hook reads and sends).
 */
export function ConfirmOrderWindowView({ model, actions, door }: { model: ConfirmWindowModel; actions?: ConfirmActions; /** The page's own button that opens it: the window may have opened by itself. */ door?: () => HTMLElement | null }) {
  const { t, locale } = useDraftWords()
  const f = useFlowWords()
  const { record, confirm, lines } = model
  const quote = confirm.as === 'QUOTE'
  const textOrder = textOrderOf(record.request)
  const rows = productRowsOf(record.request, locale)
  // PR-3 (B8): a day problem is said at the field and on the act once the person typed a day or pressed the act; the window opens without red.
  const promiseSaid = promiseSaidOf(confirm, model.today)
  const held = lines.ready ? confirmHeldOf(lines.asks, lines.entries, lines.facts) : null
  const needs = lines.ready ? confirmNeedsOf(lines.asks, lines.entries, lines.facts) : []
  const stillOpen = openDetailsOf(record.request.stillOpen, rows, t)
  const why = confirm.why ?? []
  const wanted = record.request.requestedDate ?? null
  const questions = questionsShown(confirm.look, confirm.answers, confirm.sizes)
  const open = openCount(confirm.sizes, questions, confirm.answers, confirm.choices)
  const said = lines.ready ? confirmLinesSaidOf(record, lines.asks, false, t, locale) : []
  // A whole line asks nothing: only the lines that still ask something, or were refused, or whose price this reader types, are drawn.
  const asking = said.filter((line) => lines.entries.lines[line.ask.id]?.open || record.seesPrices || why.some((entry) => entry.lineId === line.ask.id))
  const lookHeld = (locale === 'it' ? confirm.look?.heldIt : null) ?? confirm.look?.held ?? null
  // The act's held words, the first that holds: who may not write, a send running, the lines not read yet, the promised day, a line's need, a question.
  const actHeld =
    model.writeHeld ??
    (confirm.busy ? t('save.saving') : null) ??
    (lines.ready ? null : f('cr.reading')) ??
    (promiseSaid ? f(promiseSaid) : null) ??
    (held ? (held.seq === 0 ? t('cf.noRows') : f('cr.held', { line: t('row.label', { seq: held.seq }), need: held.needs.map((need) => f(`cr.need.${need}`)).join(', ') }) + (held.count > 1 ? ` ${f('cr.heldMore', { count: held.count - 1 })}` : '')) : null) ??
    (confirm.look === null || confirm.reading ? f('cr.reading') : null) ??
    (open > 0 ? f('cf.toAnswer', { count: open }) : null) ??
    ((model.ahead ?? []).some((entry) => entry.stops === 'CONFIRM') ? f('ahead.held') : lookHeld) ??
    null
  return (
    <WindowShell
      open
      size="lg"
      icon={null}
      returnFocusTo={door}
      onClose={() => actions?.onClose?.()}
      title={<ConfirmHead quote={quote} recordId={record.request.id} read={model.picture?.read ?? null} subtitle={[requestTitleOf(record.request, { draft: f('owr.band.draft') }), model.customer || null, f('lm.confirm.pieces', { count: record.request.summary.pieces })].filter(Boolean).join(' · ')} />}
      closeHeld={confirm.busy ? t('save.saving') : null}
      above={confirm.addresses.length > 0 ? <NewAddresses addresses={confirm.addresses} asked={confirm.readAddress === true} /> : undefined}
      // While the button waits, the foot says why, and with a question open the words lead to it: it may stand under the edge of the window.
      more={
        !actHeld || confirm.busy || confirm.reading || !lines.ready ? (
          <span className="fw-cf-back">{f(quote ? 'cf.quoteStays' : 'cf.backLater')}</span>
        ) : held === null && open > 0 ? (
          <Button size="sm" variant="link" onClick={(event) => toFirstOpen(event.currentTarget)}>
            {actHeld}
          </Button>
        ) : (
          <span className="fw-cf-back">{actHeld}</span>
        )
      }
      act={{ words: f(quote ? 'lm.confirm.quoteAct' : 'lm.confirm.act'), icon: <Check aria-hidden />, held: actHeld, onAct: () => (quote ? actions?.onSendAsQuote?.() : actions?.onSend?.()) }}
      beside={
        !quote && hasMadeToMeasure(lines.asks) && model.mayQuote !== false ? (
          <Button variant="secondary" heldReason={model.writeHeld ?? (confirm.busy ? t('save.saving') : held ? actHeld : null)} onClick={() => actions?.onSendAsQuote?.()}>
            {f('cf.asQuote')}
          </Button>
        ) : undefined
      }
    >
      <div className="fw-od-dialog">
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
        <AheadList ahead={model.ahead ?? []} prefix={model.prefix ?? ''} offer={quote} />
        {/* The promised day, beside the day the customer wants: the customer sees it; a past or empty day is refused in words. */}
        <ConfirmDays promise={confirm.promise} noDate={confirm.noDate} wanted={wanted} usual={confirm.look?.usualDay ?? null} problem={promiseSaid ? f(promiseSaid) : null} today={model.today} onPromise={actions?.onPromise} onNoDate={actions?.onNoDate} />
        {textOrder?.text ? <p className="fw-od-cftext">{textOrder.text}</p> : null}
        {lines.ready ? (
          asking.length > 0 ? (
            <ConfirmLines model={{ lines: asking, entries: lines.entries, facts: lines.facts, unread: lines.unread, styles: model.styles, customer: model.customer ?? null, seesPrices: record.seesPrices, currency: record.request.currency, vatOnTop: confirm.look?.vatOnTop ?? null, why }} actions={actions?.lines} />
          ) : null
        ) : (
          <Skeleton height={96} />
        )}
        {/* What the lines still need, all of it and how many: the button below waits for it. */}
        {needs.length > 0 ? (
          <Banner tone="info" title={f('cr.needs', { count: needs.length })}>
            <ul className="fw-od-notes">
              {needs.slice(0, NEEDS_SHOWN).map((row) => (
                <li key={row.seq}>{f('cr.held', { line: t('row.label', { seq: row.seq }), need: row.needs.map((need) => f(`cr.need.${need}`)).join(', ') })}</li>
              ))}
              {needs.length > NEEDS_SHOWN ? <li>{f('cr.heldMore', { count: needs.length - NEEDS_SHOWN })}</li> : null}
            </ul>
          </Banner>
        ) : null}
        {lines.ready && held === null ? (
          <ConfirmQuestions model={{ look: confirm.look, sizes: confirm.sizes, choices: confirm.choices, questions, answers: confirm.answers, customer: model.customer ?? null, offer: quote, stillOpen: stillOpen.map((entry) => `${entry.label}${entry.what ? `: ${entry.what}` : ''}`) }} actions={{ onPick: actions?.onPick, onChoose: actions?.onChoose, onTick: actions?.onTick, onWords: actions?.onWords, onNumber: actions?.onNumber, onSizesMade: actions?.onSizesMade }} />
        ) : null}
        {confirm.look?.held && held === null && !(model.ahead ?? []).some((entry) => entry.stops === 'CONFIRM') ? <Banner tone="warning" title={lookHeld!} /> : null}
      </div>
    </WindowShell>
  )
}

const NEEDS_SHOWN = 6

/** The first question that has no answer yet: into sight, and the cursor on its answer. */
function toFirstOpen(from: HTMLElement): void {
  const open = from.closest('[role="dialog"]')?.querySelector<HTMLElement>('.fw-stop.is-open')
  open?.scrollIntoView({ block: 'center' })
  open?.querySelector<HTMLElement>('input:not([disabled]), button')?.focus({ preventScroll: true })
}

/** The window's head: the garment, "Confirm the order", and which order it is. */
export function ConfirmHead({ recordId, source = 'portalOrder', read, subtitle, quote = false }: { readonly quote?: boolean; readonly recordId: string; readonly source?: 'portalOrder' | 'order'; readonly read: ReadPictures | null; readonly subtitle: string }) {
  const f = useFlowWords()
  return (
    <span className="fw-cf-head">
      <span aria-hidden="true">{read ? <RecordPicture source={source} recordId={recordId} number={subtitle} size="board" read={read} /> : <Shirt size={26} />}</span>
      <span className="fw-cf-head-said">
        <span>{f(quote ? 'lm.confirm.quoteTitle' : 'lm.confirm.title')}</span>
        <small>{subtitle}</small>
      </span>
    </span>
  )
}
