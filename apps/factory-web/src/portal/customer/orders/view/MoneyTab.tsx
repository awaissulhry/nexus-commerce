'use client'

import { useState, type CSSProperties, type ReactNode } from 'react'
import { Undo2, Banknote, BarChart3, Check, Clock, FileText, Hourglass, List, Send } from 'lucide-react'
import { Banner, Field, KeyValue, MetricStrip, SummaryTable, type KeyValueItem, type Metric } from '@nexus/ui/components'
import { Button, FilterChip, Input, Pill } from '@nexus/ui/primitives'
import { DateField } from '../../../../lib/i18n/ds-parts'
import { formatLegalMoney } from '../../../../lib/i18n/format'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import { ChoiceCard } from '../../../../lib/order-claim/view/ChoiceCard'
import type { OrderRecord } from '../api'
import { todayIn } from '../../../../lib/order-draft/model'
import { countedLinesOf, orderTitleOf, pricesToComeOf } from '../model'
import { askedOf, dueHintOf, dueNowOf, dueStepOf, headPartsOf, invoicePayOf, moneyStandOf, moneyToneOf, planLineOf, stepDueOf, stepNameOf, stepOpen, stepPercentOf, stepsLeftOf, toldOn, type MoneyRead, type MoneyStand, type NoticeDraft, type PlanStep } from '../money'
import { usePageWords } from '../page-words'
import { useOrderWords } from '../words'
import type { OrderRecordActions, OrderRecordViewModel } from './OrderRecordView'
import { PageLoading } from './parts'
import { PriceCheckDialog, PriceCheckSection } from './PriceCheck'
import { AnswerLine, capital, Flow, rich, Row, RowGroup, Section, type SectionTone } from './sections'
import './order-tabs.css'
import { PayFacts } from '../../documents/pay/view/PayFacts'
import '../../../../lib/order-claim/claim-window.css' // owr-s2-33: the choice cards ("I paid") live with the ONE claim window
import '../../documents/documents.css'

/**
 * owb-po6.2 / owb-po-lm4 (plan § 5m "Money (price holders)"; prototype rec.js `moneyTab('portal', …)`, LOOK MATCH) — Order › Money, for a
 * person who sees prices only (the customer's Designer has no tab). From the money read, in the design's order: ONE answer line ("Deposit
 * € 324 open, due now · the rest € 756 due on the invoice.") · **Totals** (its answer, "How it adds up", the four tiles Order total ·
 * Invoiced · Paid · Still to pay) · **Payments** (ONE plan; each step with its state; ONE button on the step that is due: "I paid: tell
 * the factory…" — a notice that changes nothing owed; then "You told the factory · <day>"; what you told the factory) · two-up
 * **Invoices & credit notes** | the customer's **Price check** (today's own price check: Prices by customer stays OUT, plan § 6 — no
 * door to a Prices page). Reading: skeleton rows; a failed read: one line with Try again. Never a margin, a cost or a person.
 */

/** The "I paid" window, open on a step. */
export interface NoticeWindowModel {
  step: PlanStep | null
  draft: NoticeDraft
  /** A word key of what is wrong (shown after a try), or null. */
  problem: string | null
  tried: boolean
  busy: boolean
  failed: string | null
  /** owr-s2-6 (walk 53; P/rec.js moneyModal 'opaid'): "<step> · € …" (you paid this step) or "Another amount" (a part); absent: the step. */
  mode?: 'step' | 'part'
}

/** owr-s2-6 (walk 53; the design's PAY_HOW): how it was paid — the chips' words (the notice keeps them as its "how"). */
export const PAY_HOW = ['BANK', 'CASH', 'CARD', 'PAYPAL', 'OTHER'] as const

const STATE_TONE: Readonly<Record<PlanStep['state'], 'success' | 'info' | 'warning' | 'danger' | 'neutral'>> = { PAID: 'success', PART_PAID: 'warning', DUE: 'warning', LATE: 'danger', LATER: 'neutral' }
const STATE_ICON: Readonly<Record<PlanStep['state'], typeof Check>> = { PAID: Check, PART_PAID: Hourglass, DUE: Hourglass, LATE: Hourglass, LATER: Clock }
const NOTICE_TONE = { OPEN: 'warning', RECORDED: 'success', DISMISSED: 'danger' } as const
const PAY_TONE = { PAID: 'success', PART: 'warning', OPEN: 'warning' } as const

export function MoneyTab({ model, record, actions }: { model: OrderRecordViewModel; record: OrderRecord; actions?: OrderRecordActions }): ReactNode {
  const page = usePageWords()
  if (!record.seesPrices) return null
  const state = model.money?.state ?? 'loading'
  const read = state === 'ready' ? (model.money?.read ?? null) : null
  if (!read) {
    return (
      <div className="fw-pord-tab is-lm">
        {state === 'error' || state === 'hidden' ? (
          <Banner tone="warning" title={page('money.failed')} action={state === 'error' ? <Button size="sm" onClick={() => actions?.onRetryMoney?.()}>{page('money.retry')}</Button> : undefined} />
        ) : (
          <PageLoading rows={3} height={72} />
        )}
      </div>
    )
  }
  return <MoneyBody model={model} record={record} read={read} actions={actions} />
}

function MoneyBody({ model, record, read, actions }: { model: OrderRecordViewModel; record: OrderRecord; read: MoneyRead; actions?: OrderRecordActions }) {
  const words = useOrderWords()
  const page = usePageWords()
  const money = (minor: number) => words.money(minor, read.currency)
  // owr-b-10: a payment notice and an invoice are legal amounts — they keep their cents (formatLegalMoney); the rest as the design.
  const legal = (minor: number) => (read.currency ? formatLegalMoney(minor / 100, read.currency, words.locale) : money(minor))
  const day = (iso: string | null) => (iso ? words.day(iso.slice(0, 10)) : '—')
  const stand = moneyStandOf(read, record.order.status)
  const today = todayIn(new Date(record.asOf))
  const stepLabel = (step: PlanStep) => {
    const name = stepNameOf(read.plan, step)
    return page(`money.step.${name.key}`, { n: name.n })
  }
  const check = model.priceCheck ?? null
  return (
    <div className="fw-pord-tab is-lm">
      <AnswerLine icon={<Banknote aria-hidden />} tone={moneyToneOf(read, stand)}>
        <MoneyHead read={read} stand={stand} money={money} day={day} today={today} />
      </AnswerLine>
      <Totals read={read} record={record} stand={stand} money={money} day={day} today={today} />
      <Payments model={model} read={read} stand={stand} money={money} legal={legal} day={day} today={today} stepLabel={stepLabel} actions={actions} />
      {check ? (
        <Flow>
          <Invoices read={read} money={legal} day={day} wide={false} />
          <PriceCheckSection model={check} actions={actions?.priceCheck} pricesHref={model.pricesHref ?? null} />
        </Flow>
      ) : (
        <Invoices read={read} money={legal} day={day} wide />
      )}
      {check?.dialog && check.check ? <PriceCheckDialog model={check.dialog} check={check.check} actions={actions?.priceCheck?.dialog} /> : null}
      {model.noticeWindow ? <NoticeWindow window={model.noticeWindow} money={money} stepLabel={stepLabel} totals={read.totals} order={orderTitleOf(record.order, words.locale, words.t) /* owr-s2-36 step 2 */} actions={actions} /> : null}
    </div>
  )
}

/** The tab's ONE sentence: each step of the plan in words (prototype `moneyHead`), or settled · cancelled · no price yet. */
function MoneyHead({ read, stand, money, day, today }: { read: MoneyRead; stand: MoneyStand; money: (minor: number) => string; day: (iso: string | null) => string; today: string }) {
  const page = usePageWords()
  if (stand !== 'open') {
    return (
      <>
        <b>{page(`money.head.${stand}`)}</b> {page(`money.head.${stand}Rest`)}
      </>
    )
  }
  const parts = headPartsOf(read, today).map((part) => {
    const name = stepNameOf(read.plan, part.step)
    return page(`money.part.${part.key}`, { name: page(`money.part.name.${name.key}`, { n: name.n }), amount: money(part.step.state === 'DUE' || part.step.state === 'LATE' ? part.open : part.step.amount), open: money(part.open), date: day(part.date) })
  })
  const told = read.notices.some((notice) => notice.state === 'OPEN')
  if (parts.length === 0) return <>{rich(page('money.totalsAnswer.open'))}</>
  return (
    <>
      <b>{capital(parts.join(' · '))}.</b>
      {told ? ` ${page('money.head.told')}` : ''}
    </>
  )
}

/** Totals: its answer, "How it adds up", the four tiles (Order total · Invoiced · Paid · Still to pay, each with its line). */
function Totals({ read, record, stand, money, day, today }: { read: MoneyRead; record: OrderRecord; stand: MoneyStand; money: (minor: number) => string; day: (iso: string | null) => string; today: string }) {
  const page = usePageWords()
  const [adds, setAdds] = useState(false)
  const toCome = pricesToComeOf(record).all
  const notFinal = countedLinesOf(record.lines).filter((line) => line.unitPrice === null).length
  const left = stepsLeftOf(read.plan)
  const answer =
    stand === 'open' ? (
      <>
        {rich(page('money.totalsAnswer.open'))}
        {left > 0 ? ` ${page('money.totalsAnswer.stepsLeft', { count: left })}` : ''}
        {notFinal > 0 ? ` ${page('money.totalsAnswer.notFinal', { count: notFinal })}` : ''}
      </>
    ) : (
      rich(page(`money.totalsAnswer.${stand}`))
    )
  const tone: SectionTone = stand === 'settled' ? 'emerald' : stand === 'open' ? 'blue' : 'slate'
  const charges = read.addsUp.find((row) => row.key === 'CHARGES')?.amount ?? 0
  const pieces = page('money.tile.pieces', { count: record.pieces.ordered })
  const invoices = read.invoices.filter((invoice) => invoice.kind === 'INVOICE').length
  const depositInvoices = read.invoices.filter((invoice) => invoice.kind === 'DEPOSIT_INVOICE').length // PR-22: never "No invoice yet" beside one
  const payments = read.totals.payments
  const due = dueHintOf(read, today)
  const still = read.totals.stillToPay
  const metrics: Metric[] = [
    { label: page('money.order'), value: toCome ? page('money.toFollow') : money(read.totals.order), hint: [charges !== 0 ? page('money.tile.withCharges', { pieces }) : pieces, ...(read.vatLater ? [page('money.vatLater')] : [])].join(' · ') },
    { label: page('money.invoiced'), value: money(read.totals.invoiced), hint: invoices > 0 ? page('money.tile.invoices', { count: invoices }) : depositInvoices > 0 ? page('money.tile.depositOnly') : page('money.tile.noInvoice') },
    {
      label: page('money.paid'),
      value: <span className={read.totals.paid > 0 ? 'fw-pord-fig is-good' : 'fw-pord-fig'}>{money(read.totals.paid)}</span>,
      ...(payments !== undefined && payments > 0 ? { hint: page('money.tile.payments', { count: payments }) } : read.totals.paid <= 0 ? { hint: page('money.tile.nothingYet') } : {}),
    },
    {
      label: page('money.stillToPay'),
      value: toCome ? <span className="fw-pord-fig">{page('money.toFollow')}</span> : <span className={still > 0 ? 'fw-pord-fig is-owed' : 'fw-pord-fig is-good'}>{money(still)}</span>,
      hint: toCome ? page('money.toFollowWhy') : due.key !== 'notDue' ? page(`money.tile.${due.key}`, { amount: money(due.amount), date: day(due.date) }) : still > 0 ? page('money.tile.notDue') : page('money.tile.nothing'),
    },
  ]
  return (
    <Section
      id="totals"
      title={page('money.totals')}
      icon={<BarChart3 aria-hidden />}
      tone={tone}
      answer={answer}
      info={page('money.totalsInfo')}
      buttons={
        stand === 'noPrice'
          ? []
          : [
              <Button key="adds" size="sm" variant="secondary" aria-pressed={adds} aria-expanded={adds} aria-controls="fw-pord-adds-up" onClick={() => setAdds((open) => !open)}>
                <List size={14} aria-hidden /> {page('money.addsUp')}
              </Button>,
            ]
      }
    >
      {stand === 'noPrice' ? null : (
        <>
          {/* On a phone two tiles stand in a row: the figures are drawn smaller there when the longest of them needs it, all four alike (order-tabs.css). */}
          <div className="fw-pord-figs" style={{ '--fw-pord-chars': Math.max(...[toCome ? 0 : read.totals.order, read.totals.invoiced, read.totals.paid, still].map((sum) => money(sum).length)) } as CSSProperties}>
            <MetricStrip metrics={metrics} minTileWidth={150} />
          </div>
          {read.transport ? <p className="fw-pord-hint">{page(`money.transport.${read.transport.per}`, { amount: money(read.transport.amount) })}</p> : null}
          {adds ? (
            <div id="fw-pord-adds-up" className="fw-pord-adds">
              <KeyValue items={addsUpItems(read, money, page)} />
            </div>
          ) : null}
        </>
      )}
    </Section>
  )
}

/**
 * "How it adds up": the lines, the charges, VAT → the order total; the cancelled pieces and charges (never billed), credit notes, what is paid, what was
 * written off and what was paid too much → still to pay (a zero part is left out). Next round 2026-12-18 (A4): the server sends every part
 * of the ONE rule, so the rows come to still to pay.
 */
export function addsUpItems(read: MoneyRead, money: (minor: number) => string, page: (key: string) => string): KeyValueItem[] {
  const amount = (minor: number) => (minor < 0 ? `− ${money(-minor)}` : money(minor))
  const row = (key: MoneyRead['addsUp'][number]['key']) => read.addsUp.find((entry) => entry.key === key) ?? null
  const items: KeyValueItem[] = []
  for (const key of ['LINES', 'CHARGES', 'VAT'] as const) {
    const entry = row(key)
    if (key === 'VAT' && read.vatLater && !entry?.amount) items.push({ label: page('money.addsUpKey.VAT'), value: page('money.vatLater') })
    else if (entry && (entry.amount !== 0 || key === 'LINES')) items.push({ label: page(`money.addsUpKey.${key}`), value: amount(entry.amount) })
  }
  items.push({ label: <b>{page('money.order')}</b>, value: <b>{money(read.totals.order)}</b> })
  // Next round 2026-12-18 (Q1 = A, the words are the number): the pieces closed short (NEVER_BILLED) and the credited charges
  // (CANCELLED_CHARGES) are two rows, each in its own words; a part of 0 is left out.
  for (const key of ['NEVER_BILLED', 'CANCELLED_CHARGES', 'CREDIT_NOTES', 'PAID', 'WRITTEN_OFF', 'PAID_TOO_MUCH'] as const) {
    const entry = row(key)
    // Paid too much is the one part added back after the total (a plus): its sign is said, as the others' minus.
    if (entry && (entry.amount !== 0 || key === 'PAID')) items.push({ label: page(`money.addsUpKey.${key}`), value: key === 'PAID_TOO_MUCH' && entry.amount > 0 ? `+ ${money(entry.amount)}` : amount(entry.amount) })
  }
  items.push({ label: <b>{page('money.stillToPay')}</b>, value: <b>{money(read.totals.stillToPay)}</b> })
  return items
}

/** Payments: ONE plan, a row per step (the step that is due carries "I paid: tell the factory…"), then what you told the factory. */
function Payments({ model, read, stand, money, legal, day, today, stepLabel, actions }: { model: OrderRecordViewModel; read: MoneyRead; stand: MoneyStand; money: (minor: number) => string; legal: (minor: number) => string; day: (iso: string | null) => string; today: string; stepLabel: (step: PlanStep) => string; actions?: OrderRecordActions }) {
  const words = useOrderWords()
  const page = usePageWords()
  const due = dueStepOf(read.plan)
  const line = planLineOf(read.plan, read.totals.order)
  const tone: SectionTone = dueNowOf(read.plan).length > 0 ? 'yellow' : stand === 'settled' ? 'emerald' : stand === 'open' ? 'blue' : 'slate'
  return (
    <Section id="payments" title={page('money.plan')} icon={<Banknote aria-hidden />} tone={tone} count={read.plan.length || null} answer={rich(page(`money.planLine.${line.key}`, { percent: line.percent ?? 0, count: line.count ?? 0 }))} info={page('money.paymentsInfo')}>
      {read.plan.length > 0 ? (
        <RowGroup>
          {read.plan.map((step) => {
            const isDue = due?.id === step.id && read.may.notify
            const told = step.noticeOpen ? toldOn(read, step.id) : null
            const percent = stepPercentOf(step, read.totals.order)
            const when = stepDueOf(step, today)
            const asked = askedOf(read, step)
            const Icon = STATE_ICON[step.state]
            return (
              <Row
                key={step.id}
                icon={<Icon aria-hidden />}
                mine={isDue}
                end={
                  <>
                    <Pill tone={STATE_TONE[step.state]}>{page(`money.state.${step.state}`)}</Pill>
                    {isDue ? (
                      step.noticeOpen ? (
                        <Pill tone="info" icon={<Send size={12} aria-hidden />}>
                          {told ? page('money.toldFlag', { date: day(told) }) : page('money.toldShort')}
                        </Pill>
                      ) : (
                        <Button size="sm" variant="secondary" heldReason={model.offlineSince ? words.t('held.offline') : null} onClick={() => actions?.onNotify?.(step.id)}>
                          <Check size={14} aria-hidden /> {page('money.notify')}
                        </Button>
                      )
                    ) : null}
                  </>
                }
              >
                <b>{stepLabel(step)}</b>
                {percent !== null ? <span className="is-muted"> · {page('money.percent', { percent })}</span> : null} · <b>{money(step.amount)}</b>
                <small>
                  {asked > 0 && asked < stepOpen(step) ? `${page('money.dueWords.invoiced', { amount: money(asked) })} · ` : ''}
                  {page(`money.dueWords.${when.key}`, { date: day(when.date) })}
                  {step.state === 'PART_PAID' ? ` · ${page('money.dueWords.partly', { paid: money(step.paid), open: money(stepOpen(step)) })}` : ''}
                </small>
                {isDue && !step.noticeOpen && actions?.onNotifyPart ? (
                  <button type="button" className="fw-pdoc-linkbtn" onClick={() => actions.onNotifyPart?.(step.id)}>
                    {page('money.notifyPart')}
                  </button>
                ) : null}
              </Row>
            )
          })}
        </RowGroup>
      ) : null}
      {read.pay && read.totals.stillToPay > 0 ? (
        <RowGroup title={page('money.where')}>
          {read.pay.bank ? <PayFacts bank={read.pay.bank} reference={read.pay.reference} onCopy={actions?.onCopyText} /> : <p className="is-muted">{page('money.noAccount')}</p>}
        </RowGroup>
      ) : null}
      {read.notices.length > 0 ? (
        <RowGroup title={page('money.noticesTitle')} count={read.notices.length}>
          {read.notices.map((notice) => (
            <Row key={notice.id} icon={<Send aria-hidden />} end={<><Pill tone={NOTICE_TONE[notice.state]}>{page(`money.noticeState.${notice.state}`)}</Pill>{notice.state === 'OPEN' && read.may.notify && actions?.onNoticeBack ? <Button size="sm" heldReason={model.offlineSince ? words.t('held.offline') : null} onClick={() => actions.onNoticeBack?.(notice.id)}><Undo2 size={14} aria-hidden /> {page('money.takeBack')}</Button> : null}</>}>
              {rich(page('money.notice', { amount: legal(notice.amount), date: day(notice.paidOn) }))}
              {notice.state !== 'DISMISSED' ? <small>{page(`money.noticeLine.${notice.state}`)}</small> : null}
            </Row>
          ))}
        </RowGroup>
      ) : null}
    </Section>
  )
}

/** Invoices & credit notes: the customer's own documents (Document · Date · State · Payment · Amount); none: one line. `money` is the LEGAL formatter here (owr-b-10: an invoice keeps its cents). */
function Invoices({ read, money, day, wide }: { read: MoneyRead; money: (minor: number) => string; day: (iso: string | null) => string; wide: boolean }) {
  const page = usePageWords()
  const count = read.invoices.length
  return (
    <Section id="invoices" title={page('money.invoices')} icon={<FileText aria-hidden />} tone={count > 0 ? 'blue' : 'slate'} count={count || null} answer={count > 0 ? undefined : page('money.noInvoices')} info={page('money.invoicesInfo')} wide={wide}>
      {count > 0 ? (
        <SummaryTable
          label={page('money.invoices')}
          stackOnPhone
          columns={[page('money.invoiceCols.document'), page('money.invoiceCols.date'), page('money.invoiceCols.state'), page('money.invoiceCols.payment'), page('money.invoiceCols.amount')]}
          align={['left', 'left', 'left', 'left', 'right']}
          rows={read.invoices.map((invoice) => {
            const pay = invoicePayOf(invoice)
            return {
              id: invoice.id,
              cells: [
                <span key="doc">
                  <b>{page(`money.invoice.${invoice.kind}`)}</b> <span className="fw-pord-mono">{invoice.number}</span>
                  {(invoice.orders ?? 1) > 1 ? <small> · {page('money.invoiceOrders', { count: invoice.orders! })}</small> : null}
                </span>,
                day(invoice.date),
                <Pill key="state" tone="info">
                  {page('money.issued')}
                </Pill>,
                pay ? (
                  <Pill key="pay" tone={PAY_TONE[pay]}>
                    {page(`money.pay.${pay}`)}
                  </Pill>
                ) : (
                  '—'
                ),
                <b key="amount">{money(invoice.amount)}</b>,
              ],
            }
          })}
        />
      ) : null}
    </Section>
  )
}

/**
 * "I paid: tell the factory" — owr-s2-6 (walk 53; P/rec.js moneyModal 'opaid', moved on purpose: it was Amount · Paid on · How (free
 * text) · Note): the order's three figures, "<step> · € …" (You paid this step.) or "Another amount" (You paid a part.: then the amount),
 * "How was it paid?" (Bank transfer · Cash · Card · PayPal · Other), Date + "Your reference (if you want)", the foot line "This is a
 * notice…", Cancel · Tell the factory. A notice changes nothing owed: the factory records the payment. owr-s2-17 (look M-53): no file
 * block — the design's window has none.
 * owr-s2-31 (look round 5 M-53; P/rec.js moneyModal 'opaid' `figs` + `choice` + `fields`, v2.css:822/856-859/854): the three figures in
 * ONE grey box of three columns (`.cc-money.three`, Still to pay in red) — not three tiles; the two choices as the design's choice cards
 * (the icon tile at the left, filled when picked; the title and its line; the round mark at the right — the claim window's card); "How
 * was it paid?" five separate pills (`.mfield .pchip`, 34 high) — not a segmented bar; the amount after its currency mark; the date
 * 170 wide beside the reference (`.mgrid2`).
 */
function NoticeWindow({ window, money, stepLabel, totals, order, actions }: { window: NoticeWindowModel; money: (minor: number) => string; stepLabel: (step: PlanStep) => string; totals: MoneyRead['totals']; order: string; actions?: OrderRecordActions }) {
  const page = usePageWords()
  const draft = window.draft
  const set = (patch: Partial<NoticeDraft>) => actions?.onNoticeDraft?.({ ...draft, ...patch })
  const problem = window.tried && window.problem ? page(window.problem) : null
  const mode = window.step ? (window.mode ?? 'step') : 'part'
  // The currency's mark before the amount (the design's muted "€"), from the page's own money words.
  const mark = money(0).replace(/[\d.,\s\u00a0\u202f-]/g, '')
  // ds-controls 2026-12-19 (PR-C): the claim window's choice card on the DS RadioCard (its radio the DS's own, was a hand-drawn one).
  const choice = (value: 'step' | 'part', icon: typeof Check, title: ReactNode, line: string) => (
    <ChoiceCard name="notice-mode" value={value} on={mode === value} icon={icon} title={title} line={line} onPick={() => actions?.onNoticeMode?.(value)} />
  )
  return (
    <WindowShell
      open
      onClose={() => actions?.onNoticeClose?.()}
      title={page('money.window')}
      subtitle={order || undefined}
      icon={Send}
      tone="blue"
      act={{ words: page('money.send'), icon: <Send size={14} aria-hidden />, onAct: () => actions?.onNoticeSend?.(), busy: window.busy, held: null }}
      size="md"
      width={520} // owr-s2-28 (look M-53): P/rec.js moneyModal 'opaid' `.modal.paymodal` = 520 px
    >
      <div className="fw-pord-money" role="group" aria-label={page('money.window')}>
        <div>
          <span className="fw-pord-money-k">{page('money.order')}</span>
          <span className="fw-pord-money-v">{money(totals.order)}</span>
        </div>
        <div>
          <span className="fw-pord-money-k">{page('money.paid')}</span>
          <span className="fw-pord-money-v">{money(totals.paid)}</span>
        </div>
        <div className="is-owe">
          <span className="fw-pord-money-k">{page('money.stillToPay')}</span>
          <span className="fw-pord-money-v">{money(totals.stillToPay)}</span>
        </div>
      </div>
      {window.failed ? <Banner tone="danger" title={window.failed} /> : null}
      {window.step ? (
        <div className="fw-pord-choices" role="radiogroup" aria-label={page('money.mode.label')}>
          {choice('step', Check, `${stepLabel(window.step)} · ${money(stepOpen(window.step))}`, page('money.mode.step'))}
          {choice('part', Hourglass, page('money.mode.partTitle'), page('money.mode.part'))}
        </div>
      ) : null}
      {mode === 'part' ? (
        <Field label={page('money.field.amount')} error={problem && window.problem !== 'money.problem.day' ? problem : undefined}>
          {/* owr-s2-39a step 3 (look round 7 M-53; P/app.js:70 the first field, a date skipped): "Another amount" opens on the amount. */}
          <Input inputMode="decimal" value={draft.amount} placeholder="0" prefix={mark || undefined} affix="outside" fieldClassName="fw-pord-amt" className="fw-money-input" onChange={(event) => set({ amount: event.target.value })} data-autofocus="true" />
        </Field>
      ) : problem && window.problem !== 'money.problem.day' ? (
        <Banner tone="warning" title={problem} />
      ) : null}
      <div className="fw-pord-mfield">
        <span className="fw-pord-mfield-k" id="fw-pord-how">
          {page('money.field.method')}
        </span>
        <span className="fw-pord-pchips" role="group" aria-labelledby="fw-pord-how">
          {PAY_HOW.map((how) => {
            const words = page(`money.how.${how}`)
            return (
              <FilterChip key={how} pressed={draft.method === words} onClick={() => set({ method: words })}>
                {words}
              </FilterChip>
            )
          })}
        </span>
      </div>
      <div className="fw-pord-two is-date">
        <Field label={page('money.field.paidOn')} error={problem && window.problem === 'money.problem.day' ? problem : undefined}>
          <DateField value={draft.paidOn} onChange={(value) => set({ paidOn: value })} />
        </Field>
        <Field label={page('money.field.note')}>
          {/* owr-s2-39a step 3 (look round 7 M-53; P/rec.js opaid: the step's window has no amount field, its first is "Your reference"). */}
          <Input value={draft.note} maxLength={200} placeholder={page('money.field.notePh')} onChange={(event) => set({ note: event.target.value })} data-autofocus={mode === 'part' ? undefined : 'true'} />
        </Field>
      </div>
      {/* owr-s2-17 (look M-53; P/rec.js moneyModal 'opaid'): no file block — the design's window has none. */}
      <p className="fw-pord-quiet">{page('money.windowNote')}</p>
    </WindowShell>
  )
}
