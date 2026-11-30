'use client'

import { useRef, useState, type ReactNode } from 'react'
import { Banknote, BarChart3, Check, Clock, FileText, Hourglass, List, Send } from 'lucide-react'
import { Banner, Field, KeyValue, MetricStrip, SummaryTable, type KeyValueItem, type Metric } from '@nexus/ui/components'
import { Button, Input, Pill, RadioCard, SegmentedControl } from '@nexus/ui/primitives'
import { formatLegalMoney } from '../../../../lib/i18n/format'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import type { OrderRecord } from '../api'
import { orderNameOf, shownLinesOf } from '../model'
import { dueNowOf, dueStepOf, headPartsOf, invoicePayOf, moneyStandOf, moneyToneOf, planLineOf, stepDueOf, stepNameOf, stepOpen, stepPercentOf, stepsLeftOf, toldOn, type MoneyRead, type MoneyStand, type NoticeDraft, type PlanStep } from '../money'
import { usePageWords } from '../page-words'
import { useOrderWords } from '../words'
import type { OrderRecordActions, OrderRecordViewModel } from './OrderRecordView'
import { Loading } from './parts'
import { PriceCheckDialog, PriceCheckSection } from './PriceCheck'
import { AnswerLine, capital, Flow, rich, Row, RowGroup, Section, type SectionTone } from './sections'
import './order-tabs.css'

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
  /** owb-f1d: the proof of payment chosen (its name; its id once uploaded — a retry sends the same file), or null. */
  file?: { readonly name: string; readonly uploadedId: string | null } | null
  /** owb-f1d: why no file can be attached (no upload right, offline, a preview), or null. */
  fileHeld?: string | null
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
          <Loading rows={3} height={72} />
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
  const stepLabel = (step: PlanStep) => {
    const name = stepNameOf(read.plan, step)
    return page(`money.step.${name.key}`, { n: name.n })
  }
  const check = model.priceCheck ?? null
  return (
    <div className="fw-pord-tab is-lm">
      <AnswerLine icon={<Banknote aria-hidden />} tone={moneyToneOf(read, stand)}>
        <MoneyHead read={read} stand={stand} money={money} day={day} />
      </AnswerLine>
      <Totals read={read} record={record} stand={stand} money={money} />
      <Payments model={model} read={read} stand={stand} money={money} legal={legal} day={day} stepLabel={stepLabel} actions={actions} />
      {check ? (
        <Flow>
          <Invoices read={read} money={legal} day={day} wide={false} />
          <PriceCheckSection model={check} actions={actions?.priceCheck} pricesHref={model.pricesHref ?? null} />
        </Flow>
      ) : (
        <Invoices read={read} money={legal} day={day} wide />
      )}
      {check?.dialog && check.check ? <PriceCheckDialog model={check.dialog} check={check.check} actions={actions?.priceCheck?.dialog} /> : null}
      {model.noticeWindow ? <NoticeWindow window={model.noticeWindow} money={money} stepLabel={stepLabel} totals={read.totals} order={[orderNameOf(record.order, words.locale, words.t), record.order.subject ?? ''].filter(Boolean).join(' · ')} actions={actions} /> : null}
    </div>
  )
}

/** The tab's ONE sentence: each step of the plan in words (prototype `moneyHead`), or settled · cancelled · no price yet. */
function MoneyHead({ read, stand, money, day }: { read: MoneyRead; stand: MoneyStand; money: (minor: number) => string; day: (iso: string | null) => string }) {
  const page = usePageWords()
  if (stand !== 'open') {
    return (
      <>
        <b>{page(`money.head.${stand}`)}</b> {page(`money.head.${stand}Rest`)}
      </>
    )
  }
  const parts = headPartsOf(read.plan).map((part) => {
    const name = stepNameOf(read.plan, part.step)
    return page(`money.part.${part.key}`, { name: page(`money.part.name.${name.key}`, { n: name.n }), amount: money(part.step.amount), open: money(part.open), date: day(part.date) })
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
function Totals({ read, record, stand, money }: { read: MoneyRead; record: OrderRecord; stand: MoneyStand; money: (minor: number) => string }) {
  const page = usePageWords()
  const [adds, setAdds] = useState(false)
  const notFinal = shownLinesOf(record.lines).filter((line) => line.unitPrice === null).length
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
  const payments = read.totals.payments
  const dueNow = dueNowOf(read.plan).reduce((sum, step) => sum + stepOpen(step), 0)
  const still = read.totals.stillToPay
  const metrics: Metric[] = [
    { label: page('money.order'), value: money(read.totals.order), hint: charges !== 0 ? page('money.tile.withCharges', { pieces }) : pieces },
    { label: page('money.invoiced'), value: money(read.totals.invoiced), hint: invoices > 0 ? page('money.tile.invoices', { count: invoices }) : page('money.tile.noInvoice') },
    {
      label: page('money.paid'),
      value: <span className={read.totals.paid > 0 ? 'fw-pord-fig is-good' : 'fw-pord-fig'}>{money(read.totals.paid)}</span>,
      ...(payments !== undefined && payments > 0 ? { hint: page('money.tile.payments', { count: payments }) } : read.totals.paid <= 0 ? { hint: page('money.tile.nothingYet') } : {}),
    },
    {
      label: page('money.stillToPay'),
      value: <span className={still > 0 ? 'fw-pord-fig is-owed' : 'fw-pord-fig is-good'}>{money(still)}</span>,
      hint: dueNow > 0 ? page('money.tile.dueNow', { amount: money(dueNow) }) : still > 0 ? page('money.tile.notDue') : page('money.tile.nothing'),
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
          <MetricStrip metrics={metrics} minTileWidth={150} />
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

/** "How it adds up": the lines, the charges, VAT → the order total; credit notes and what is paid → still to pay (a zero part is left out). */
function addsUpItems(read: MoneyRead, money: (minor: number) => string, page: (key: string) => string): KeyValueItem[] {
  const amount = (minor: number) => (minor < 0 ? `− ${money(-minor)}` : money(minor))
  const row = (key: MoneyRead['addsUp'][number]['key']) => read.addsUp.find((entry) => entry.key === key) ?? null
  const items: KeyValueItem[] = []
  for (const key of ['LINES', 'CHARGES', 'VAT'] as const) {
    const entry = row(key)
    if (entry && (entry.amount !== 0 || key === 'LINES')) items.push({ label: page(`money.addsUpKey.${key}`), value: amount(entry.amount) })
  }
  items.push({ label: <b>{page('money.order')}</b>, value: <b>{money(read.totals.order)}</b> })
  for (const key of ['CREDIT_NOTES', 'PAID'] as const) {
    const entry = row(key)
    if (entry && (entry.amount !== 0 || key === 'PAID')) items.push({ label: page(`money.addsUpKey.${key}`), value: amount(entry.amount) })
  }
  items.push({ label: <b>{page('money.stillToPay')}</b>, value: <b>{money(read.totals.stillToPay)}</b> })
  return items
}

/** Payments: ONE plan, a row per step (the step that is due carries "I paid: tell the factory…"), then what you told the factory. */
function Payments({ model, read, stand, money, legal, day, stepLabel, actions }: { model: OrderRecordViewModel; read: MoneyRead; stand: MoneyStand; money: (minor: number) => string; legal: (minor: number) => string; day: (iso: string | null) => string; stepLabel: (step: PlanStep) => string; actions?: OrderRecordActions }) {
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
            const when = stepDueOf(step)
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
                          <Send size={14} aria-hidden /> {page('money.notify')}
                        </Button>
                      )
                    ) : null}
                  </>
                }
              >
                <b>{stepLabel(step)}</b>
                {percent !== null ? <span className="is-muted"> · {page('money.percent', { percent })}</span> : null} · <b>{money(step.amount)}</b>
                <small>
                  {page(`money.dueWords.${when.key}`, { date: day(when.date) })}
                  {step.state === 'PART_PAID' ? ` · ${page('money.dueWords.partly', { paid: money(step.paid), open: money(stepOpen(step)) })}` : ''}
                </small>
              </Row>
            )
          })}
        </RowGroup>
      ) : null}
      {read.notices.length > 0 ? (
        <RowGroup title={page('money.noticesTitle')} count={read.notices.length}>
          {read.notices.map((notice) => (
            <Row key={notice.id} icon={<Send aria-hidden />} end={<Pill tone={NOTICE_TONE[notice.state]}>{page(`money.noticeState.${notice.state}`)}</Pill>}>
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
 * notice…", Cancel · Tell the factory. A notice changes nothing owed: the factory records the payment. Kept (owb-f1d, the lead's F1): the
 * optional proof of payment.
 */
function NoticeWindow({ window, money, stepLabel, totals, order, actions }: { window: NoticeWindowModel; money: (minor: number) => string; stepLabel: (step: PlanStep) => string; totals: MoneyRead['totals']; order: string; actions?: OrderRecordActions }) {
  const page = usePageWords()
  const picker = useRef<HTMLInputElement>(null) // owb-f1d
  const draft = window.draft
  const set = (patch: Partial<NoticeDraft>) => actions?.onNoticeDraft?.({ ...draft, ...patch })
  const problem = window.tried && window.problem ? page(window.problem) : null
  const mode = window.step ? (window.mode ?? 'step') : 'part'
  const figures: Metric[] = [
    { label: page('money.order'), value: money(totals.order) },
    { label: page('money.paid'), value: money(totals.paid) },
    { label: page('money.stillToPay'), value: <span className="fw-pord-fig is-owed">{money(totals.stillToPay)}</span> },
  ]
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
    >
      <MetricStrip metrics={figures} minTileWidth={120} />
      {window.failed ? <Banner tone="danger" title={window.failed} /> : null}
      {window.step ? (
        <div className="fw-pord-stack" role="radiogroup" aria-label={page('money.mode.label')}>
          <RadioCard
            name="notice-mode"
            value="step"
            checked={mode === 'step'}
            selected={mode === 'step'}
            onChange={() => actions?.onNoticeMode?.('step')}
            title={
              <>
                <Check size={16} aria-hidden /> {stepLabel(window.step)} · {money(stepOpen(window.step))}
              </>
            }
            description={page('money.mode.step')}
          />
          <RadioCard
            name="notice-mode"
            value="part"
            checked={mode === 'part'}
            selected={mode === 'part'}
            onChange={() => actions?.onNoticeMode?.('part')}
            title={
              <>
                <Hourglass size={16} aria-hidden /> {page('money.mode.partTitle')}
              </>
            }
            description={page('money.mode.part')}
          />
        </div>
      ) : null}
      {mode === 'part' ? (
        <Field label={page('money.field.amount')} error={problem && window.problem !== 'money.problem.day' ? problem : undefined}>
          <Input inputMode="decimal" value={draft.amount} placeholder="0" onChange={(event) => set({ amount: event.target.value })} />
        </Field>
      ) : problem && window.problem !== 'money.problem.day' ? (
        <Banner tone="warning" title={problem} />
      ) : null}
      <Field label={page('money.field.method')}>
        <SegmentedControl
          ariaLabel={page('money.field.method')}
          size="sm"
          wrap
          value={PAY_HOW.find((how) => page(`money.how.${how}`) === draft.method) ?? ''}
          options={PAY_HOW.map((how) => ({ value: how, label: page(`money.how.${how}`) }))}
          onChange={(value) => set({ method: page(`money.how.${value}`) })}
        />
      </Field>
      <div className="fw-pord-two">
        <Field label={page('money.field.paidOn')} error={problem && window.problem === 'money.problem.day' ? problem : undefined}>
          <Input type="date" value={draft.paidOn} onChange={(event) => set({ paidOn: event.target.value })} />
        </Field>
        <Field label={page('money.field.note')}>
          <Input value={draft.note} maxLength={200} placeholder={page('money.field.notePh')} onChange={(event) => set({ note: event.target.value })} />
        </Field>
      </div>
      {/* owb-f1d: the customer's own proof of payment (optional) — today's portal upload on the order; the notice names it. */}
      <Field label={page('money.field.file')} hint={page('money.file.hint')}>
        <span className="fw-pord-filepick">
          {window.file ? (
            <>
              <span className="fw-pord-strong">{window.file.name}</span>
              <Button size="sm" variant="quiet" heldReason={window.busy ? page('money.file.busy') : null} onClick={() => actions?.onNoticeFile?.(null)}>
                {page('money.file.remove')}
              </Button>
            </>
          ) : (
            <Button size="sm" variant="secondary" heldReason={window.fileHeld ?? null} onClick={() => picker.current?.click()}>
              {page('money.file.choose')}
            </Button>
          )}
          <input
            ref={picker}
            type="file"
            className="fw-sr"
            tabIndex={-1}
            aria-hidden
            accept="application/pdf,image/png,image/jpeg,image/webp"
            onChange={(event) => {
              const chosen = event.target.files?.[0] ?? null
              event.target.value = ''
              if (chosen) actions?.onNoticeFile?.(chosen)
            }}
          />
        </span>
      </Field>
      <p className="fw-pord-quiet">{page('money.windowNote')}</p>
    </WindowShell>
  )
}
