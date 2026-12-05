import type { MilestoneKind, Order, Schedule } from '../../api' // owr-b-77 (F17 W14): a row in words
import type { PlanAct, PlanModel, PlanRow } from './plan'

/**
 * owr-s2-37a step 4 (look round 6 S2-15; prototype rec.js:663-673 moneyTab "Payments") — the payment plan on the design face, from the
 * SAME plan (plan.ts: its acts, rights and holds unchanged):
 *  - ask   the head's ONE button "Ask <customer> for the payment" (rec.js:673 `payAskAgain`): the first open row's "Send the page" — the
 *          customer's pay page is how the factory asks for the money. That row no longer repeats it.
 *  - rows  each row's ONE act is "Record a payment…" where the plan offers it (rec.js:664 `opay`), else the plan's own pick (Accept short
 *          first when it is the ONE act; Open for payment; Record payment… on its invoice); the other acts stay in the row's own menu.
 * A closed or cancelled order: no ask, the rows as the plan made them (no act on any row).
 */
export interface DesignPlan {
  readonly ask: { readonly row: PlanRow; readonly act: PlanAct } | null
  readonly rows: readonly PlanRow[]
}

const AFTER_RECORD: readonly PlanAct['id'][] = ['open', 'payInvoice']

export function designPlanOf(plan: Pick<PlanModel, 'rows' | 'final'>): DesignPlan {
  if (plan.final) return { ask: null, rows: plan.rows }
  let ask: DesignPlan['ask'] = null
  const rows: PlanRow[] = []
  for (const row of plan.rows) {
    const acts = [row.act, ...row.more].filter((act): act is PlanAct => act !== null)
    const send: PlanAct | undefined = ask === null && !row.done ? acts.find((act) => act.id === 'send') : undefined
    if (send) ask = { row, act: send }
    const left = acts.filter((act) => act !== send)
    const own = row.act && row.act !== send ? row.act : null
    const act = own?.id === 'ACCEPT_SHORT' ? own : (left.find((entry) => entry.id === 'record') ?? own ?? left.find((entry) => AFTER_RECORD.includes(entry.id)) ?? null)
    rows.push({ ...row, act, more: left.filter((entry) => entry !== act) })
  }
  return { ask, rows }
}

// ---- owr-b-77 (F17 W14; P rec.js:622 payPlan's labels, rec.js:664 dueWord): a payment row in the design's words, without the price grain ----

/** The rest step's own kinds (P's one rest step; ON_DELIVERY is the real app's third). */
export type RestKind = Exclude<MilestoneKind, 'DEPOSIT'>
const REST_KINDS: readonly string[] = ['ON_INVOICE', 'BEFORE_SHIPPING', 'ON_DELIVERY']

/** The small line under a row's name, as P's dueWord says it (keys of `owr.money.due.*`, order-record-flow). */
export type WordsDue =
  | { readonly key: 'received' | 'depositNow' | 'depositAsked' | 'beforeShipNow' | 'beforeShip' }
  | { readonly key: 'terms' | 'termsNow'; readonly terms: string }
  | { readonly key: 'beforeShipAbout'; readonly day: string }

export interface WordsRow {
  /** "Rest on the invoice" / "Rest before shipping" / "Rest on delivery" (`owr.money.rest.*`); null: the plan's own name stays. */
  readonly rest: RestKind | null
  /** null: the plan's own due words stay. */
  readonly due: WordsDue | null
}

/**
 * owr-b-77 (F17 W14) — a step's own part of the payment terms, found by its share in the terms' words ("30 % with the order, 70 % 30 days
 * after the invoice" → the 70 % step: "30 days after the invoice"); terms that name no share are the whole plan's, so they are the step's
 * own only when the plan has ONE step. Its first letter small (P's `terms.toLowerCase()`; the rest as written: "RiBa" stays). null: not
 * found — never a guess.
 */
export function stepTermsOf(terms: string | null, share: string | null, onlyStep: boolean): string | null {
  const text = terms?.trim() ?? ''
  if (text === '') return null
  const parts = text.split(/(?<!\d),\s*(?=\d+(?:[.,]\d+)?\s*%)/).map((part) => /^(\d+(?:[.,]\d+)?)\s*%\s*(.+)$/.exec(part.trim()))
  const pct = share === null ? Number.NaN : Number(share)
  const own = parts.every((part) => part === null) ? (onlyStep ? text : null) : (parts.find((part) => part !== null && Number(part[1]!.replace(',', '.')) === pct)?.[2]?.trim() ?? null)
  return own ? own.charAt(0).toLocaleLowerCase() + own.slice(1) : null
}

/**
 * owr-b-77 (F17 W14; P rec.js:622 + rec.js:664) — each row of the plan in the design's words, for a reader WITHOUT the price grain (the
 * price readers keep today's words: rule b). By the row's anchor:
 *  rest  the rest step's name when a deposit is in the plan and the rest is its ONE other step: "Rest on the invoice", "Rest before
 *        shipping", "Rest on delivery" (no deposit: the plan's own "On the invoice", "Before shipping" are P's words already); a step
 *        renamed by hand keeps its name.
 *  due   a paid step "Received in full" (one accepted short is not: the plan's words stay, its missing part still owed); the deposit
 *        "Due with the order: now" while its request is open, "Asked when the order is confirmed" while the order waits for its yes; the
 *        rest on the invoice / on delivery "Due {terms}", once its goods invoice is issued "Due now: {terms}" (the step's own part of the
 *        payment terms, stepTermsOf; not found: the plan's words stay); the rest before shipping "Due now, before it ships" once opened for
 *        payment, else "Due before it ships · about {day}" (the step's due day, else the promised day). Waived and not-owed rows, and an
 *        extra deposit not paid, keep the plan's words.
 */
export function wordsRowsOf(rows: readonly PlanRow[], read: { readonly order: Pick<Order, 'status' | 'paymentTerms' | 'promiseDate'>; readonly schedule: Pick<Schedule, 'requests'> | null }): ReadonlyMap<string, WordsRow> {
  const { order, schedule } = read
  const steps = rows.filter((row) => row.step !== null)
  const deposit = rows.some((row) => row.kind === 'DEPOSIT')
  const rests = steps.filter((row) => REST_KINDS.includes(row.kind))
  const dueOf = (row: PlanRow): WordsDue | null => {
    if (row.pill.word.key === 'moneyTab.plan.pill.PAID') {
      const accepted = row.request ? (schedule?.requests?.find((entry) => entry.id === row.request!.id)?.acceptedShort ?? null) : null
      return accepted ? null : { key: 'received' }
    }
    if (row.done) return null // waived, not owed
    if (row.kind === 'DEPOSIT') return row.request?.status === 'OPEN' ? { key: 'depositNow' } : order.status === 'PENDING_APPROVAL' ? { key: 'depositAsked' } : null
    if (row.kind === 'BEFORE_SHIPPING') {
      if (row.request?.status === 'OPEN') return { key: 'beforeShipNow' }
      const day = row.step?.dueDate ?? order.promiseDate
      return day ? { key: 'beforeShipAbout', day } : { key: 'beforeShip' }
    }
    if (row.kind === 'ON_INVOICE' || row.kind === 'ON_DELIVERY') {
      const terms = stepTermsOf(order.paymentTerms, row.step?.sharePct ?? null, steps.length === 1)
      return terms === null ? null : row.invoice ? { key: 'termsNow', terms } : { key: 'terms', terms }
    }
    return null // an extra deposit not paid
  }
  const words = new Map<string, WordsRow>()
  for (const row of rows) {
    const rest = deposit && rests.length === 1 && rests[0] === row && row.step?.byHand?.act !== 'RENAME_STEP' ? (row.kind as RestKind) : null
    words.set(row.anchor, { rest, due: dueOf(row) })
  }
  return words
}

/**
 * owr-s4-f9 (OFFICE-ORDERS row 32): the plan row a customer's "I paid" notice names — its step (a milestone) or its payment request (the
 * read's `step.id` is the one or the other); null: none (no step named, or a step not on this plan).
 */
export function noticeRowOf<Row extends Pick<PlanRow, 'step' | 'request'>>(notice: { readonly step: { readonly id: string } | null }, rows: readonly Row[]): Row | null {
  const id = notice.step?.id
  return id ? (rows.find((row) => row.step?.id === id || row.request?.id === id) ?? null) : null
}
