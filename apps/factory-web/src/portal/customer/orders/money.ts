import { z } from 'zod'
import { payToSchema } from '../documents/api'
import { ADDS_UP_KEYS } from '@nexus/factory-domain/sales/portal-orders/money'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'

/**
 * owb-po6.2 (plan § 5m; owb-po-server § Shape "MONEY") — the order's money for a price holder: `GET /portal/sales-orders/:orderId/money`
 * (price grain only; 403 without — the customer's Designer never reads it) and "I paid: tell the factory…" (`POST …/payment-notices`,
 * `portal.payments.notify`). A notice changes NOTHING owed: only the factory records a payment. Parsed with the page's own schema;
 * every amount in minor units. Until the server's read lands (or when it is refused) the Money tab keeps its round-1 cards.
 */

const STEP_KINDS = ['DEPOSIT', 'MILESTONE', 'REST'] as const
/** The rest's id in the plan (the server's REST_STEP_ID): no deposit request and no milestone stand behind it. */
export const REST_STEP = 'REST'
const STEP_STATES = ['PAID', 'PART_PAID', 'DUE', 'LATE', 'LATER'] as const
// Next round 2026-12-18 (A4): the server's own list (+ never billed, written off, paid too much), so the two never drift apart.
const ADDS_UP = ADDS_UP_KEYS

export const moneySchema = z.object({
  currency: z.string(),
  // owb-po-lm4: `payments` — how many payments the factory recorded (the Paid tile's line "2 payments"); absent from an older answer.
  totals: z.object({ order: z.number(), invoiced: z.number(), paid: z.number(), stillToPay: z.number(), payments: z.number().optional().catch(undefined) }),
  /** The order total is without VAT: VAT is added later (absent from an older answer: no). */
  vatLater: z.boolean().optional(),
  /** The transport no invoice asks yet, without VAT: a known sum, or a price for each delivery or box. */
  transport: z
    .object({ amount: z.number().nullish(), per: z.enum(['ALL', 'DELIVERY', 'BOX']) })
    .nullish()
    .transform((asked) => (asked && typeof asked.amount === 'number' ? { amount: asked.amount, per: asked.per } : null)),
  addsUp: z.array(z.object({ key: z.enum(ADDS_UP), amount: z.number() })).catch([]),
  plan: z.array(
    z.object({
      id: z.string(),
      kind: z.enum(STEP_KINDS),
      percent: z.number().nullable(),
      amount: z.number(),
      due: z.string().nullable(),
      state: z.enum(STEP_STATES),
      paid: z.number(),
      noticeOpen: z.boolean(),
    }),
  ),
  invoices: z.array(z.object({ id: z.string(), kind: z.enum(['INVOICE', 'DEPOSIT_INVOICE', 'CREDIT_NOTE']), number: z.string(), date: z.string(), amount: z.number(), open: z.number(), documentId: z.string().nullable(), orders: z.number().optional() })),
  notices: z.array(z.object({ id: z.string(), stepId: z.string().nullable(), amount: z.number(), paidOn: z.string(), state: z.enum(['OPEN', 'RECORDED', 'DISMISSED']) })),
  may: z.object({ notify: z.boolean() }),
  /** Where to pay by bank transfer while something is still to pay (`bank` null: the factory has no account on record). */
  pay: z.object({ bank: payToSchema.nullable(), reference: z.string() }).nullable().optional().catch(undefined),
})
export type MoneyRead = z.infer<typeof moneySchema>
export type PlanStep = MoneyRead['plan'][number]

export const fetchMoney = (api: ApiClient, orderId: string, signal?: AbortSignal): Promise<MoneyRead> =>
  api.get(`/portal/sales-orders/${encodeURIComponent(orderId)}/money`, { schema: moneySchema, signal })

export interface NoticeBody {
  stepId: string | null
  amount: number
  paidOn: string
  method?: string
  note?: string
  /** owb-f1d: the customer's own proof of payment (an AVAILABLE file of their party, uploaded on the order); absent: none. */
  fileId?: string
}
const noticeSchema = z.object({ id: z.string(), stepId: z.string().nullable(), amount: z.number(), paidOn: z.string(), state: z.string() })

export const sendPaymentNotice = (api: ApiClient, orderId: string, body: NoticeBody, idempotencyKey: string = newIdempotencyKey()) =>
  api.post(`/portal/sales-orders/${encodeURIComponent(orderId)}/payment-notices`, { body, schema: noticeSchema, idempotencyKey })

// ── pure ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** The ONE step that is due now (late first, then due, then part paid), or null: the only one that carries "I paid: tell the factory…". */
export function dueStepOf(plan: readonly PlanStep[]): PlanStep | null {
  return plan.find((step) => step.state === 'LATE') ?? plan.find((step) => step.state === 'DUE') ?? plan.find((step) => step.state === 'PART_PAID') ?? null
}

/** What is still open on a step (never below 0). */
export const stepOpen = (step: Pick<PlanStep, 'amount' | 'paid'>): number => Math.max(0, step.amount - step.paid)

/** The day a step's open notice was sent (the newest OPEN notice on it), or null. */
export function toldOn(read: Pick<MoneyRead, 'notices'>, stepId: string): string | null {
  const open = read.notices.filter((notice) => notice.stepId === stepId && notice.state === 'OPEN').sort((a, b) => b.paidOn.localeCompare(a.paidOn))
  return open[0]?.paidOn ?? null
}

/** The notice window's typed fields. */
export interface NoticeDraft {
  amount: string
  paidOn: string
  method: string
  note: string
}

/** A typed amount in minor units ("1.234,50", "1234.5", "€ 80") — null when it is not an amount. */
export function minorOf(text: string): number | null {
  const plain = text.replace(/[^\d.,]/g, '')
  if (!plain) return null
  // The last separator with one or two digits after it is the decimal one; every other separator groups thousands.
  const match = /^(.*?)[.,](\d{1,2})$/.exec(plain)
  const whole = (match ? match[1]! : plain).replace(/[.,]/g, '')
  const cents = match ? match[2]!.padEnd(2, '0') : '00'
  if (!/^\d+$/.test(whole || '0')) return null
  const minor = Number(whole || '0') * 100 + Number(cents)
  return Number.isSafeInteger(minor) ? minor : null
}

/** Why the notice cannot be sent yet (a key of the page's words), or null. Never above what is open on the step (the server refuses it too). */
export function noticeProblem(draft: NoticeDraft, step: Pick<PlanStep, 'amount' | 'paid'> | null, today: string): 'money.problem.amount' | 'money.problem.tooMuch' | 'money.problem.day' | 'money.problem.long' | null {
  const minor = minorOf(draft.amount)
  if (minor === null || minor <= 0) return 'money.problem.amount'
  if (step && minor > stepOpen(step)) return 'money.problem.tooMuch'
  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.paidOn) || draft.paidOn > today) return 'money.problem.day'
  if (draft.note.length > 2000 || draft.method.length > 100) return 'money.problem.long'
  return null
}

/** The body the window sends (no empty optional field; owb-f1d: the proof's file id when one was uploaded). owb-po-lm4: the rest has no
 *  step of its own on the server (`REST`): it is sent as none. */
export function noticeBodyOf(draft: NoticeDraft, stepId: string | null, fileId: string | null = null): NoticeBody {
  return {
    ...(fileId ? { fileId } : {}),
    stepId: stepId === REST_STEP ? null : stepId,
    amount: minorOf(draft.amount) ?? 0,
    paidOn: draft.paidOn,
    ...(draft.method.trim() ? { method: draft.method.trim() } : {}),
    ...(draft.note.trim() ? { note: draft.note.trim() } : {}),
  }
}

// ── owb-po-lm4 (LOOK MATCH; prototype rec.js moneyHead / moneyTab / payPlan): the tab's sentences, from the money read alone ─────────
/** Where the order's money stands: no price yet · cancelled · settled · open (something is still to pay). */
export type MoneyStand = 'noPrice' | 'cancelled' | 'settled' | 'open'
/** The design's tones of the money parts (DS group tones). */
export type MoneyTone = 'slate' | 'blue' | 'emerald' | 'yellow'

/** The steps that are asked now and still open (late, due, part paid); they tint the tab yellow. An invoice asks from the day it is written. */
export const dueNowOf = (plan: readonly PlanStep[]): PlanStep[] => plan.filter((step) => step.state === 'LATE' || step.state === 'DUE' || step.state === 'PART_PAID')

/** Whether its day to pay came (none: now). "Due now" is said only then: an invoice is open before its day, and may be paid early. */
export const dayCame = (step: Pick<PlanStep, 'due'>, today: string): boolean => step.due === null || step.due <= today

/** What is asked of a step: all that is open on it; of the rest, no more than its invoices still ask (an order may be invoiced in parts). */
export function askedOf(read: Pick<MoneyRead, 'invoices'>, step: PlanStep): number {
  if (step.kind !== 'REST') return stepOpen(step)
  return Math.min(stepOpen(step), read.invoices.reduce((sum, invoice) => sum + (invoice.kind === 'INVOICE' ? invoice.open : 0), 0))
}

/** What "Still to pay" says under its sum: what is due now, else the next day with its sum, else nothing is asked yet. */
export function dueHintOf(read: Pick<MoneyRead, 'plan' | 'invoices'>, today: string): { readonly key: 'dueNow' | 'dueBy' | 'notDue'; readonly amount: number; readonly date: string | null } {
  const sum = (steps: readonly PlanStep[]) => steps.reduce((total, step) => total + askedOf(read, step), 0)
  const asked = dueNowOf(read.plan)
  const now = sum(asked.filter((step) => dayCame(step, today)))
  if (now > 0) return { key: 'dueNow', amount: now, date: null }
  const next = asked.flatMap((step) => (step.due ? [step.due] : [])).sort()[0]
  return next ? { key: 'dueBy', amount: sum(asked.filter((step) => step.due === next)), date: next } : { key: 'notDue', amount: 0, date: null }
}

/** The plan's steps still to pay (every step not paid). */
export const stepsLeftOf = (plan: readonly PlanStep[]): number => plan.filter((step) => step.state !== 'PAID').length

export function moneyStandOf(read: Pick<MoneyRead, 'totals' | 'plan'>, status: string): MoneyStand {
  if (status === 'CANCELLED') return 'cancelled'
  if (read.totals.order <= 0) return 'noPrice'
  if (read.totals.stillToPay <= 0 || (read.plan.length > 0 && read.plan.every((step) => step.state === 'PAID'))) return 'settled'
  return 'open'
}

/** The tab's tone: grey without a price or cancelled, green settled, yellow while a step is due, else blue. */
export function moneyToneOf(read: Pick<MoneyRead, 'plan'>, stand: MoneyStand): MoneyTone {
  if (stand === 'noPrice' || stand === 'cancelled') return 'slate'
  if (stand === 'settled') return 'emerald'
  return dueNowOf(read.plan).length > 0 ? 'yellow' : 'blue'
}

/** A step's name: the deposit, the rest on the invoice (or "on the invoice" when it is the only step), payment n. */
export function stepNameOf(plan: readonly PlanStep[], step: PlanStep): { readonly key: 'DEPOSIT' | 'REST' | 'ONLY' | 'MILESTONE'; readonly n: number } {
  const n = plan.filter((entry) => entry.kind === step.kind).indexOf(step) + 1
  if (step.kind === 'REST') return { key: plan.length === 1 ? 'ONLY' : 'REST', n }
  return { key: step.kind, n }
}

/** A step's share of the order in % (the read's, else its amount over the order total), or null without a total. */
export const stepPercentOf = (step: Pick<PlanStep, 'percent' | 'amount'>, orderTotal: number): number | null => step.percent ?? (orderTotal > 0 ? Math.round((step.amount * 100) / orderTotal) : null)

/** One step in the tab's sentence ("deposit € 324 open, due now"): a key of `money.part.*` and its facts. */
export interface HeadPart {
  readonly key: 'PAID' | 'PART_PAID' | 'DUE' | 'LATE' | 'LATER_DAY' | 'LATER_INVOICE' | 'LATER'
  readonly step: PlanStep
  readonly open: number
  readonly date: string | null
}

export function headPartsOf(read: Pick<MoneyRead, 'plan' | 'invoices'>, today: string): HeadPart[] {
  return read.plan.map((step) => {
    const open = step.state === 'DUE' || step.state === 'LATE' ? askedOf(read, step) : stepOpen(step)
    switch (step.state) {
      case 'PAID':
        return { key: 'PAID' as const, step, open, date: null }
      case 'PART_PAID':
        return { key: 'PART_PAID' as const, step, open, date: null }
      case 'DUE':
        return dayCame(step, today) ? { key: 'DUE' as const, step, open, date: null } : { key: 'LATER_DAY' as const, step, open, date: step.due }
      case 'LATE':
        return { key: 'LATE' as const, step, open, date: step.due }
      default:
        return { key: step.due ? ('LATER_DAY' as const) : step.kind === 'REST' ? ('LATER_INVOICE' as const) : ('LATER' as const), step, open, date: step.due }
    }
  })
}

/** The plan in one line: a deposit share and the rest on the invoice · all with the order · all on the invoice · n steps · none. */
export function planLineOf(plan: readonly PlanStep[], orderTotal: number): { readonly key: 'split' | 'all' | 'invoice' | 'steps' | 'none'; readonly percent?: number; readonly count?: number } {
  if (plan.length === 0) return { key: 'none' }
  if (plan.some((step) => step.kind === 'MILESTONE')) return { key: 'steps', count: plan.length }
  const deposits = plan.filter((step) => step.kind === 'DEPOSIT')
  const rest = plan.some((step) => step.kind === 'REST')
  if (deposits.length === 0) return { key: 'invoice' }
  if (!rest) return { key: 'all' }
  const percent = deposits.reduce((sum, step) => sum + (stepPercentOf(step, orderTotal) ?? 0), 0)
  return { key: 'split', percent }
}

/** When a step is due, in words (a key of `money.dueWords.*`): received · with the order: now · now · was due · due on a day · on the invoice. */
export function stepDueOf(step: PlanStep, today: string): { readonly key: 'PAID' | 'DEPOSIT_DUE' | 'DUE' | 'LATE' | 'LATER_DAY' | 'LATER_INVOICE' | 'LATER'; readonly date: string | null } {
  if (step.state === 'PAID') return { key: 'PAID', date: null }
  if (step.state === 'LATE' || (step.state === 'PART_PAID' && step.due !== null && step.due < today)) return { key: 'LATE', date: step.due }
  if ((step.state === 'DUE' || step.state === 'PART_PAID') && dayCame(step, today)) return { key: step.kind === 'DEPOSIT' ? 'DEPOSIT_DUE' : 'DUE', date: null }
  if (step.due) return { key: 'LATER_DAY', date: step.due }
  return { key: step.kind === 'REST' ? 'LATER_INVOICE' : 'LATER', date: null }
}

/** An invoice's payment: paid · part paid · open (a credit note: none). */
export function invoicePayOf(invoice: Pick<MoneyRead['invoices'][number], 'kind' | 'amount' | 'open'>): 'PAID' | 'PART' | 'OPEN' | null {
  if (invoice.kind === 'CREDIT_NOTE') return null
  if (invoice.open <= 0) return 'PAID'
  return invoice.open < invoice.amount ? 'PART' : 'OPEN'
}
