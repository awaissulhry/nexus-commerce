'use client'

import { useEffect, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { CheckCircle2 } from 'lucide-react'
import { Banner, Field, KeyValue, SummaryTable } from '@nexus/ui/components'
import { Button, Checkbox, Pill, Select, Spinner, Tag } from '@nexus/ui/primitives'
import { ConfirmPhraseField, Textarea } from '../../../../../lib/i18n/ds-parts'
import { formatDate, formatDateTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { recordAddress } from '../../../../../lib/records/record-links'
import { OFFICE_PAGES } from '../../../../../shell/nav/office-nav'
import { typedOn } from '../lines/office-model'
import { money, unitPrice } from '../../../quotes/model'
import type { ImpactItem, Order } from '../../api'
import {
  cancelConfirmHeld,
  changeLabel,
  closableLines,
  closeChoiceProblem,
  closedLines,
  compareRows,
  IMPACT_LINKED,
  impactWords,
  inWorkOrdersOf,
  moneyChange,
  namesOf,
  type CompareRow,
} from '../../daily-model'
import type { OrderRecordActions, OrderRecordModel } from '../record-model'
import { dialogLinesOf } from '../record-model' // F-OO-124: one line's row ⋯ opens with only that line ticked
import { cancelTakesBackYes } from '../record-model' // F-OO-110: a waiting order's cancel takes back the yes asked on it
import { DialogProblem, Frame } from './Dialogs'
import { autoReasonOf } from '../lines-draft' // F-OC-303: the server's automatic reasons in words
import type { CommandDialogActions, CommandDialogModel } from './Dialogs' // F-CP-108: type only (the Cancel the Orders sheet's row mounts)
// ---- F-OP-107 (B2): Close remaining lines and Cancel say what happens to each work order, and pick the extra pieces' outcome ----
import type { ExtraOutcome } from '@nexus/factory-domain/order-apply/rules'
import type { ExtraPiecesView, WorkOrderPlan } from '../../api' // B-OP-013: the previews' `workOrders` (extra pieces + plan)
import { extraChoicesOf, followedNumbers, heldWordsOf, outcomeHeld, stripWorkOrderOf, workOrderWords } from '../../daily-model'
import { ExtraPieces } from '../../../../home/approvals/requests/view/ExtraPieces'
// owr-s2-a40a44 (BLOCKS A44; the override kit): only its draft work orders stop the cancel → it goes on; the server's warning opens the ONE window.
import { cancelDraftsOnly, cancelGoesOn } from '../../daily-model'
import { DoItAnywayWindow } from '../../../../../lib/window-shell/view/DoItAnywayWindow'
import { sized } from '../../../../../lib/size'
import '../../orders.css'

/**
 * The order studio's daily dialogs (B-W2a-50; the DS ReviewChangesModal, ActionConfirm and ConfirmPhraseField spoke
 * English only, so these are composed from the DS Modal, SummaryTable, KeyValue and Banner, named here; F-OP-106: the amendment's
 * review is no dialog any more — its parts are the Lines tab's "What changes" strip, ONE Apply):
 *  - Close remaining lines / Reopen lines (ActionConfirm, composed): the lines and sizes that will not be made or
 *    shipped, the reason, the reversal.
 *  - Cancel order (ActionConfirm, composed): the impact check — what stops it, what it changes, what it leaves behind —
 *    the reason, no reversal (copy it as a new quote), the order's number typed in the DS ConfirmPhraseField (B-W2b-18).
 *  - Copy as new quote, and the Changes tab's before → after (VersionCompare, composed).
 */

const close = (actions?: Pick<OrderRecordActions, 'onDialog'> /* F-CP-108: type only */) => () => actions?.onDialog?.(null)

// ---- F-OP-107 (B2; 10-order-page §4.2): the change's work orders and its extra pieces, before the click --------------------------

/**
 * "Applies at once — no approval", then what the preview says of each work order ("WO-0311 40 → 28 · follows now" / "… · waits for
 * production — decide on this page") and the extra pieces' picker. Not read (a design case, or the read failed): said so, and the
 * change still applies at once — its work orders follow by the same rules.
 */
function FollowPlan({ order, state, plan, extra, outcome, onOutcome, name }: { order: Order; /* owr-s1-s7-2: the outcomes are the server's for this reader (no `model.can` read here) */ state: 'none' | 'reading' | 'failed' | 'ready'; plan: readonly WorkOrderPlan[]; extra: ExtraPiecesView | null; outcome: ExtraOutcome | null; onOutcome: (outcome: ExtraOutcome) => void; name: string }) {
  const t = useT('orders')
  const locale = useLocale()
  return (
    <section className="fw-so-stack-tight" aria-label={t('edit.workOrders')}>
      <p className="fw-so-hint">{t('edit.appliesAtOnce')}</p>
      {state === 'reading' && (
        <p className="fw-so-hint" role="status">
          <Spinner size={14} /> {t('edit.strip.reading')}
        </p>
      )}
      {state === 'failed' && <p className="fw-so-hint">{t('edit.planNotRead')}</p>}
      {state === 'ready' && plan.length > 0 && (
        <>
          <h3 className="fw-so-h3">{t('edit.workOrders')}</h3>
          <ul className="fw-so-list">
            {plan.map((entry, index) => {
              const wo = stripWorkOrderOf(entry, index)
              return <li key={wo.key}>{workOrderWords(wo, t, locale, outcome) /* owr-s1-s7-2 */}</li>
            })}
          </ul>
        </>
      )}
      {state === 'ready' && extra && extra.extra.length > 0 && <ExtraPieces name={name} {...extraChoicesOf(extra, order) /* owr-s1-s7-2: the server's outcomes for this reader */} chosen={outcome} onChoose={onOutcome} />}
    </section>
  )
}

/** After the change: the work orders that followed in its command, and those that wait for production. */
function Followed({ followed }: { followed: { readonly applied: readonly { readonly number: string | null }[]; readonly waiting: readonly { readonly number: string | null }[] } }) {
  const t = useT('orders')
  return (
    <>
      {followed.applied.length > 0 && <span>{t('edit.followed.changed', { numbers: followedNumbers(followed.applied) })}</span>}
      {followed.waiting.length > 0 && <span>{t('edit.followed.waits', { numbers: followedNumbers(followed.waiting) })}</span>}
    </>
  )
}
// ---- end F-OP-107

// ---- Close remaining lines / Reopen lines ------------------------------------------------------------------------------

export function CloseLinesDialog({ order, model, actions }: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions }) {
  const t = useT('orders')
  const open = closableLines(order)
  const [chosen, setChosen] = useState<string[]>(() => dialogLinesOf(model.dialog, 'closeLines', open.map((entry) => entry.line.id), model.draft?.lineIds)) // F-OO-124
  const [reason, setReason] = useState(model.draft?.reason ?? '')
  // B-W2b-16: why, as a code of the CANCEL list (the words stay beside it).
  const [reasonCode, setReasonCode] = useState(model.draft?.reasonCode ?? '')
  const locale = useLocale()
  const answer = model.closedLines
  const problem = closeChoiceProblem(order, chosen, reason, reasonCode, model.cancelReasons ?? null)
  // ---- F-OP-107: the preview of the lines chosen (asked as they change), the extra pieces' outcome ----
  const [outcome, setOutcome] = useState<ExtraOutcome | null>(null)
  const chosenKey = chosen.join(',')
  const askPreview = actions?.onClosePreview
  useEffect(() => {
    askPreview?.(chosenKey === '' ? [] : chosenKey.split(','))
    // Asked when the lines chosen change (the action's identity changes every render).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosenKey])
  const part = model.closePreview
  const preview = part?.value ?? null
  const planState = !part ? 'none' : preview ? 'ready' : part.problem ? 'failed' : 'reading'
  const extraHeld = outcomeHeld(preview?.workOrders ?? null, outcome)
  // ---- end F-OP-107
  const held = model.busy ? t('held.busy') : problem ? t(problem.key) : extraHeld ? heldWordsOf(extraHeld, t, locale) : null
  const stillMade = inWorkOrdersOf(order, chosen)
  const pieces = open.filter((entry) => chosen.includes(entry.line.id)).reduce((sum, entry) => sum + entry.left, 0)
  const done = answer ? (
    <div className="fw-so-done" role="status">
      <CheckCircle2 size={20} className="fw-so-ico is-ok" aria-hidden />
      <span className="fw-so-stack-tight">
        <span>{t('closeLines.done', { count: answer.closed.length, pieces: answer.closed.reduce((sum, entry) => sum + entry.closedShortQuantity, 0) })}</span>
        {answer.stillInWorkOrders.length > 0 && <span>{t('closeLines.stillMade', { count: answer.stillInWorkOrders.reduce((sum, entry) => sum + entry.pieces, 0) })}</span>}
        <Followed followed={answer.workOrders} />
        <span className="fw-so-hint">{t('closeLines.reversal')}</span>
      </span>
    </div>
  ) : undefined
  return (
    <Frame title={t('closeLines.title', { number: order.number })} held={held} go={() => actions?.onCloseLines?.(chosen.length === open.length ? [] : chosen, reason.trim(), reasonCode, preview?.workOrders?.extra.length ? outcome : null)} goLabel={model.busy ? t('common.working') : t('closeLines.go', { count: chosen.length })} onClose={close(actions)} problem={<DialogProblem model={model} />} done={done}>
      <p className="fw-so-hint">{t('closeLines.body')}</p>
      <fieldset className="fw-so-choices">
        <legend className="fw-so-legend">{t('closeLines.lines')}</legend>
        {open.map((entry) => {
          const names = namesOf({ lineId: entry.line.id, styleId: entry.line.styleId, colourwayId: entry.line.colourwayId }, order, null)
          return (
            <Checkbox
              key={entry.line.id}
              checked={chosen.includes(entry.line.id)}
              onChange={(event) => setChosen((current) => (event.target.checked ? [...current, entry.line.id] : current.filter((id) => id !== entry.line.id)))}
              label={
                <span className="fw-so-stack-tight">
                  <span>{t('closeLines.line', { line: entry.line.seq, style: names.style, colour: names.colour, count: entry.left })}</span>
                  <span className="fw-so-hint">{entry.sizes.map((size) => `${sized(size.size)}: ${size.left}`).join(' · ')}</span>
                </span>
              }
            />
          )
        })}
      </fieldset>
      {chosen.length > 0 && <p className="fw-so-hint">{t('closeLines.pieces', { count: pieces })}</p>}
      {/* F-OP-107: what happens to each work order once the preview is read; until then (or when it is not), what work orders still make. */}
      {stillMade > 0 && planState !== 'ready' && <Banner tone="warning" title={t('closeLines.inWorkOrders', { count: stillMade })} />}
      {chosen.length > 0 && <FollowPlan order={order} state={planState} plan={preview?.workOrders?.plan ?? []} extra={preview?.workOrders ?? null} outcome={outcome} onOutcome={setOutcome} name={`fw-so-close-extra-${order.id}`} />}
      {/* F-OL-04 (ol-s1, B-OL-004): the reason is optional — none: the server's automatic words. */}
      <Field label={`${t('closeLines.reasonCode')} · ${t('lineMenu.optional')}`} hint={model.cancelReasons === null || model.cancelReasons === undefined ? t('closeLines.reasonCodeNone') : undefined}>
        <Select value={reasonCode} disabled={!model.cancelReasons || model.cancelReasons.length === 0} onChange={(event) => setReasonCode(event.target.value)} aria-label={t('closeLines.reasonCode')}>
          <option value="">{t('closeLines.pickReasonCode')}</option>
          {(model.cancelReasons ?? []).map((entry) => (
            <option key={entry.code} value={entry.code}>
              {locale === 'it' ? entry.labelIt : entry.labelEn}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={`${t('closeLines.reason')} · ${t('lineMenu.optional')}`} hint={t('closeLines.reasonHint')}>
        <Textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={3} maxLength={1000} />
      </Field>
      <p className="fw-so-hint">{t('closeLines.reversal')}</p>
    </Frame>
  )
}

export function ReopenLinesDialog({ order, model, actions }: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions }) {
  const t = useT('orders')
  const locale = useLocale()
  const closedOnes = closedLines(order)
  const [chosen, setChosen] = useState<string[]>(() => dialogLinesOf(model.dialog, 'reopenLines', closedOnes.map((line) => line.id), model.draft?.lineIds)) // F-OO-124
  const [reason, setReason] = useState(model.draft?.reason ?? '')
  // F-OL-04 (ol-s1, B-OL-004): Why is optional (none: the server's automatic words).
  const held = model.busy ? t('held.busy') : chosen.length === 0 ? t('reopen.held.none') : null
  return (
    <Frame title={t('reopen.title', { number: order.number })} held={held} go={() => actions?.onReopenLines?.(chosen.length === closedOnes.length ? [] : chosen, reason.trim())} goLabel={model.busy ? t('common.working') : t('reopen.go', { count: chosen.length })} onClose={close(actions)} problem={<DialogProblem model={model} />}>
      <p className="fw-so-hint">{t('reopen.body')}</p>
      <fieldset className="fw-so-choices">
        <legend className="fw-so-legend">{t('reopen.lines')}</legend>
        {closedOnes.map((line) => {
          const names = namesOf({ lineId: line.id, styleId: line.styleId, colourwayId: line.colourwayId }, order, null)
          return (
            <Checkbox
              key={line.id}
              checked={chosen.includes(line.id)}
              onChange={(event) => setChosen((current) => (event.target.checked ? [...current, line.id] : current.filter((id) => id !== line.id)))}
              label={
                <span className="fw-so-stack-tight">
                  <span>{t('reopen.line', { line: line.seq, style: names.style, colour: names.colour, count: line.closedShort?.quantity ?? 0 })}</span>
                  <span className="fw-so-hint">
                    {line.closedShort?.at ? t('reopen.closedOn', { date: formatDate(line.closedShort.at, { locale }) }) : ''} {line.closedShort?.reason ?? ''}
                  </span>
                </span>
              }
            />
          )
        })}
      </fieldset>
      <Field label={`${t('reopen.reason')} · ${t('lineMenu.optional')}`}>
        <Textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={3} maxLength={1000} />
      </Field>
    </Frame>
  )
}

// ---- Cancel order -----------------------------------------------------------------------------------------------------

function ImpactList({ title, items, order, model, tone, draftsGo = false }: { title: string; items: ImpactItem[]; order: Order; model: Pick<OrderRecordModel, 'cancelCheck' | 'can' | 'prefix'> /* F-CP-108: type only */; tone: 'danger' | 'info' | 'neutral'; /** gh-s1-cancel-words (F10): the drafts go with the order (said as a change). */ draftsGo?: boolean }) {
  const t = useT('orders')
  const locale = useLocale()
  if (items.length === 0) return null
  const check = model.cancelCheck?.value ?? null
  return (
    <section className="fw-so-impact" aria-label={title}>
      <h3 className="fw-so-h3">{title}</h3>
      <ul className="fw-so-list">
        {items.map((item, index) => {
          const base = impactWords(item, check)
          const words = draftsGo && item.code === 'DRAFT_WORK_ORDERS' ? { ...base, key: 'impact.DRAFT_WORK_ORDERS_withOrder' } : base
          const links = item.refs.filter((ref) => IMPACT_LINKED.has(ref.type) && ref.number)
          return (
            <li key={`${item.code}-${index}`}>
              <span className="fw-so-inline">
                {tone === 'danger' && <Pill tone="danger">{t('cancel.blocks')}</Pill>}
                <span>{t(words.key, words.params)}</span>
                {model.can.price && item.amount !== null && item.amount !== undefined && <strong>{money(item.amount, order.currency, locale)}</strong>}
              </span>
              {links.length > 0 && (
                <span className="fw-so-inline">
                  <span className="fw-so-hint">{t('cancel.open')}</span>
                  {links.map((ref) => (
                    <Link key={ref.id} className="fw-so-link" href={`${model.prefix}${recordAddress({ type: ref.type, id: ref.id, label: ref.number ?? '', companyId: order.companyId }, OFFICE_PAGES)}`}>
                      {ref.number}
                    </Link>
                  ))}
                </span>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/**
 * Cancel order. `asked`: opened to answer the customer's own ask (Approvals and every door of the request window) — it says who asked,
 * the reason starts with their words, and "Cancel order" is the yes to the ask. The number is not typed again: the customer asked for
 * this order by name, and the person pressed Accept to come here.
 */
export function CancelDialog({ order, model, actions, asked = null }: { order: Order; model: CommandDialogModel; actions?: CommandDialogActions; asked?: { readonly customer: string } | null } /* F-CP-108: type only */) {
  const t = useT('orders')
  const [reason, setReason] = useState(model.draft?.reason ?? '')
  const [typed, setTyped] = useState(asked ? order.number : (model.draft?.typed ?? ''))
  const part = model.cancelCheck
  const check = part?.value ?? null
  const locale = useLocale()
  const confirmHeld = cancelConfirmHeld({ check, reason, typed, number: order.number })
  // F-OP-107 (B2): the pieces already cut of it get an outcome before the cancel, when the check says it is needed.
  const [outcome, setOutcome] = useState<ExtraOutcome | null>(null)
  // owr-s2-a40a44 (BLOCKS A44): the cancel goes on when nothing stops it, or only its draft work orders (cancelled with it, with a reason).
  const goes = cancelGoesOn(check)
  const extraHeld = check && goes ? outcomeHeld(check.workOrders, outcome) : null
  const held = model.busy ? t('held.busy') : confirmHeld ? t(confirmHeld.key, confirmHeld.params) : extraHeld ? heldWordsOf(extraHeld, t, locale) : null
  let body: ReactNode
  if (!part || (!check && !part.problem)) {
    body = (
      <p className="fw-so-hint" role="status">
        <Spinner size={14} /> {t('cancel.reading')}
      </p>
    )
  } else if (!check) {
    body = (
      <Banner
        tone="danger"
        title={t('cancel.failed', { problem: t(part.problem ?? 'problem.read.internal') })}
        action={
          <Button size="sm" onClick={() => actions?.onRetryPart?.('cancelCheck')}>
            {t('common.retry')}
          </Button>
        }
      />
    )
  } else {
    const nothing = check.impact.touches.length === 0 && check.impact.leavesBehind.length === 0 && check.impact.blocks.length === 0
    body = (
      <>
        {asked && goes && <Banner tone="info" title={t('cancel.asked', { customer: asked.customer })} />}
        {!goes && <Banner tone="danger" title={t('cancel.blocked')} />}
        {/* owr-s2-a40a44 (BLOCKS A44): only its draft work orders stop it — Cancel order asks why, then cancels them with the order. */}
        {cancelDraftsOnly(check) && <Banner tone="warning" title={t('cancel.draftsOnly')} />}
        {/* gh-s1-cancel-words (glitch hunt 12-07, F10): drafts only — they go WITH the order, so they are listed under what the cancellation
            changes, never beside a red "Stops it" that said "go to Production first" under a banner that says "go on". */}
        <ImpactList title={t('cancel.stopsTitle')} items={cancelDraftsOnly(check) ? [] : check.impact.blocks} order={order} model={model} tone="danger" />
        <ImpactList title={t('cancel.changesTitle')} items={cancelDraftsOnly(check) ? [...check.impact.blocks, ...check.impact.touches] : check.impact.touches} order={order} model={model} tone="info" draftsGo={cancelDraftsOnly(check)} />
        <ImpactList title={t('cancel.leavesTitle')} items={check.impact.leavesBehind} order={order} model={model} tone="neutral" />
        {nothing && <p className="fw-so-hint">{t('cancel.nothing')}</p>}
        {goes /* owr-s2-a40a44 */ && (
          <>
            {/* F-OP-107: what the cancel does to each work order, the extra pieces' outcome. */}
            <FollowPlan order={order} state="ready" plan={check.workOrders?.plan ?? []} extra={check.workOrders} outcome={outcome} onOutcome={setOutcome} name={`fw-so-cancel-extra-${order.id}`} />
            <Field label={t('cancel.reason')} hint={t('cancel.reasonHint')}>
              <Textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={3} maxLength={1000} />
            </Field>
            {/* The DS ConfirmPhraseField (B-W2b-18): the number as written, its state in the person's language. */}
            {!asked && <ConfirmPhraseField phrase={order.number} value={typed} onChange={setTyped} />}
          </>
        )}
        {/* F-OO-110 (B-OO-003): a waiting order's cancel takes back the yes asked on it (the API withdraws it in the same command). */}
        {goes /* owr-s2-a40a44 */ && cancelTakesBackYes(order) && <p className="fw-so-hint">{t('where.cancel.yesTakenBack')}</p>}
        <p className="fw-so-hint">{t(check.forGood ? 'cancel.forGood' : 'cancel.reversal')}</p>
      </>
    )
  }
  return (
    <>
      <Frame title={t('cancel.title', { number: order.number })} held={held} go={() => actions?.onCancelOrder?.(reason.trim(), typed.trim(), check?.workOrders?.extra.length ? outcome : null)} goLabel={model.busy ? t('common.working') : t('cancel.go')} onClose={close(actions)} problem={<DialogProblem model={model} />} tone="danger" size="lg" closeLabel={t('cancel.keep')}>
        {body}
      </Frame>
      {/* owr-s2-a40a44 (BLOCKS A44; the override kit): the server's warning (its draft work orders) — the ONE "Do it anyway…" window over
          the dialog; its act is the cancel's own "Cancel order", sent again with the reason. Both hosts (the order page, the sheet's row). */}
      <DoItAnywayWindow open={Boolean(model.cancelAnyway)} onClose={() => actions?.onCancelAnywayClose?.()} warnings={model.cancelAnyway?.warnings ?? []} act={{ words: t('cancel.go'), run: (override) => actions?.onCancelAnyway?.(override), busy: model.busy }} />
    </>
  )
}

// ---- Copy as new quote -----------------------------------------------------------------------------------------------------

export function CopyQuoteDialog({ order, model, actions }: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions }) {
  const t = useT('orders')
  const copied = model.copied
  const done = copied ? (
    <div className="fw-so-done" role="status">
      <CheckCircle2 size={20} className="fw-so-ico is-ok" aria-hidden />
      <span className="fw-so-stack-tight">
        <span>{t('copy.done', { number: copied.quote.number ?? '—' })}</span>
        {copied.dropped.length > 0 && <span>{t('copy.dropped', { count: copied.dropped.length })}</span>}
        {model.can.viewQuotes && (
          <Link className="fw-so-link" href={`${model.prefix}/sales/quotes/${copied.quote.id}`}>
            {t('copy.open', { number: copied.quote.number ?? '—' })}
          </Link>
        )}
      </span>
    </div>
  ) : undefined
  return (
    <Frame title={t('copy.title', { number: order.number })} held={model.busy ? t('held.busy') : null} go={() => actions?.onCopyAsQuote?.()} goLabel={model.busy ? t('common.working') : t('copy.go')} onClose={close(actions)} problem={<DialogProblem model={model} />} done={done}>
      <p className="fw-so-hint">{t('copy.body', { customer: order.party?.legalName ?? '—' })}</p>
      <ul className="fw-so-list">
        <li>{t('copy.prices')}</li>
        <li>{t('copy.left')}</li>
        <li>{t('copy.orderStays')}</li>
      </ul>
    </Frame>
  )
}

// ---- The Changes tab: before → after (VersionCompare, composed) ----------------------------------------------------------

export function CompareDialog({ order, amendmentId, model, actions }: { order: Order; amendmentId: string; model: OrderRecordModel; actions?: OrderRecordActions }) {
  const t = useT('orders')
  const locale = useLocale()
  const part = model.amendments ?? null
  const amendment = part?.value?.amendments.find((entry) => entry.id === amendmentId) ?? null
  // F-OC-303 (C5-B9): the change as the ONE changes read tells it (the customer's answer, the reason's own words), when the page has it.
  const change = model.depth?.changes?.value?.changes.find((entry) => entry.id === amendmentId) ?? null
  const revision = amendment?.revision ?? change?.revision ?? null
  const title = revision !== null ? t('compare.title', { revision, number: order.number }) : t('changesTab.compare.titleAny', { number: order.number })
  if (!amendment) {
    // F-OC-303: never an empty window — the snapshots are read when it opens; reading, or why they could not be read with Try again.
    return (
      <Frame title={title} held={null} go={close(actions)} goLabel={t('common.done')} onClose={close(actions)} problem={null} size="md" done={part?.problem ? <Banner tone="danger" title={t('changesTab.compare.failed')} action={<Button size="sm" onClick={() => actions?.onRetryPart?.('amendments')}>{t('common.retry')}</Button>}>{t(part.problem)}</Banner> : part?.value ? <p className="fw-so-hint">{t('changesTab.compare.gone')}</p> : <p className="fw-so-hint" role="status"><Spinner size={14} /> {t('changesTab.compare.reading')}</p>}>
        {null}
      </Frame>
    )
  }
  const rows: CompareRow[] =
    amendment.before && amendment.after
      ? compareRows(amendment.before, amendment.after)
      : amendment.diff.lines.map((line) => ({ lineId: line.lineId, seq: line.seq, styleId: line.styleId, colourwayId: line.colourwayId, change: line.change, sizes: line.sizes, piecesBefore: line.piecesBefore, piecesAfter: line.piecesAfter, priceBefore: null, priceAfter: null, netBefore: null, netAfter: null }))
  // F-OC-303: a line closed with fewer pieces says so (it stays on the order).
  const closedShort = new Set(amendment.diff.lines.filter((line) => line.closedShort).map((line) => line.lineId))
  const withMoney = model.can.price && !!amendment.before
  // Without VAT, as the lines say it.
  const each = (price: string | null) => (price === null ? t('changesTab.compare.none') : unitPrice(typedOn(order).shown(price), order.currency, locale))
  const columns = [t('changes.col.line'), t('changes.col.change'), t('changes.col.before'), t('changes.col.after'), ...(withMoney ? [t('changes.col.price'), t('changes.col.net')] : [])]
  const table = rows.map((row) => {
    const name = changeLabel(row, order, model.changeStyles)
    const before = row.sizes.filter((size) => size.before > 0).map((size) => `${sized(size.size)}: ${size.before}`).join(' · ')
    const after = row.sizes.filter((size) => size.after > 0).map((size) => `${sized(size.size)}: ${size.after}`).join(' · ')
    return {
      id: row.lineId,
      cells: [
        name.what ? t('changes.lineWhat', { line: name.line, what: name.what }) : t('changes.line', { line: name.line }),
        closedShort.has(row.lineId) ? (
          <Tag key="c" tone="neutral">
            {t('changesTab.history.tag.linesClosed')}
          </Tag>
        ) : row.change ? (
          <Tag key="c" tone={row.change === 'REMOVED' ? 'danger' : row.change === 'ADDED' ? 'info' : 'warning'}>
            {t(`changes.kind.${row.change}`)}
          </Tag>
        ) : (
          <span key="c" className="fw-so-hint">
            {t('changes.kind.same')}
          </span>
        ),
        before || t('changesTab.compare.none'),
        after || t('changesTab.compare.none'),
        ...(withMoney
          ? [
              row.priceBefore === row.priceAfter ? each(row.priceAfter) : `${each(row.priceBefore)} → ${each(row.priceAfter)}`,
              `${money(row.netBefore, order.currency, locale)} → ${money(row.netAfter, order.currency, locale)}`,
            ]
          : []),
      ],
    }
  })
  // F-OC-303 (C5-B9): the order's own fields that changed (the customer PO, the requested date) — a header-only change was an empty table.
  const dayOf = (value: string | null) => (value === null ? t('changesTab.compare.none') : /^\d{4}-\d{2}-\d{2}$/.test(value) ? formatDate(`${value}T12:00:00Z`, { locale }) : value)
  const header = amendment.diff.header.map((entry) => ({ id: entry.field, cells: [t(`amend.field.${entry.field}`), entry.field === 'requestedDate' ? dayOf(entry.before) : (entry.before ?? t('changesTab.compare.none')), entry.field === 'requestedDate' ? dayOf(entry.after) : (entry.after ?? t('changesTab.compare.none'))] }))
  const reason = amendment.reason === null ? { key: 'changesTab.history.whyHeld' } : autoReasonOf(amendment.reason)
  const moved = moneyChange(amendment.diff)
  // The customer's answer as the changes read has it (the real decision), else what the change asked of them.
  const answer = change ? [t(`changesTab.history.tag.${change.customer.decision}`), change.customer.answeredAt ? formatDate(change.customer.answeredAt, { locale }) : null, change.customer.via === 'OFFICE' ? t('changesTab.history.via.OFFICE', { name: change.customer.by ?? '' }) /* owr-buildc-ns3 */ : (change.customer.by ?? null)].filter(Boolean).join(' · ') : t(`changes.reaccept.${amendment.reacceptance}`)
  return (
    <Frame
      title={title}
      held={null}
      go={close(actions)}
      goLabel={t('common.done')}
      onClose={close(actions)}
      problem={null}
      size="xl"
      done={
        <div className="fw-so-stack">
          <KeyValue
            dense
            labelCase="sentence"
            items={[
              { label: t('changes.madeBy'), value: t('changes.byAt', { name: amendment.createdBy ?? t('changes.someone'), date: formatDateTime(amendment.createdAt, { locale }) /* walk 13: with its time */ }) },
              { label: t('changes.reason'), value: reason ? t(reason.key) : (amendment.reason ?? '').trim() || t('changesTab.history.noWhy') },
              ...(model.can.price && moved ? [{ label: t('changes.money'), value: `${money(moved.before, order.currency, locale)} → ${money(moved.after, order.currency, locale)}` }] : []),
              { label: t('changesTab.compare.answer'), value: answer },
            ]}
          />
          {header.length > 0 && <SummaryTable label={t('changesTab.compare.headerLabel')} columns={[t('changesTab.compare.col.field'), t('changes.col.before'), t('changes.col.after')]} rows={header} density="roomy" stackOnPhone />}
          {table.length > 0 && <SummaryTable label={t('compare.tableLabel')} columns={columns} rows={table} density="roomy" stackOnPhone />}
          {table.length === 0 && header.length === 0 && <p className="fw-so-hint">{t('changes.headerOnly')}</p>}
          {/* The money wall: no amounts without the price grain — said, never an empty column. */}
          {!model.can.price && <p className="fw-so-hint">{t('changesTab.compare.noPrice')}</p>}
          {!withMoney && model.can.price && <p className="fw-so-hint">{t('compare.noSnapshot')}</p>}
        </div>
      }
    >
      {null}
    </Frame>
  )
}
