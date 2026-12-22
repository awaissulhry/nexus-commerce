'use client'

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { CalendarDays, Check, CheckCircle2 } from 'lucide-react'
import { useFlowWords } from '../flow-words' // owr-s2-4 step 4 (M-46)
import './promise-window.css' // owr-s2-4 step 4 (M-46)
import { Banner, Field, KeyValue } from '@nexus/ui/components'
import { Button, Checkbox, Input, RadioCard, Select, Spinner } from '@nexus/ui/primitives'
import { DateField, Modal, Textarea } from '../../../../../lib/i18n/ds-parts'
import type { WindowWidth } from '../../../../../lib/window-shell/model' // owr-s2-24: the design's window widths (owr-b-18)
import { formatDate } from '../../../../../lib/i18n/format'
import { LinkOnce } from '../../../../../lib/link-once/LinkOnce' // gh-s1-mail-links
import { INTL_LOCALE } from '../../../../../lib/i18n/locales'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { money } from '../../../quotes/model'
import type { Order } from '../../api'
import { amountText, closeHeld, closeNeedsReason, dayInstant, linePromisesAllowed, mayIssueDepositInvoice, parseAmount, paymentProblems, promiseProblems, settlementWords, stillToPay } from '../../model'
import type { OrderRecordActions, OrderRecordModel } from '../record-model'
import { CancelDialog, CloseLinesDialog, CompareDialog, CopyQuoteDialog, ReopenLinesDialog } from './DailyDialogs'
import { SplitOrderDialog } from './SplitOrderDialog' // F-OP-111
import { RequestedDateDialog } from './RequestedDateDialog' // F-OO-144
import { OrderNoteDialog } from './OrderNoteDialog' // F-OO-210
import { CustomerRefDialog, ShipToDialog } from './OrderFactsDialogs' // F-OL-04: Order facts' Customer PO and Ship to windows
import { StageHandDialogs } from './overview/StageByHandDialog' // F-SC-W2: the stage set by hand — one dialog for Overview and Production
import { followUpOf } from '../overview/dates' // F-OO-143: the promise dialog opened by Decide… names the customer's refusal
import { customerNameOf } from '../../../../../lib/order-cells/customer-name' // owr-s2-41 step 5: the customer's short name, the ONE rule
// F-OO-142 (order overview §4.3; B-OO-009): the reason list — what the customer reads, in Italian and English; the office's own note.
import { isPromiseReasonCode, promiseReasonChoices, promiseReasonPreview } from '../../model'
import { PROMISE_DAY_PAST, promiseOddOf } from '../../model' // owr-s4-f7 (row 33): warn, don't stop
import { languageName } from '../../../../_shared/reasons/model'
import type { PaymentNotice } from '../band/api' // owr-s4-f9 (row 32)
import { noticeLineOf } from '../money/view/FlowMoney' // owr-s4-f9 (row 32): the notice in P's words

// ---- F-CP-108 (customer page plan C2b; lane agreement (a), the order lead's yes): TYPE ONLY — Mark ready, Close order (and the Cancel
// in DailyDialogs) are exported with the narrow part of the record's model and actions they read, so the Orders sheet's row mounts
// THESE dialogs in place (never a copy). The record passes its whole model and actions, as before: nothing here changes what they do.
export type CommandDialogModel = Pick<OrderRecordModel, 'busy' | 'draft' | 'can' | 'dialogProblem' | 'cancelCheck' | 'prefix' | 'cancelAnyway' /* owr-s2-a40a44 (BLOCKS A44) */>
export type CommandDialogActions = Pick<OrderRecordActions, 'onDialog' | 'onReady' | 'onClose' | 'onCancelOrder' | 'onRetryPart' | 'onCancelAnyway' | 'onCancelAnywayClose' /* owr-s2-a40a44 (BLOCKS A44) */>
// ---- end F-CP-108
// ---- F-CM-k2 (customer MONEY tab, 13-backend §4.1; the F-CP-108 way): TYPE ONLY — the money windows (Send the page…, Record a payment…,
// Send to SDI… here; Money's own in money/view/MoneyDialogs.tsx) read only these parts of the record's model and actions, so the money
// door (record/money/door) mounts THESE windows on the customer's Money tab, never a copy. The record passes its whole model and actions,
// as before: nothing here changes what they do.
export type MoneyDialogModel = Pick<OrderRecordModel, 'busy' | 'draft' | 'can' | 'dialog' | 'dialogProblem' | 'today' | 'schedule' | 'scheduleSteps' | 'settlement' | 'moneyPlan' | 'sentLink' | 'recorded' | 'margin' | 'priceCheck'>
export type MoneyDialogActions = Pick<OrderRecordActions, 'onDialog' | 'onSendLink' | 'onRecordPayment' | 'onSendSdi' | 'scheduleSteps' | 'onPlanPreview' | 'onPlanAct' | 'onUndoPayment' | 'onPriceAccept' | 'onPriceUnaccept' | 'onCostLineAdd' | 'onCostLineRemove' | 'onMarginTarget' | 'onStopPage'>
// ---- end F-CM-k2

/** owr-s2-16 (prototype rec.js:483 `maxlength="200"`): the promise window's "Why (if you want)" — the office's own note. */
export const PROMISE_WHY_MAX = 200
/** owr-s4-f7 (row 33): a past day's Why is the override kit's reason — at least 3 letters (OVERRIDE_REASON.min). */
export const PROMISE_ANYWAY_WHY_MIN = 3
/** owr-s4-f7c: promiseProblems' word for "the promise already" — on the design face it closes the window (P rec.js promiseSet). */
export const PROMISE_SAME_DAY = 'promise.problem.same'

/**
 * The order studio's dialogs: Change promise date (the order or chosen lines, the reason; the first promise never
 * changes), Mark ready (a reason; F-OO-112: only once quality released every piece), Close order (settled: a confirm; not settled:
 * what is missing and a reason), Send the bank-details page (the DEPOSIT_INFO link to the quote's contact, an optional
 * message), Record the payment (amount, day, bank reference; "Issue the deposit invoice (TD02) now" when the rule asks
 * one — a fresh authenticator code then), Send the TD02 to SDI. Esc closes; the focus returns to the opener (DS Modal);
 * ⌘↵ confirms. A refused write is said inside its dialog, what was typed stays.
 */
export function OrderDialogs({ order, model, actions }: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions }) {
  const dialog = model.dialog
  if (!dialog) return null
  // F-OP-134: the dialogs by the tab acts hook that owns them (record-model.ts BandDialog · LinesDialog · MoneyDialog · ChangesDialog).
  switch (dialog.kind) {
    // The band (use-band-acts).
    case 'promise':
      return <PromiseDialog order={order} model={model} actions={actions} />
    case 'ready':
      return <ReadyDialog order={order} model={model} actions={actions} />
    case 'close':
      return <CloseDialog order={order} model={model} actions={actions} />
    case 'openAgain':
      return <OpenAgainDialog order={order} model={model} actions={actions} />
    case 'copyQuote':
      return <CopyQuoteDialog order={order} model={model} actions={actions} />
    // Lines (use-lines-acts; F-OP-106: the amendment has no dialog — its strip is the Lines tab's).
    case 'closeLines':
      return <CloseLinesDialog order={order} model={model} actions={actions} />
    case 'reopenLines':
      return <ReopenLinesDialog order={order} model={model} actions={actions} />
    case 'cancel':
      return <CancelDialog order={order} model={model} actions={actions} />
    case 'split': // F-OP-111
      return <SplitOrderDialog order={order} model={model} actions={actions} />
    case 'requested': // F-OO-144: Next dates' "Requested by customer" — one amendment (every line as it is + the new date)
      return <RequestedDateDialog order={order} model={model} actions={actions} />
    case 'customerRef': // F-OL-04: Order facts' Customer PO — the amendment with no lines
      return <CustomerRefDialog order={order} model={model} actions={actions} />
    case 'shipTo': // F-OL-04: Order facts' Ship to (and the band's ⋯ Change ship-to…) — the address alone
      return <ShipToDialog order={order} model={model} actions={actions} />
    // Money (use-money-acts).
    case 'depositLink':
      return <LinkDialog order={order} requestId={dialog.requestId} model={model} actions={actions} />
    case 'depositPayment': {
      // owr-s4-f9 (OFFICE-ORDERS row 32): opened by a notice's "Record it…" — filled from it; once saved, the notice is answered RECORDED.
      const notice = dialog.noticeId ? (model.flow?.notices?.rows?.find((row) => row.id === dialog.noticeId && row.state === 'OPEN') ?? null) : null
      return <PaymentDialog order={order} requestId={dialog.requestId} model={model} actions={actions} notice={notice} onNoticeRecorded={notice ? () => actions?.flow?.onNotice?.(notice.id, 'RECORDED') : undefined} />
    }
    case 'sdiSend':
      return <SdiDialog order={order} invoiceId={dialog.invoiceId} model={model} actions={actions} />
    // Overview (use-overview-acts; F-OO-210: Order facts' office note — the Orders sheet's own write).
    case 'note':
      return <OrderNoteDialog order={order} model={model} actions={actions} />
    // F-SC-W2 (stage control B): the stage set by hand (use-overview-acts opens it) — Set / Change (one dialog, `pick`) and Clear… —
    // mounted ONCE here, so Overview's strip and door and Production's stage bar open the same one.
    case 'stageByHand':
    case 'stageClear':
      return <StageHandDialogs order={order} model={model} actions={actions} />
    // Changes (the container's own read).
    case 'compare':
      return <CompareDialog order={order} amendmentId={dialog.amendmentId} model={model} actions={actions} />
    default:
      return null
  }
}

/** ⌘↵ inside a dialog's form confirms it when nothing holds it. */
const confirmKeys = (held: string | null, go: () => void) => (event: KeyboardEvent) => {
  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !held) {
    event.preventDefault()
    go()
  }
}

/** owr-s2-24: `width` — one of the design's window widths on a PC (owr-b-18, lib/window-shell/model WINDOW_WIDTHS); absent: `size` as before. */
export function Frame({ title, held, go, goLabel, onClose, children, problem, size = 'md', width, tone = 'primary', done, closeLabel }: { title: string; held: string | null; go: () => void; goLabel: string; onClose: () => void; children: ReactNode; problem: ReactNode; size?: 'sm' | 'md' | 'lg' | 'xl'; width?: WindowWidth; tone?: 'primary' | 'danger'; done?: ReactNode; closeLabel?: string }) {
  const t = useT('orders')
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      size={size}
      width={width}
      footer={
        done ? (
          <>
            <span className="grow" />
            <Button size="sm" variant="primary" onClick={onClose}>
              {t('common.done')}
            </Button>
          </>
        ) : (
          <>
            <span className="grow" />
            <Button size="sm" onClick={onClose}>
              {closeLabel ?? t('common.cancel')}
            </Button>
            <Button size="sm" variant={tone} heldReason={held} onClick={go} aria-keyshortcuts="Meta+Enter Control+Enter">
              {goLabel}
            </Button>
          </>
        )
      }
    >
      <form
        className="fw-so-dialog"
        onSubmit={(event) => {
          event.preventDefault()
          if (!held && !done) go()
        }}
        onKeyDown={done ? undefined : confirmKeys(held, go)}
      >
        {problem}
        {done ?? children}
      </form>
    </Modal>
  )
}

export function DialogProblem({ model }: { model: Pick<OrderRecordModel, 'dialogProblem'> /* F-CP-108: type only */ }) {
  const t = useT('orders')
  return model.dialogProblem ? <Banner tone="danger" title={t(model.dialogProblem.key, model.dialogProblem.params)} /> : null
}

function PromiseDialog({ order, model, actions }: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions }) {
  const t = useT('orders')
  const f = useFlowWords() // owr-s2-4 step 4 (M-46)
  const locale = useLocale()
  const linesAllowed = linePromisesAllowed(order)
  // F-OL-04: a line's ⋯ "Ready-by date…" opens the dialog on that line (Chosen lines, it ticked).
  const asked = model.dialog?.kind === 'promise' ? (model.dialog.lineIds ?? null) : null
  const [scope, setScope] = useState<'order' | 'lines'>(model.draft?.scope ?? (asked && asked.length > 0 ? 'lines' : 'order'))
  const [date, setDate] = useState(model.draft?.date ?? (model.flow ? (order.promiseDate ?? '') : '')) // owr-s2-4 (M-46): the design's field starts on the promise
  // F-OO-142: why is picked from the curated reasons (the customer reads its words); the note is the office's own.
  const draftCode = model.draft?.reasonCode
  const [reasonCode, setReasonCode] = useState<string>(isPromiseReasonCode(draftCode) ? draftCode : '')
  const [note, setNote] = useState(model.draft?.reason ?? '')
  const [lineIds, setLineIds] = useState<string[]>(model.draft?.lineIds ?? (asked ? [...asked] : [])) // F-OL-04
  const [tried, setTried] = useState(false) // owr-s2-16: Save pressed with something to fix (the design's window opens calm)
  // F-PT-201 (B9): a charge line (FEE) has no date: it is never offered as a line to promise.
  const promiseLines = order.lines.filter((line) => line.kind !== 'FEE')
  // owr-s4-f7 (OFFICE-ORDERS row 33): on the design face a past day warns (it is no problem here): promiseOddOf below.
  const problems = promiseProblems({ date, reasonCode, today: model.today, current: order.promiseDate, lineIds, allLines: scope === 'order', pastWarns: !!model.flow })
  const firstProblem = problems.date ?? problems.lines ?? problems.reasonCode ?? null
  const held = model.busy ? t('held.busy') : firstProblem ? t(firstProblem) : null
  // F-OL-04: the reason is optional (none picked: the server's automatic words).
  const go = () => actions?.onPromise?.({ date, reasonCode: isPromiseReasonCode(reasonCode) ? reasonCode : null, note, lineIds: scope === 'lines' ? lineIds : null })
  const preview = promiseReasonPreview(reasonCode, order.language)
  // F-OO-143 (replaces F-OP-105): opened by Next dates' Decide… — the customer's refusal said first; the new date closes its follow-up in
  // the same command (B-OP-025: the whole order's, or with chosen lines only the refused line's). The ONE dialog: no second editor.
  const followUp = followUpOf(model.dialog)
  const promised = order.promiseDate ? formatDate(dayInstant(order.promiseDate), { locale }) : '—'
  // owr-s2-4 step 4 (M-46; prototype rec.js prodModal 'promise'): on the real page the design's window — 520 wide, the calendar tile,
  // "Change the promise" · "<number> · now <day>", New promised date | Why (if you want) side by side, one sentence, "Save the promise".
  // Kept from today's window, and why: the curated reasons as the Why (the customer reads them: free words would reach the customer
  // unchecked, F-OO-142); the chosen lines when a line's ⋯ opened it (F-OL-04); the customer's refusal first (F-OO-143). The office note
  // and the scope radios go (neither the law nor the order log needs them: the reason code and the new day are what the log keeps).
  // owr-s2-16 (BASE look B-10c + look round 2 M-46; prototype rec.js:481-485): the design's head (the shared window title: the emerald
  // calendar tile, the name and its line beside it), "Why (if you want)" a text field — the office's own note: the customer reads the
  // server's automatic words, never these (F-OO-142's wall) —, and the window opens calm: no red line, the main button solid; a press
  // with nothing to save says why under the date (a date typed says it at once).
  const touched = tried || date !== (order.promiseDate ?? '')
  // owr-s4-f7 (OFFICE-ORDERS row 33; P rec.js:425 "WARN, DON'T STOP", :484-485): a day in the past, or more than two years away, shows a
  // yellow line first; the second press ("Save it anyway") saves it. The lead's pick A: a PAST day needs the Why (3 letters or more) in
  // the same window — it goes as the kit's override reason (PROMISE_DAY_PAST); a far day is a warning of the window only.
  const odd = promiseOddOf(date, model.today)
  const [warned, setWarned] = useState<string | null>(null)
  const warnOn = odd !== null && warned === date
  const whyNeeded = warnOn && odd === 'past'
  const whyHeld = whyNeeded && note.trim().length < PROMISE_ANYWAY_WHY_MIN
  // owr-s4-f7c (the last walk; P rec.js promiseSet `to === o.promised`): the same day closes the window — nothing to save, no words.
  const sameDay = problems.date === PROMISE_SAME_DAY
  const flowGo = () => {
    if (sameDay && !problems.lines && !problems.reasonCode) return actions?.onDialog?.(null)
    if (firstProblem) return setTried(true)
    if (odd && warned !== date) return setWarned(date)
    if (whyHeld) return setTried(true)
    actions?.onPromise?.({ date, reasonCode: null, note: note.trim(), lineIds: scope === 'lines' ? lineIds : null, ...(odd === 'past' ? { override: { reason: note.trim(), codes: [PROMISE_DAY_PAST] } } : {}) })
  }
  const oddDay = odd && /^\d{4}-\d{2}-\d{2}$/.test(date) ? formatDate(dayInstant(date), { locale }) : ''
  if (model.flow) {
    return (
      <Modal
        open
        onClose={() => actions?.onDialog?.(null)}
        size="md"
        width={520} // owr-s2-24: the design's 520 (P/rec.js:482 `.modal.paymodal`) through owr-b-18's prop, not a hand-made width rule
        icon={CalendarDays}
        tone="emerald"
        title={f('owr.promise.title')}
        subtitle={f('owr.promise.sub', { number: order.number, day: order.promiseDate ? promised : f('owr.promise.notSet') })}
        footer={
          <>
            <span className="grow" />
            <Button size="sm" onClick={() => actions?.onDialog?.(null)}>
              {t('common.cancel')}
            </Button>
            <Button size="sm" variant="primary" heldReason={model.busy ? t('held.busy') : null} onClick={flowGo} aria-keyshortcuts="Meta+Enter Control+Enter">
              <Check size={14} aria-hidden /> {model.busy ? t('common.working') : warnOn ? f('owr.promise.anyway') /* owr-s4-f7 */ : f('owr.promise.save')}
            </Button>
          </>
        }
      >
        <form
          className="fw-so-dialog"
          onSubmit={(event) => {
            event.preventDefault()
            if (!model.busy) flowGo()
          }}
          onKeyDown={confirmKeys(model.busy ? t('held.busy') : null, flowGo)}
        >
          <DialogProblem model={model} />
          {followUp && <Banner tone="warning" title={t(scope === 'lines' ? 'dates.refusedDialogLines' : 'dates.refusedDialog', { customer: order.party ? customerNameOf(order.party) : '', current: promised })} />}
          {scope === 'lines' && (
            <fieldset className="fw-so-choices">
              <legend className="fw-so-legend">{t('promise.lines')}</legend>
              {promiseLines.map((line) => (
                <Checkbox
                  key={line.id}
                  checked={lineIds.includes(line.id)}
                  onChange={(event) => setLineIds((current) => (event.target.checked ? [...current, line.id] : current.filter((id) => id !== line.id)))}
                  label={`${line.style?.code ?? '—'} · ${line.colourway ? `${line.colourway.code} ${line.colourway.name}` : '—'} (${t('list.units', { count: line.quantity })})`}
                />
              ))}
              {problems.lines && <p className="fw-so-hint">{t(problems.lines)}</p>}
            </fieldset>
          )}
          <div className="fw-promise-two">
            <Field label={f('owr.promise.date')} error={touched && problems.date && !sameDay /* owr-s4-f7c: P never says it */ ? t(problems.date) : undefined}>
              {/* owr-s4-f7 (row 33): no `min` — a past day warns first (P rec.js:425), it is not hidden from the calendar. */}
              <DateField value={date} onChange={setDate} locale={INTL_LOCALE[locale]} ariaLabel={f('owr.promise.date')} />
            </Field>
            <Field label={whyNeeded ? f('owr.promise.whyNeeded') : f('owr.promise.why')} required={whyNeeded} error={tried && whyHeld ? f('owr.promise.whyHeld') : undefined}>
              {/* owr-s2-39a step 3 (look round 7 M-46; P/app.js:70 a new window focuses its first field, a date skipped): "Why" has the focus. */}
              <Input value={note} maxLength={PROMISE_WHY_MAX} placeholder={f('owr.promise.whyPh')} onChange={(event) => setNote(event.target.value)} data-autofocus="true" />
            </Field>
          </div>
          {/* owr-s4-f7 (row 33; P rec.js:484): the yellow line — its day, what follows, "save it anyway". */}
          {warnOn ? (
            <Banner tone="warning" title={f(odd === 'past' ? 'owr.promise.pastTitle' : 'owr.promise.farTitle', { day: oddDay })}>
              {f(odd === 'past' ? 'owr.promise.pastBody' : 'owr.promise.farBody')}
            </Banner>
          ) : null}
          <p className="fw-so-hint">{f('owr.promise.sees')}</p>
        </form>
      </Modal>
    )
  }
  return (
    <Frame title={t('promise.title', { number: order.number })} held={held} go={go} goLabel={model.busy ? t('common.working') : t('promise.go')} onClose={() => actions?.onDialog?.(null)} problem={<DialogProblem model={model} />}>
      {followUp && <Banner tone="warning" title={t(scope === 'lines' ? 'dates.refusedDialogLines' : 'dates.refusedDialog', { customer: order.party ? customerNameOf(order.party) : '', current: promised })} />}
      <KeyValue
        dense
        labelCase="sentence"
        items={[
          { label: t('dates.promised'), value: promised },
          { label: t('dates.firstPromised'), value: order.originalPromiseDate ? formatDate(dayInstant(order.originalPromiseDate), { locale }) : '—' },
        ]}
      />
      {linesAllowed && promiseLines.length > 1 && (
        <fieldset className="fw-so-choices">
          <legend className="fw-so-legend">{t('promise.scope')}</legend>
          <RadioCard variant="row" name="fw-so-scope" value="order" checked={scope === 'order'} selected={scope === 'order'} onChange={() => setScope('order')} title={t('promise.scopeOrder')} description={t('promise.scopeOrderHint')} />
          <RadioCard variant="row" name="fw-so-scope" value="lines" checked={scope === 'lines'} selected={scope === 'lines'} onChange={() => setScope('lines')} title={t('promise.scopeLines')} description={t('promise.scopeLinesHint')} />
        </fieldset>
      )}
      {scope === 'lines' && (
        <fieldset className="fw-so-choices">
          <legend className="fw-so-legend">{t('promise.lines')}</legend>
          {promiseLines.map((line) => (
            <Checkbox
              key={line.id}
              checked={lineIds.includes(line.id)}
              onChange={(event) => setLineIds((current) => (event.target.checked ? [...current, line.id] : current.filter((id) => id !== line.id)))}
              label={`${line.style?.code ?? '—'} · ${line.colourway ? `${line.colourway.code} ${line.colourway.name}` : '—'} (${t('list.units', { count: line.quantity })})`}
            />
          ))}
          {problems.lines && <p className="fw-so-hint">{t(problems.lines)}</p>}
        </fieldset>
      )}
      <Field label={t('promise.date')} hint={t('promise.dateHint')} error={date && problems.date ? t(problems.date) : undefined}>
        <DateField value={date} onChange={setDate} min={model.today} locale={INTL_LOCALE[locale]} ariaLabel={t('promise.date')} />
      </Field>
      {/* ---- F-OO-142: why, from the curated list (the customer reads its words, shown in Italian and English); the office's own note.
          Walk follow-up (Z01): the list says each reason in office words; the customer's own words only in "The customer reads:". ---- */}
      {/* F-OL-04: optional (ol-s1, B-OL-004) — the label says so. */}
      <Field label={`${t('promise.why')} · ${t('lineMenu.optional')}`}>
        <Select value={reasonCode} onChange={(event) => setReasonCode(event.target.value)}>
          <option value="">{t('promise.pick')}</option>
          {promiseReasonChoices(locale, (key) => t(key)).map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </Select>
      </Field>
      {preview && (
        <>
          <p className="fw-so-hint">{t('promise.customerReads')}</p>
          <KeyValue dense labelCase="sentence" items={preview.map((entry) => ({ label: languageName(entry.locale, INTL_LOCALE[locale]), value: `“${entry.words}”` }))} />
        </>
      )}
      <Field label={t('promise.note')} hint={t('promise.reasonHint')}>
        <Textarea value={note} onChange={(event) => setNote(event.target.value)} rows={3} maxLength={1000} />
      </Field>
      {/* ---- end F-OO-142 */}
      {/* F-PT-201 (B14): what really happens — the portal tells the customer; the floor is not told. */}
      <p className="fw-so-hint">{t('productionTab.promise.hint')}</p>
    </Frame>
  )
}

export /* F-CP-108 */ function ReadyDialog({ order, model, actions }: { order: Order; model: CommandDialogModel; actions?: CommandDialogActions } /* F-CP-108: type only */) {
  const t = useT('orders')
  const [reason, setReason] = useState(model.draft?.reason ?? '')
  const held = model.busy ? t('held.busy') : reason.trim() === '' ? t('ready.reasonNeeded') : null
  return (
    <Frame title={t('ready.title', { number: order.number })} held={held} go={() => actions?.onReady?.(reason.trim())} goLabel={t('ready.go')} onClose={() => actions?.onDialog?.(null)} problem={<DialogProblem model={model} />}>
      <p className="fw-so-hint">{t('ready.body')}</p>
      <Field label={t('ready.reason')}>
        <Textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={3} maxLength={1000} />
      </Field>
    </Frame>
  )
}

/** A closed order opened again: why, and what it does. */
function OpenAgainDialog({ order, model, actions }: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions }) {
  const t = useT('orders')
  const [reason, setReason] = useState(model.draft?.reason ?? '')
  const held = model.busy ? t('held.busy') : reason.trim().length < 3 ? t('openAgain.reasonNeeded') : null
  return (
    <Frame title={t('openAgain.title', { number: order.number })} held={held} go={() => actions?.onOpenAgain?.(reason.trim())} goLabel={t('openAgain.go')} onClose={() => actions?.onDialog?.(null)} problem={<DialogProblem model={model} />}>
      <p className="fw-so-hint">{t('openAgain.body')}</p>
      <Field label={t('openAgain.reason')}>
        <Textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={3} maxLength={1000} />
      </Field>
    </Frame>
  )
}

export /* F-CP-108 */ function CloseDialog({ order, model, actions }: { order: Order; model: CommandDialogModel; actions?: CommandDialogActions } /* F-CP-108: type only */) {
  const t = useT('orders')
  const needsReason = closeNeedsReason(order)
  const [reason, setReason] = useState(model.draft?.reason ?? '')
  const rightHeld = closeHeld(order, model.can)
  const held = model.busy ? t('held.busy') : rightHeld ? t(rightHeld.key) : needsReason && reason.trim() === '' ? t('close.reasonNeeded') : null
  return (
    <Frame
      title={t('close.title', { number: order.number })}
      held={held}
      go={() => actions?.onClose?.(needsReason ? reason.trim() : null)}
      goLabel={t('close.go')}
      onClose={() => actions?.onDialog?.(null)}
      problem={<DialogProblem model={model} />}
      tone={needsReason ? 'danger' : 'primary'}
    >
      {needsReason ? (
        <>
          <Banner tone="warning" title={t('close.notSettled')} />
          <ul className="fw-so-list">
            {settlementWords(order).map((key) => (
              <li key={key}>{t(key)}</li>
            ))}
          </ul>
          <Field label={t('close.reason')} hint={t('close.reasonHint')}>
            <Textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={3} maxLength={1000} />
          </Field>
        </>
      ) : (
        <p className="fw-so-hint">{t('close.settled')}</p>
      )}
      <p className="fw-so-hint">{t('close.final')}</p>
    </Frame>
  )
}

export /* F-CM-k2 */ function LinkDialog({ order, requestId, model, actions }: { order: Order; requestId: string; model: MoneyDialogModel; actions?: MoneyDialogActions } /* F-CM-k2: type only */) {
  const t = useT('orders')
  const locale = useLocale()
  const request = order.chain.depositRequests.find((entry) => entry.id === requestId)
  const [message, setMessage] = useState(model.draft?.message ?? '')
  // ---- F-OM-202 (M3-B10): the customer's contact the page goes to (active, with an e-mail; '' = the usual one) ----
  const [contactId, setContactId] = useState('')
  const contacts = model.moneyPlan?.contacts ?? null
  const reachable = (contacts?.value ?? []).filter((contact) => contact.status === 'ACTIVE' && !!contact.email)
  // ---- end F-OM-202
  const sent = model.sentLink
  const held = model.busy ? t('held.busy') : null
  if (!request) return null
  // gh-s1-mail-links (glitch hunt T1): no sending address (mail off) — the page is made, its link shown once with Copy.
  const done = sent?.linkOnce ? (
    <div className="fw-so-done" role="status">
      <span>
        {t('link.madeNoMail', { to: sent.link.to, until: formatDate(sent.link.expiresAt, { locale }) })}
        {sent.link.revokedLinkIds.length > 0 ? ` ${t('link.revoked', { count: sent.link.revokedLinkIds.length })}` : ''}
      </span>
      <LinkOnce url={sent.linkOnce.url} />
    </div>
  ) : sent ? (
    <div className="fw-so-done" role="status">
      <CheckCircle2 size={20} className="fw-so-ico is-ok" aria-hidden />
      <span>
        {t(sent.delivery === 'failed' ? 'link.sentFailed' : 'link.sentTo', { to: sent.link.to, until: formatDate(sent.link.expiresAt, { locale }) })}
        {sent.link.revokedLinkIds.length > 0 ? ` ${t('link.revoked', { count: sent.link.revokedLinkIds.length })}` : ''}
      </span>
    </div>
  ) : undefined
  return (
    <Frame title={t('link.title')} held={held} go={() => actions?.onSendLink?.(requestId, message, contactId || null)} goLabel={model.busy ? t('common.working') : t('link.go')} onClose={() => actions?.onDialog?.(null)} problem={<DialogProblem model={model} />} done={done}>
      <p className="fw-so-hint">{t('link.body')}</p>
      <KeyValue
        dense
        labelCase="sentence"
        items={[
          { label: t('link.to'), value: request.link?.to ?? t(request.quoteVersionId ? 'link.contact' : 'link.contactTyped') },
          ...(model.can.price ? [{ label: t('deposit.amount'), value: money(stillToPay(request) ?? request.amount, request.currency, locale) }] : []),
          { label: t('deposit.due'), value: formatDate(dayInstant(request.dueDate), { locale }) },
          { label: t('link.valid'), value: t('link.validValue') },
        ]}
      />
      {/* F-OM-202: pick who gets it (the customer's contacts, parties.view); without the list: the usual contact, as above. */}
      {reachable.length > 0 ? (
        <Field label={t('moneyTab.link.contact')} hint={t('moneyTab.link.contactHint')}>
          <Select value={contactId} onChange={(event) => setContactId(event.target.value)}>
            <option value="">{t('moneyTab.link.usual', { who: request.link?.to ?? t(request.quoteVersionId ? 'link.contact' : 'link.contactTyped') })}</option>
            {reachable.map((contact) => (
              <option key={contact.id} value={contact.id}>
                {t('moneyTab.link.option', { name: contact.name, email: contact.email ?? '' })}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {request.link?.state === 'LIVE' && <Banner tone="info" title={t('link.replaces')} />}
      <Field label={t('link.message')} hint={t('link.messageHint')}>
        <Textarea value={message} onChange={(event) => setMessage(event.target.value)} rows={3} maxLength={2000} />
      </Field>
    </Frame>
  )
}

export /* F-CM-k2 */ function PaymentDialog({ order, requestId, model, actions, notice = null, onNoticeRecorded }: { order: Order; requestId: string; model: MoneyDialogModel; actions?: MoneyDialogActions; /** owr-s4-f9 (row 32): the customer's "I paid" notice it records (P rec.js:701). */ notice?: PaymentNotice | null; onNoticeRecorded?: () => void } /* F-CM-k2: type only */) {
  const t = useT('orders')
  const f = useFlowWords() // owr-s4-f9
  const locale = useLocale()
  const request = order.chain.depositRequests.find((entry) => entry.id === requestId)
  const left = request ? stillToPay(request) : null
  // owr-s4-f9 (row 32): from a notice — its amount (the price grain only: the read sends it only then), its day (never after today), the
  // customer's note as the reference, how it was paid as the note; all may be changed.
  const noticeDay = notice ? (notice.paidOn.slice(0, 10) > model.today ? model.today : notice.paidOn.slice(0, 10)) : null
  const [amount, setAmount] = useState(model.draft?.amount ?? (notice?.amount !== undefined ? amountText(notice.amount, locale) : left !== null ? amountText(left, locale) : ''))
  const [receivedOn, setReceivedOn] = useState(model.draft?.receivedOn ?? noticeDay ?? model.today)
  const [reference, setReference] = useState(model.draft?.reference ?? notice?.note ?? '')
  const [note, setNote] = useState(notice?.method ?? '')
  // owr-s4-f9 (row 32): the save pressed HERE answered the notice RECORDED once it is done (never an earlier window's answer).
  const pressed = useRef(false)
  const recordedNow = model.recorded
  useEffect(() => {
    if (!recordedNow || !pressed.current || !onNoticeRecorded) return
    pressed.current = false
    onNoticeRecorded()
  }, [recordedNow, onNoticeRecorded])
  // F-OM-202 (P1-B1): the month is SOFT-locked (the API said so): why the payment goes into it anyway (3–500).
  const [lockReason, setLockReason] = useState('')
  const lockAsked = model.moneyPlan?.lockAsked ?? false
  const lockHeld = lockAsked && (lockReason.trim().length < 3 || lockReason.trim().length > 500)
  const asksInvoice = request?.fiscalDocument === 'TD02'
  const mayIssue = request ? mayIssueDepositInvoice(request, model.can) : false
  const [issue, setIssue] = useState(model.draft?.issue ?? mayIssue)
  const recorded = model.recorded
  if (!request) return null
  const problems = paymentProblems({ amount, receivedOn, reference, today: model.today, left })
  const firstProblem = problems.amount ?? problems.receivedOn ?? problems.reference ?? null
  const held = model.busy ? t('held.busy') : firstProblem ? t(firstProblem) : lockHeld ? t('moneyTab.lock.problem') : null
  const parsed = parseAmount(amount)
  const go = () => {
    if (parsed === null) return
    pressed.current = true // owr-s4-f9
    actions?.onRecordPayment?.(requestId, { amount: parsed, receivedOn, reference: reference.trim(), note: note.trim(), issue: asksInvoice && mayIssue && issue, ...(lockAsked ? { lockReason } : {}) })
  }
  const done = recorded ? (
    <div className="fw-so-done" role="status">
      <CheckCircle2 size={20} className="fw-so-ico is-ok" aria-hidden />
      <span className="fw-so-stack">
        <span>{t(recorded.depositRequest.status === 'PAID' ? 'payment.doneFull' : 'payment.donePart', { amount: money(recorded.payment.amount, request.currency, locale), reference: recorded.payment.externalRef })}</span>
        {recorded.depositInvoice.invoice ? (
          <span>{t(recorded.depositInvoice.filesPending ? 'payment.td02FilesPending' : 'payment.td02Issued', { number: recorded.depositInvoice.invoice.number ?? '—' })}</span>
        ) : recorded.depositInvoice.required ? (
          <span>{t('payment.td02Later')}</span>
        ) : (
          <span>{t('payment.td02NotNeeded')}</span>
        )}
      </span>
    </div>
  ) : undefined
  return (
    <Frame
      title={t('payment.title', { number: order.number })}
      width={520} // owr-s2-24: P/rec.js:699 moneyModal 'opay' "Record a payment" `.modal.paymodal`
      held={held}
      go={go}
      goLabel={model.busy ? t('common.working') : parsed !== null ? t('payment.go', { amount: money(parsed, request.currency, locale) }) : t('payment.goEmpty')}
      onClose={() => actions?.onDialog?.(null)}
      problem={<DialogProblem model={model} />}
      done={done}
    >
      <p className="fw-so-hint">{t('payment.body')}</p>
      {/* owr-gh-s2-sdi-words (glitch hunt I3): the TD02 issued with the payment was refused (numbering, the company's or the customer's tax
          data), so the payment was not recorded either: the way out — untick it, and the payment goes in while the TD02 follows. */}
      {model.dialogProblem?.key.startsWith('problem.write.issue.') && asksInvoice && mayIssue && issue ? <Banner tone="info" title={t('payment.untick')} /> : null}
      {/* owr-s4-f9 (row 32; P rec.js:701): "<customer> says it paid €X · how · day · ref …. Check the bank first." */}
      {notice ? <Banner tone="info" title={f('notices.window', { says: noticeLineOf(notice, { customer: order.party ? customerNameOf(order.party) : '', price: model.can.price, locale, f }) })} /> : null}
      <div className="fw-so-two">
        <Field label={t('payment.amount')} hint={left !== null ? t('payment.amountHint', { left: money(left, request.currency, locale) }) : undefined} error={amount && problems.amount ? t(problems.amount) : undefined}>
          <Input inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} autoComplete="off" />
        </Field>
        <Field label={t('payment.receivedOn')} error={problems.receivedOn ? t(problems.receivedOn) : undefined}>
          <DateField value={receivedOn} onChange={setReceivedOn} max={model.today} locale={INTL_LOCALE[locale]} ariaLabel={t('payment.receivedOn')} />
        </Field>
      </div>
      {problems.over && <Banner tone="info" title={t('payment.over', { left: money(left, request.currency, locale) })} />}
      <Field label={t('payment.reference')} hint={t('payment.referenceHint')} error={reference !== '' && problems.reference ? t(problems.reference) : undefined}>
        <Input value={reference} onChange={(event) => setReference(event.target.value)} autoComplete="off" />
      </Field>
      <Field label={t('payment.note')}>
        <Input value={note} onChange={(event) => setNote(event.target.value)} maxLength={2000} autoComplete="off" />
      </Field>
      {/* F-OM-202 (P1-B1): asked once the API says the month is SOFT-locked; the payment then goes in with the reason. */}
      {lockAsked ? (
        <Field label={t('moneyTab.lock.label')} hint={t('moneyTab.lock.hint')} required>
          <Textarea value={lockReason} onChange={(event) => setLockReason(event.target.value)} rows={2} maxLength={500} />
        </Field>
      ) : null}
      {asksInvoice ? (
        mayIssue ? (
          <div className="fw-so-stack-tight">
            <Checkbox checked={issue} onChange={(event) => setIssue(event.target.checked)} label={t('payment.issue')} />
            <p className="fw-so-hint">{t(issue ? 'payment.issueHint' : 'payment.issueOff')}</p>
          </div>
        ) : (
          <p className="fw-so-hint">{t('payment.issueByFinance')}</p>
        )
      ) : (
        <p className="fw-so-hint">{t('payment.noInvoice')}</p>
      )}
    </Frame>
  )
}

function SdiDialog({ order, invoiceId, model, actions }: { order: Order; invoiceId: string; model: MoneyDialogModel; actions?: MoneyDialogActions } /* F-CM-k2: type only */) {
  const t = useT('orders')
  const locale = useLocale()
  const invoice = order.chain.invoices.find((entry) => entry.id === invoiceId)
  const held = model.busy ? t('held.busy') : null
  if (!invoice) return null
  return (
    <Frame title={t('sdiSend.title', { number: invoice.number ?? '—' })} held={held} go={() => actions?.onSendSdi?.(invoiceId)} goLabel={model.busy ? t('common.working') : t('sdiSend.go')} onClose={() => actions?.onDialog?.(null)} problem={<DialogProblem model={model} />} size="sm">
      <p className="fw-so-hint">{t('sdiSend.body', { date: invoice.issueDate ? formatDate(dayInstant(invoice.issueDate), { locale }) : '—' })}</p>
      {model.busy && (
        <p className="fw-so-hint" role="status">
          <Spinner size={12} /> {t('sdiSend.sending')}
        </p>
      )}
    </Frame>
  )
}
