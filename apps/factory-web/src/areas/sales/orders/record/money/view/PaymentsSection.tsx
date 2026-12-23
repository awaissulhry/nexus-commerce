'use client'

import { useState } from 'react'
import { sectionMarkOf } from '../../marks' // owb-of-lm2: the design's section marks
import { History, Send } from 'lucide-react'
import { Button } from '@nexus/ui/primitives' // owr-s2-37a step 4: the head's "Ask <customer> for the payment"
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import type { Translate } from '../../../../../../lib/i18n/messages' // owr-s2-37a step 4
import { money } from '../../../../quotes/model'
import type { Order } from '../../../api'
import type { OrderRecordActions, OrderRecordModel } from '../../record-model'
import type { MenuItemDef } from '@nexus/ui/components'
import { LineMenuButton } from '../../view/LineMenu'
import { PartFailed, PartReading, Section } from '../../../../../../lib/record-sections/Kit' // F-OM-101 (L6): the Production kit, in place
import { PAYMENTS_ALIASES } from '../layout'
import { planHistoryHref, planOf, type EarlierRow, type PlanModel } from '../plan'
import { designPlanOf, noticeRowOf, wordsRowsOf } from '../pay-rows' // owr-s2-37a step 4: the design face's rows and the head's ask; owr-b-77 (F17 W14): + a row in words
import { customerNameOf } from '../../../../../../lib/order-cells/customer-name' // owr-s2-37a step 4: "Ask <customer> for the payment" (the ONE rule)
import { stillToPayOf } from '../totals'
import { Fold } from './parts' // F-CM-k1: the shared fold
import { NoticesGroup } from './FlowMoney' // owr-s4-f9 (row 32): the notices inside Payments
import { PaymentsReceived, PlanRowView } from './PlanRow' // owr-s2-39a step 5: "Payments received" on the design face
import { lineOf, useSay, type Say } from './say'
import { formatNumber } from '../../../../../../lib/i18n/format' // owr-s2-16b
import { useFlowWords } from '../../flow-words' // owr-s2-16b
import { planLineOf } from '../plan-line' // owr-s2-16b: the design's ONE plan sentence

/**
 * F-OM-103 (order MONEY tab, 10-design §5) — section 2, Payments (#payments; #deposit and #schedule land here): the ONE payment plan,
 * read. Its head answers "Still open · overdue · next" (amounts with the price grain only); one row per step and per request no step
 * names (PlanRow.tsx); the replaced or removed ones under "Earlier steps (N)". Reading: two skeleton rows; failed: one line with
 * Try again (the rest of the tab still draws). Draws its model (money/plan.ts); reads nothing.
 */
export function PaymentsSection({ order, model, actions }: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions }) {
  const t = useT('orders')
  const f = useFlowWords() // owr-s2-37a step 4
  const say = useSay(order.currency)
  const title = t('moneyTab.payments.title')
  const aliases = PAYMENTS_ALIASES.map((alias) => <span key={alias} id={alias} className="fw-om-alias" tabIndex={-1} />)
  const info = (
    <>
      <p>{t('moneyTab.payments.info')}</p>
      <p>{t('moneyTab.payments.keys')}</p>
    </>
  )
  const part = model.schedule
  if (!part?.value) {
    return (
      <Section id="payments" {...sectionMarkOf(model.flow, 'payments')} title={title} answer={part?.problem ? null : t('moneyTab.payments.reading')} info={info}>
        {aliases}
        {part?.problem ? <PartFailed part={t('moneyTab.payments.part')} problem={part.problem} onRetry={() => actions?.onRetryPart?.('schedule')} /> : <PartReading rows={2} height={44} />}
      </Section>
    )
  }
  const settlement = model.can.viewInvoices ? (model.settlement?.value ?? null) : null
  const plan = planOf({ order, schedule: part.value, settlement, can: model.can, stepCan: model.scheduleSteps?.can ?? null, today: model.today, stillToPay: stillToPayOf(order, settlement) })
  // F-OM-201: the head's ⋯ — Change payment terms… · Add a step… (orders.moneyPlan + the price grain; held when the order is closed).
  // owr-s2-37a step 4 (look round 6 S2-15: no "⋯" on the money cards): on the design face they live in the Money tab's ONE More menu.
  const head = planHeadItems(plan, { t, say, actions, auditRead: model.can.auditRead === true, historyHref: planHistoryHref(model.prefix, order.id) })
  // owr-s2-37a step 4 (prototype rec.js:663-673): the design face — the head's "Ask <customer> for the payment" (the first open row's Send
  // the page) and each row's ONE act "Record a payment…" where the plan offers it.
  const design = model.flow ? designPlanOf(plan) : null
  const rows = design ? design.rows : plan.rows
  const ask = design?.ask ?? null
  // owr-b-77 (F17 W14; P rec.js:622, rec.js:664): a reader without the price grain reads the rest step's name and each row's due line in P's
  // words (pay-rows.ts wordsRowsOf); the head counts the steps for every reader (P rec.js:672 `n:P.steps.length`).
  const notices = model.flow?.notices ?? null // owr-s4-f9 (row 32): the customer's "I paid" notices (the design face only)
  const plain = design && !model.can.price ? wordsRowsOf(rows, { order, schedule: part.value }) : null
  const busy = model.busy || model.scheduleSteps?.busy ? t('schedule.verbs.held.busy') : null
  const askButton =
    ask && ask.row.request ? (
      <Button key="ask" size="sm" heldReason={ask.act.held ? say(ask.act.held) : busy} onClick={() => actions?.onDialog?.({ kind: 'depositLink', requestId: ask.row.request!.id })}>
        <Send size={13} aria-hidden /> {f('owr.money.askPay', { customer: order.party ? customerNameOf(order.party) : '' })}
      </Button>
    ) : null
  return (
    <Section id="payments" {...sectionMarkOf(model.flow, 'payments')} title={title} count={model.flow ? rows.length : undefined /* P rec.js:672 `n:P.steps.length`: every reader */} answer={model.flow ? <PlanLineWords line={planLineOf(part.value, order)} /> : lineOf(plan.answer.map(say))} info={info} buttons={askButton ? [askButton] : undefined} more={!model.flow && head.length > 0 ? <LineMenuButton label={t('moneyTab.payments.more')} items={head} /> : undefined}>
      {aliases}
      {rows.length > 0 ? (
        <div className={design ? 'fw-om-pl is-design' : 'fw-om-pl'}>
          {rows.map((row) => (
            <PlanRowView key={row.anchor} row={row} order={order} model={model} actions={actions} say={say} final={plan.final} plain={plain?.get(row.anchor) ?? null} />
          ))}
        </div>
      ) : null}
      {/* owr-s4-f9 (OFFICE-ORDERS row 32; P rec.js:674): "<customer> says it paid" — the open notices, between the steps and the payments. */}
      {design && notices?.rows ? (
        <NoticesGroup
          notices={notices.rows}
          customer={order.party ? customerNameOf(order.party) : ''}
          may={notices.may}
          price={model.can.price}
          busy={notices.busy}
          problem={notices.problem}
          recordOf={(notice) => {
            // "Record it…" = the notice's step's own Record a payment… (its hold kept), filled from the notice.
            const row = noticeRowOf(notice, rows)
            const act = row ? ([row.act, ...row.more].find((one) => one?.id === 'record') ?? null) : null
            const request = row?.request ?? null
            if (!act || !request) return null
            return { held: act.held ? say(act.held) : busy, onPress: () => actions?.onDialog?.({ kind: 'depositPayment', requestId: request.id, noticeId: notice.id }) }
          }}
          onNotFound={(noticeId, words) => actions?.flow?.onNotice?.(noticeId, 'DISMISSED', words)}
        />
      ) : null}
      {design ? <PaymentsReceived rows={rows} model={model} actions={actions} /> : null}
      {plan.earlier.length > 0 ? <EarlierSteps rows={plan.earlier} say={say} currency={order.currency} /> : null}
    </Section>
  )
}

/**
 * The plan head's acts: Change payment terms… · Add a step… (orders.moneyPlan + the price grain; held when the order is closed) and History ›
 * (audit.read). owr-s2-37a step 4: ONE builder — the head's ⋯ on the old face, the Money tab's ONE More menu on the design face.
 */
export function planHeadItems(plan: Pick<PlanModel, 'head'>, ctx: { readonly t: Translate; readonly say: Say; readonly actions?: OrderRecordActions; readonly auditRead: boolean; readonly historyHref: string }): MenuItemDef[] {
  const items: MenuItemDef[] = plan.head.map((entry) => ({ id: entry.id, label: ctx.say(entry.label), disabled: !!entry.held, description: entry.held ? ctx.say(entry.held) : undefined, onSelect: () => ctx.actions?.onDialog?.({ kind: 'moneyPlan', act: entry.id, stepId: null, requestId: null }) }))
  // F-OM-fx3 (W-08): History › — the audit of the plan's hand changes (audit.read), for every reader who holds it.
  if (ctx.auditRead) items.push({ id: 'history', label: ctx.t('moneyTab.payments.history'), href: ctx.historyHref })
  return items
}

/** "Earlier steps (N)" — replaced or removed; kept with who, when and why (folded). */
function EarlierSteps({ rows, say, currency }: { rows: readonly EarlierRow[]; say: Say; currency: string }) {
  const t = useT('orders')
  const locale = useLocale()
  const [open, setOpen] = useState(false)
  return (
    <div className="fw-om-pl-foot">
      <Fold open={open} onToggle={() => setOpen((now) => !now)} label={t('moneyTab.payments.earlier', { count: rows.length })} hint={t('moneyTab.payments.earlierHint')} />
      {open
        ? rows.map((row) => (
            <p key={row.key} className="fw-om-er">
              <History size={13} aria-hidden />
              <span>{[say(row.title), row.amount !== null ? money(row.amount, currency, locale) : null, say(row.words), row.byHand ? say(row.byHand.word) : null, row.byHand?.reason ? `“${row.byHand.reason}”` : null].filter(Boolean).join(' · ')}</span>
            </p>
          ))
        : null}
    </div>
  )
}

/**
 * owr-s2-16b (look round 2 S2-15; prototype rec.js:668 planLine): the design face's answer — the ONE plan in one sentence ("ONE plan: 30 %
 * with the order, the rest before it ships."); the rows below keep each step's amount, state and its acts (the working plan).
 */
export function PlanLineWords({ line }: { line: ReturnType<typeof planLineOf> }) {
  const f = useFlowWords()
  const locale = useLocale()
  if (line.kind === 'all') return <>{f('owr.money.plan.all')}</>
  if (line.kind === 'waits') return <>{f('owr.money.plan.waits')}</>
  const when = f(`owr.money.plan.when.${line.when}`)
  if (line.kind === 'none') return <>{f('owr.money.plan.none', { when })}</>
  return <>{f('owr.money.plan.split', { pct: formatNumber(line.pct, locale, { maximumFractionDigits: 2 }), when })}</>
}
