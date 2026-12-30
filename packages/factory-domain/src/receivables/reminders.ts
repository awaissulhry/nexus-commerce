import { saidAlways } from '../core/errors'
import type { CheckResult } from '../core/overrides'
import type { MinorUnits } from '../core/money'
import { Dec } from '../tax/decimal'
import type { BusinessDate } from '../core/time'
import { statutoryInterest, type ReferenceRate } from './interest'
import type { LadderStep, LateInterestMode, OwnText, ReminderAction } from './ladder'
import { addDays, daysBetween, type OpenInstalment } from './ledger'

/**
 * The reminder ladder's plan for ONE customer of one company (B-W2a-55; FIN-111; design finance.receivables "Reminders to
 * approve": "Reminders the ladder prepared; a person approves them"), pure. The API runs it inside one command under the
 * customer's advisory lock: when a timer of the ladder fires (platform/timers, kind PAYMENT_REMINDER, one per open
 * invoice), once a day, and after the customer's invoices or payments change.
 *
 * Per open INSTALMENT of each open invoice (a TD01 or TD24 with something open; B-W2b-21: an invoice paid in several
 * instalments climbs the ladder once per instalment, each from its own due date):
 *   reached    the highest step whose day (the instalment's due date + offsetDays) has come
 *   covered    the highest level of a reminder that covered the instalment and is not CANCELLED (PREPARED, APPROVED,
 *              SENT or SKIPPED: a person skipped that level on purpose); a cancelled reminder covers nothing. A ladder
 *              reminder of level L covered, on each invoice it names, the instalments whose highest step reached on the
 *              day it was prepared was L (exactly what it claimed); a reminder by hand, or one whose level the ladder no
 *              longer has, covered every instalment of its invoices
 *   due        reached above covered: the instalment goes into the customer's reminder of that level (lower levels it
 *              jumped are not sent: the latest step speaks for them)
 * One reminder per customer and level is open (PREPARED or APPROVED) at a time: an instalment that reaches a level while
 * one is open waits for it to be sent, skipped or cancelled. A group under the company's minimum amount waits too, and so
 * does an invoice whose order has a deposit paid without a deposit invoice (fiscal document NONE) not yet placed on it
 * (B-W2a-61: the money is the customer's already; Payments carries it onto the invoice, then the ladder goes on).
 * A ladder reminder of level L claims, on each invoice, what is open on the instalments whose highest step reached is L
 * (a reminder by hand: all that is open), with the late-payment interest when the rule is AGREED (the agreed rate) or
 * STATUTORY (./interest.ts: the half-year rates finance recorded; a half-year without its rate: no amount). An open
 * reminder whose claim changed (paid or credited since it was prepared) is CANCELLED and prepared again with today's
 * figures, so a person never approves an amount that is no longer owed.
 *
 * Timers: each open invoice keeps at most one per step offset (`PAYMENT_REMINDER:+7d`): one per level due now that may be
 * prepared (fires today), and the earliest step to come among its instalments (fires on its day; the pass it wakes plans
 * the next one).
 */

export const PAYMENT_REMINDER_TIMER = 'PAYMENT_REMINDER'

export const REMINDER_STATUSES = ['PREPARED', 'APPROVED', 'SENT', 'SKIPPED', 'CANCELLED'] as const
export type ReminderStatus = (typeof REMINDER_STATUSES)[number]
export const OPEN_REMINDER_STATUSES: readonly ReminderStatus[] = ['PREPARED', 'APPROVED']

export interface OpenInvoice {
  readonly id: string
  readonly number: string
  readonly issueDate: BusinessDate
  readonly currency: string
  readonly dueDateKnown: boolean
  readonly instalments: readonly OpenInstalment[]
  /** B-W2b-21: its order has a PAID deposit request without a deposit invoice (NONE) whose money is not carried onto an invoice yet. */
  readonly depositToCarry?: boolean
}

export interface KnownReminder {
  readonly id: string
  readonly level: number
  readonly status: ReminderStatus
  readonly invoiceIds: readonly string[]
  readonly amountDue: MinorUnits
  readonly currency: string
  /** The business day it was prepared. */
  readonly preparedOn: BusinessDate
  /** Prepared by a person (claims all that was late), not by the ladder. */
  readonly byHand: boolean
  /** The oldest day it asks for: one by hand from before that day was a friendly note, and asks for all that was open. */
  readonly oldestDueDate?: BusinessDate | undefined
  /** SENT by mail: WAITS, it has not left yet; NOT_HEARD, it never reached them (it failed, came back or was taken back). Absent: it went. */
  readonly mail?: 'WAITS' | 'NOT_HEARD' | undefined
  /** SENT: the business day somebody pressed it. */
  readonly sentOn?: BusinessDate | undefined
  /** The day its mail left, when that was later than the day it was sent: the next step keeps its distance from this day. */
  readonly leftOn?: BusinessDate | undefined
}

export interface InterestRule {
  readonly mode: LateInterestMode
  readonly agreedPct: string | null
  /** STATUTORY: the half-year reference rates finance recorded (none: no statutory amount). */
  readonly rates?: readonly ReferenceRate[]
}

export interface ReminderLine {
  readonly invoiceId: string
  readonly number: string
  readonly issueDate: BusinessDate
  /** The oldest instalment it claims. */
  readonly dueDate: BusinessDate
  readonly dueDateKnown: boolean
  readonly claimed: MinorUnits
  /** Days late on `dueDate` (negative: not due yet). */
  readonly daysLate: number
  readonly interest: MinorUnits | null
  /** STATUTORY: the half-years of the delay without a rate (then no interest amount at all). */
  readonly interestMissing?: readonly BusinessDate[]
}

export interface PlannedReminder {
  readonly level: number
  readonly action: ReminderAction
  readonly template: string | null
  /** The step's own words (the company's), when it has them. */
  readonly ownText?: OwnText | null
  readonly offsetDays: number | null
  readonly currency: string
  readonly invoiceIds: readonly string[]
  readonly lines: readonly ReminderLine[]
  readonly amountDue: MinorUnits
  readonly interestAmount: MinorUnits | null
  readonly oldestDueDate: BusinessDate
  /** STATUTORY: the half-years without a rate that left the reminder without an interest amount. */
  readonly interestMissing?: readonly BusinessDate[]
}

export const WAIT_REASONS = {
  OPEN_REMINDER: saidAlways("A reminder of this level is already waiting for the customer: it goes out (or is skipped) first.", 'Per questo cliente aspetta già un sollecito di questo livello: prima parte quello, o lo salti.'),
  UNDER_MINIMUM: saidAlways("What is due is below the company's minimum amount for a reminder.", 'Quello che manca è meno della somma minima per un sollecito.'),
  DEPOSIT_TO_CARRY: saidAlways('A deposit paid without a deposit invoice waits to be placed on this invoice (Payments › carry the deposit): until then the customer may owe less than it shows.', 'Un acconto pagato senza fattura aspetta di andare su questa fattura: fino ad allora il cliente potrebbe dovere meno di così.'),
  MAIL_WAITS: saidAlways('The mail of the last reminder has not left yet: the next one comes after it.', 'La mail dell’ultimo sollecito non è ancora partita: il prossimo viene dopo.'),
  MAIL_LATE: saidAlways('The mail of the last reminder left later than the day it was sent: the customer keeps the same number of days before the next one.', 'La mail dell’ultimo sollecito è partita più tardi: il cliente ha gli stessi giorni prima del prossimo.'),
} as const
export type WaitReason = keyof typeof WAIT_REASONS

export interface WantedReminderTimer {
  readonly invoiceId: string
  readonly level: number
  readonly offsetDays: number
  /** The due date the ladder follows (the timer's date). */
  readonly dueDate: BusinessDate
  /** The day it fires (its start, Europe/Rome). */
  readonly fireOn: BusinessDate
}

export interface LadderPlan {
  /** Open reminders whose claim changed: cancelled, then prepared again with today's figures. */
  readonly cancel: readonly { readonly reminderId: string; readonly reason: string }[]
  /** The reminders to prepare now (only when asked: a timer fired). */
  readonly prepare: readonly PlannedReminder[]
  /** Invoices due at a level that wait, and why. */
  readonly waiting: readonly { readonly invoiceId: string; readonly level: number; readonly reason: WaitReason }[]
  /** The timers each open invoice should have. */
  readonly timers: readonly WantedReminderTimer[]
}

export const STALE_REASON = 'Paid or credited since it was prepared: what it asks is no longer what is due. The ladder prepares it again with the open amounts.'
export const HEARD_REASON = 'The mail of the same step went to the customer after all (somebody sent it again): one of a step is enough.'
export const SETTLED_REASON = 'Paid or credited since it was prepared: nothing it names is open any more.'

/** The highest step whose day has come for a due date (null: none yet). */
export function reachedStep(ladder: readonly LadderStep[], dueDate: BusinessDate, today: BusinessDate): LadderStep | null {
  let reached: LadderStep | null = null
  for (const step of ladder) if (addDays(dueDate, step.offsetDays) <= today) reached = step
  return reached
}

/** A reminder that counts: not cancelled, and its mail did not fail to reach the customer. */
const heard = (reminder: KnownReminder): boolean => reminder.status !== 'CANCELLED' && reminder.mail !== 'NOT_HEARD'

/** The highest level of a reminder (not CANCELLED) that names the invoice; 0: none (a reminder by hand's next level). */
export function coveredLevel(invoiceId: string, reminders: readonly KnownReminder[]): number {
  let level = 0
  for (const reminder of reminders) if (heard(reminder) && reminder.invoiceIds.includes(invoiceId) && reminder.level > level) level = reminder.level
  return level
}

/** What a reminder claims by: a step of the ladder; LATE, by hand: whatever is past its day; null (a level the ladder no longer has, a note by hand from before the day): all that is open. */
export type ClaimStep = Pick<LadderStep, 'level'> | 'LATE' | null
const claimStepOf = (reminder: Pick<KnownReminder, 'level' | 'byHand' | 'oldestDueDate' | 'preparedOn'>, ladder: readonly LadderStep[]): LadderStep | 'LATE' | null => (reminder.byHand ? (reminder.oldestDueDate !== undefined && reminder.oldestDueDate >= reminder.preparedOn ? null : 'LATE') : (ladder.find((step) => step.level === reminder.level) ?? null))
const claims = (step: ClaimStep, ladder: readonly LadderStep[], dueDate: BusinessDate, day: BusinessDate): boolean => (step === null ? true : step === 'LATE' ? dueDate < day : reachedStep(ladder, dueDate, day)?.level === step.level)

/** Whether a reminder claimed (so covers) the instalment due on `dueDate` of an invoice it names (see the file's comment). */
export function coversInstalment(reminder: KnownReminder, invoiceId: string, dueDate: BusinessDate, ladder: readonly LadderStep[]): boolean {
  if (!heard(reminder) || !reminder.invoiceIds.includes(invoiceId)) return false
  return claims(claimStepOf(reminder, ladder), ladder, dueDate, reminder.preparedOn)
}

/** The highest level of a reminder (not CANCELLED) that covered one instalment of an invoice; 0: none. */
export function instalmentCoveredLevel(invoiceId: string, dueDate: BusinessDate, reminders: readonly KnownReminder[], ladder: readonly LadderStep[]): number {
  let level = 0
  for (const reminder of reminders) if (reminder.level > level && coversInstalment(reminder, invoiceId, dueDate, ladder)) level = reminder.level
  return level
}

/**
 * Whether all that an open reminder asks for was asked already by a reminder of the same step that went out or waits to go. (Its
 * mail failed, the step was prepared again, and somebody sent the failed mail once more.) One by hand is a person's own word: only what left
 * after it was written, or was pressed after its own mail failed, makes it one too many.
 */
export function askedAlready(reminder: KnownReminder, reminders: readonly KnownReminder[], invoices: ReadonlyMap<string, OpenInvoice>, ladder: readonly LadderStep[]): boolean {
  const gone = reminders.filter((other) => other.id !== reminder.id && other.status === 'SENT' && other.level === reminder.level && other.currency === reminder.currency && (!reminder.byHand || other.mail === 'WAITS' || (other.leftOn ?? '') >= reminder.preparedOn || (reminder.sentOn !== undefined && (other.sentOn ?? '') >= reminder.sentOn)))
  if (gone.length === 0) return false
  const step = claimStepOf(reminder, ladder)
  const asked = reminder.invoiceIds.flatMap((id) => {
    const invoice = invoices.get(id)
    return invoice ? claimedInstalments(invoice, step, ladder, reminder.preparedOn).map((instalment) => ({ id, dueDate: instalment.dueDate })) : []
  })
  return asked.length > 0 && asked.every(({ id, dueDate }) => gone.some((other) => coversInstalment(other, id, dueDate, ladder)))
}

/** Late-payment interest at an agreed yearly rate on an amount late `days` days: amount × rate / 100 × days / 365, half up. */
export function agreedInterest(open: MinorUnits, agreedPct: string, days: number): MinorUnits {
  if (days <= 0 || open <= 0) return 0
  return Number.parseInt(new Dec(open).times(new Dec(agreedPct)).times(days).dividedBy(36_500).toDecimalPlaces(0, Dec.ROUND_HALF_UP).toFixed(0), 10)
}

/** The open instalments a reminder claims on one invoice on `day`: those whose highest step reached is `step` (LATE: past their day; null: every open one). */
export function claimedInstalments(invoice: OpenInvoice, step: ClaimStep, ladder: readonly LadderStep[], day: BusinessDate): OpenInstalment[] {
  return invoice.instalments.filter((instalment) => instalment.open > 0 && claims(step, ladder, instalment.dueDate, day))
}

/** The interest on the instalments claimed, by the company's rule (AGREED, STATUTORY), as of `today`; null: none or no amount. */
function interestOn(claimed: readonly OpenInstalment[], today: BusinessDate, interest: InterestRule): { amount: MinorUnits | null; missing: BusinessDate[] } {
  if (interest.mode === 'AGREED' && interest.agreedPct) return { amount: claimed.reduce((sum, instalment) => sum + agreedInterest(instalment.open, interest.agreedPct!, daysBetween(instalment.dueDate, today)), 0), missing: [] }
  if (interest.mode !== 'STATUTORY') return { amount: null, missing: [] }
  let amount = 0
  const missing = new Set<BusinessDate>()
  for (const instalment of claimed) {
    const statutory = statutoryInterest(instalment.open, instalment.dueDate, today, interest.rates ?? [])
    if (statutory.amount === null) for (const start of statutory.missing) missing.add(start)
    else amount += statutory.amount
  }
  return missing.size > 0 ? { amount: null, missing: [...missing].sort() } : { amount, missing: [] }
}

/** What a reminder claims on one invoice: the open instalments of its step (LATE: by hand), with the interest. */
export function claimLine(invoice: OpenInvoice, step: ClaimStep, ladder: readonly LadderStep[], today: BusinessDate, interest: InterestRule): ReminderLine | null {
  const claimed = claimedInstalments(invoice, step, ladder, today)
  if (claimed.length === 0) return null
  const dueDate = claimed[0]!.dueDate
  // No day to pay stands on it: nothing says from when it is late.
  const charged = invoice.dueDateKnown ? interestOn(claimed, today, interest) : { amount: null, missing: [] }
  return {
    invoiceId: invoice.id,
    number: invoice.number,
    issueDate: invoice.issueDate,
    dueDate,
    dueDateKnown: invoice.dueDateKnown,
    claimed: claimed.reduce((sum, instalment) => sum + instalment.open, 0),
    daysLate: daysBetween(dueDate, today),
    interest: charged.amount,
    ...(charged.missing.length > 0 ? { interestMissing: charged.missing } : {}),
  }
}

function reminderOf(step: Pick<LadderStep, 'level' | 'action' | 'template' | 'ownText'> & { readonly offsetDays: number | null }, lines: readonly ReminderLine[], currency: string): PlannedReminder {
  // STATUTORY with a half-year left without its rate: no interest amount at all (never a partial one).
  const missing = [...new Set(lines.flatMap((line) => line.interestMissing ?? []))].sort()
  const interest = missing.length === 0 && lines.some((line) => line.interest !== null) ? lines.reduce((sum, line) => sum + (line.interest ?? 0), 0) : null
  return {
    level: step.level,
    action: step.action,
    template: step.template,
    ...(step.ownText ? { ownText: step.ownText } : {}),
    offsetDays: step.offsetDays,
    currency,
    invoiceIds: lines.map((line) => line.invoiceId),
    lines,
    amountDue: lines.reduce((sum, line) => sum + line.claimed, 0),
    interestAmount: interest === 0 ? null : interest,
    oldestDueDate: lines.map((line) => line.dueDate).sort()[0]!,
    ...(missing.length > 0 ? { interestMissing: missing } : {}),
  }
}

/** What an open reminder would claim now if it were prepared again on its own day; equal to its amount: not stale. */
export function claimNow(reminder: KnownReminder, invoices: ReadonlyMap<string, OpenInvoice>, ladder: readonly LadderStep[]): MinorUnits {
  const step = claimStepOf(reminder, ladder)
  let claimed = 0
  for (const id of reminder.invoiceIds) {
    const invoice = invoices.get(id)
    if (!invoice) continue
    claimed += claimedInstalments(invoice, step, ladder, reminder.preparedOn).reduce((sum, instalment) => sum + instalment.open, 0)
  }
  return claimed
}

/** The lines a reminder claims now, as on the day it was prepared (its text written again; no interest: it keeps its own). */
export function claimLinesOf(reminder: KnownReminder, invoices: ReadonlyMap<string, OpenInvoice>, ladder: readonly LadderStep[]): ReminderLine[] {
  const step = claimStepOf(reminder, ladder)
  return reminder.invoiceIds.flatMap((id) => {
    const invoice = invoices.get(id)
    const line = invoice ? claimLine(invoice, step, ladder, reminder.preparedOn, { mode: 'NONE', agreedPct: null }) : null
    return line ? [line] : []
  })
}

/** The step's offset a reminder claimed by (null: by hand, or a level the ladder no longer has). */
export const claimOffsetOf = (reminder: Pick<KnownReminder, 'level' | 'byHand' | 'oldestDueDate' | 'preparedOn'>, ladder: readonly LadderStep[]): number | null => {
  const step = claimStepOf(reminder, ladder)
  return step === 'LATE' || step === null ? null : step.offsetDays
}

export interface LadderPlanInput {
  readonly ladder: readonly LadderStep[]
  readonly today: BusinessDate
  /** The customer's open TD01/TD24 invoices in the company. */
  readonly invoices: readonly OpenInvoice[]
  /** The customer's reminders in the company (every status). */
  readonly reminders: readonly KnownReminder[]
  readonly minimumAmount: MinorUnits | null
  readonly interest: InterestRule
  /** Prepare the due reminders (a timer fired); false: only cancel stale ones and plan the timers. */
  readonly prepare: boolean
}

/** THE ladder's plan for one customer (see the file's comment). */
export function planLadder(input: LadderPlanInput): LadderPlan {
  const byId = new Map(input.invoices.map((invoice) => [invoice.id, invoice]))
  const cancel: { reminderId: string; reason: string }[] = []
  const live: KnownReminder[] = []
  for (const reminder of input.reminders) {
    if (OPEN_REMINDER_STATUSES.includes(reminder.status)) {
      const now = claimNow(reminder, byId, input.ladder)
      if (now !== reminder.amountDue) {
        cancel.push({ reminderId: reminder.id, reason: now === 0 ? SETTLED_REASON : STALE_REASON })
        continue
      }
      if (askedAlready(reminder, input.reminders, byId, input.ladder)) {
        cancel.push({ reminderId: reminder.id, reason: HEARD_REASON })
        continue
      }
    }
    live.push(reminder)
  }
  const openLevels = new Set(live.filter((reminder) => OPEN_REMINDER_STATUSES.includes(reminder.status)).map((reminder) => `${reminder.currency}|${reminder.level}`))

  // Per open instalment: the step it reached and the level it is covered at (B-W2b-21: each instalment climbs on its own).
  const state = new Map(
    input.invoices.map((invoice) => [
      invoice.id,
      invoice.instalments.flatMap((instalment) => (instalment.open > 0 ? [{ dueDate: instalment.dueDate, reached: reachedStep(input.ladder, instalment.dueDate, input.today), covered: instalmentCoveredLevel(invoice.id, instalment.dueDate, live, input.ladder) }] : [])),
    ]),
  )

  // The invoices with an instalment due at a level now, grouped by currency and level.
  const due = new Map<string, { step: LadderStep; currency: string; invoices: OpenInvoice[] }>()
  const waiting: { invoiceId: string; level: number; reason: WaitReason }[] = []
  for (const invoice of input.invoices) {
    const levels = new Map<number, LadderStep>()
    for (const entry of state.get(invoice.id)!) if (entry.reached && entry.reached.level > entry.covered) levels.set(entry.reached.level, entry.reached)
    for (const step of [...levels.values()].sort((a, b) => a.level - b.level)) {
      // The customer hears one step after the other, with the days of the ladder between them, whenever the mail really left.
      const last = live.filter((reminder) => reminder.status === 'SENT' && reminder.level < step.level && reminder.invoiceIds.includes(invoice.id))
      const early = last.some((reminder) => reminder.mail === 'WAITS') ? ('MAIL_WAITS' as const) : last.some((reminder) => reminder.leftOn !== undefined && input.today < addDays(reminder.leftOn, step.offsetDays - (input.ladder.find((entry) => entry.level === reminder.level)?.offsetDays ?? step.offsetDays))) ? ('MAIL_LATE' as const) : null
      if (early) {
        waiting.push({ invoiceId: invoice.id, level: step.level, reason: early })
        continue
      }
      // B-W2a-61: a deposit paid without a deposit invoice is not placed on it yet: what it shows open may not be owed.
      if (invoice.depositToCarry) {
        waiting.push({ invoiceId: invoice.id, level: step.level, reason: 'DEPOSIT_TO_CARRY' })
        continue
      }
      const key = `${invoice.currency}|${step.level}`
      const group = due.get(key) ?? { step, currency: invoice.currency, invoices: [] }
      group.invoices.push(invoice)
      due.set(key, group)
    }
  }

  const prepare: PlannedReminder[] = []
  const ready = new Set<string>()
  for (const [key, group] of [...due.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (openLevels.has(key)) {
      for (const invoice of group.invoices) waiting.push({ invoiceId: invoice.id, level: group.step.level, reason: 'OPEN_REMINDER' })
      continue
    }
    const lines = group.invoices.map((invoice) => claimLine(invoice, group.step, input.ladder, input.today, input.interest)).filter((line): line is ReminderLine => line !== null)
    const planned = reminderOf(group.step, lines, group.currency)
    if (input.minimumAmount !== null && planned.amountDue < input.minimumAmount) {
      for (const invoice of group.invoices) waiting.push({ invoiceId: invoice.id, level: group.step.level, reason: 'UNDER_MINIMUM' })
      continue
    }
    for (const invoice of group.invoices) ready.add(`${invoice.id}|${group.step.level}`)
    if (input.prepare) {
      prepare.push(planned)
      for (const invoice of group.invoices) for (const entry of state.get(invoice.id)!) if (entry.reached?.level === group.step.level) entry.covered = Math.max(entry.covered, group.step.level)
    }
  }

  const timers: WantedReminderTimer[] = []
  for (const invoice of input.invoices) {
    const entries = state.get(invoice.id)!
    // Due now and nothing holds it: a timer that fires today per level (when preparing, the reminder was just planned instead).
    if (!input.prepare) {
      const nowDue = new Map<number, { step: LadderStep; dueDate: BusinessDate }>()
      for (const entry of entries) if (entry.reached && entry.reached.level > entry.covered && ready.has(`${invoice.id}|${entry.reached.level}`) && !nowDue.has(entry.reached.level)) nowDue.set(entry.reached.level, { step: entry.reached, dueDate: entry.dueDate })
      for (const { step, dueDate } of [...nowDue.values()].sort((a, b) => b.step.level - a.step.level)) timers.push({ invoiceId: invoice.id, level: step.level, offsetDays: step.offsetDays, dueDate, fireOn: input.today })
    }
    // The earliest step to come among its instalments (the pass it wakes plans the next one).
    let next: WantedReminderTimer | null = null
    for (const entry of entries) {
      const step = input.ladder.find((candidate) => candidate.level > Math.max(entry.covered, entry.reached?.level ?? 0) && addDays(entry.dueDate, candidate.offsetDays) > input.today)
      if (!step) continue
      const fireOn = addDays(entry.dueDate, step.offsetDays)
      if (!next || fireOn < next.fireOn) next = { invoiceId: invoice.id, level: step.level, offsetDays: step.offsetDays, dueDate: entry.dueDate, fireOn }
    }
    if (next) timers.push(next)
  }
  return { cancel, prepare, waiting, timers }
}

/**
 * A reminder a person asks for by hand (a late invoice, the ageing row, the order's schedule): the next level of the chosen invoices, and only
 * what is late on them. Null: nothing is late yet, so nobody is asked for anything.
 */
export function reminderByHand(ladder: readonly LadderStep[], invoices: readonly OpenInvoice[], reminders: readonly KnownReminder[], today: BusinessDate, interest: InterestRule): PlannedReminder | null {
  if (invoices.length === 0) return null
  const live = reminders.filter((reminder) => reminder.status !== 'CANCELLED')
  const covered = Math.max(0, ...invoices.map((invoice) => coveredLevel(invoice.id, live)))
  // Without steps a person still reminds: a mail in the app's words, the second time in the firmer ones.
  const step: Pick<LadderStep, 'level' | 'action' | 'template' | 'ownText'> =
    ladder.length === 0 ? { level: covered + 1, action: 'EMAIL', template: covered === 0 ? null : 'LATE_30' } : (ladder.find((entry) => entry.level === Math.min(covered + 1, ladder.length)) ?? ladder.at(-1)!)
  const lines = invoices.map((invoice) => claimLine(invoice, 'LATE', ladder, today, interest)).filter((line): line is ReminderLine => line !== null)
  if (lines.length === 0) return null
  return reminderOf({ level: step.level, action: step.action, template: step.template, ownText: step.ownText ?? null, offsetDays: null }, lines, invoices[0]!.currency)
}

// ---- what holds a reminder back, and the refusals -----------------------------------------------------------------------------

/** Shown on a reminder to approve (design "Held (W2b stop rules)"): what W2a can tell; the other stop rules are W2b. */
export const HELD_REASONS = {
  UNPLACED_PAYMENT: saidAlways('The customer has money on account that is not allocated to an invoice yet (a payment being processed?): allocate it first, it may pay these invoices.', 'Il cliente ha dei soldi qui che non hanno ancora un posto: prima mettili sulla loro fattura, forse pagano queste.'),
  CREDIT_NOTE_DRAFT: saidAlways('A credit note is being prepared for one of its invoices.', 'Per una delle sue fatture nasce una nota di credito.'),
  CHANGED: saidAlways('Paid or credited since it was prepared: cancel it, the ladder prepares it again.', 'Qualcosa è stato pagato o accreditato dopo che è nato: annullalo, ne arriva uno nuovo da solo.'),
  NO_CONTACT: saidAlways('Nobody of the customer who sees prices gets invoices by e-mail.', 'Nessuna persona del cliente riceve le fatture per e-mail e può vedere i prezzi.'),
  SWITCHED_OFF: saidAlways("Reminders are switched off for the company (the Owner's switch): it can be approved, not sent. One written by hand still goes.", 'I solleciti di questa società sono spenti: si può approvare, ma non parte. Uno scritto a mano parte lo stesso.'),
  DEPOSIT_TO_CARRY: saidAlways('A deposit paid without a deposit invoice (an EU business, no TD02) is not placed on one of its invoices yet: carry it onto the invoice in Payments first, the customer may owe less than this asks.', 'Un acconto pagato senza fattura non è ancora su una delle sue fatture: prima mettilo lì, in Incassi. Il cliente potrebbe dovere meno di così.'),
  // B-W2b-402 (FIN-112; receivables/stops): a stop a person recorded on one of its invoices (it is not approved or sent while
  // the stop holds: the database refuses it too), and what the factory knows by itself.
  STOP_PAYMENT_PROCESSING: saidAlways('Reminders of one of its invoices are stopped: the customer says a payment is on its way.', 'Per una delle sue fatture i solleciti sono fermi: il cliente dice che il pagamento sta arrivando.'),
  STOP_DISPUTE: saidAlways('Reminders of one of its invoices are stopped: a dispute is open about it.', 'Per una delle sue fatture i solleciti sono fermi: c’è una contestazione.'),
  STOP_PROMISE_TO_PAY: saidAlways('Reminders of one of its invoices are stopped: the customer promised to pay by a day that has not passed.', 'Per una delle sue fatture i solleciti sono fermi: il cliente ha promesso di pagare entro un giorno che non è ancora passato.'),
  STOP_CREDIT_PENDING: saidAlways('Reminders of one of its invoices are stopped: a credit note is coming for it.', 'Per una delle sue fatture i solleciti sono fermi: sta arrivando una nota di credito.'),
  RIBA_IN_COLLECTION: saidAlways('One of its instalments is being collected by Ri.Ba.: the bank presents it on its due day.', 'Una delle sue rate è in una Ri.Ba.: la banca la presenta alla scadenza.'),
  PAYMENT_PROCESSING: saidAlways('A payment of one of its invoices is being processed (a card or SEPA payment, or a bank line that surely pays it waits to be accepted).', 'Il pagamento di una delle sue fatture sta arrivando: con carta o SEPA, o in un movimento della banca che aspetta il tuo sì.'),
  SENT_TODAY: saidAlways('A reminder about one of its invoices went to the customer today already, or its mail still waits to go: one a day is enough.', 'Per una delle sue fatture un sollecito è già partito oggi, o sta per partire: uno al giorno basta.'),
  SAID_PAID: saidAlways('The customer says that they paid, and nobody has answered yet: look for the money first.', 'Il cliente dice che ha pagato, e nessuno ha ancora risposto: prima cerca i soldi.'),
} as const
export type HeldReason = keyof typeof HELD_REASONS

/**
 * The holds a person may pass with a reason when they send it: the money may be on its way, and they may know better. Never passed: what
 * makes the text untrue (CHANGED), what cannot go (NO_CONTACT, SWITCHED_OFF), and a stop somebody recorded (it is lifted, not passed).
 */
export const HOLDS_WITH_REASON: readonly HeldReason[] = Object.freeze(['UNPLACED_PAYMENT', 'CREDIT_NOTE_DRAFT', 'DEPOSIT_TO_CARRY', 'RIBA_IN_COLLECTION', 'PAYMENT_PROCESSING', 'SAID_PAID'])
/** The holds as the checks of the press "Send the reminder" (HOLD_<REASON>). */
export const holdChecks = (held: readonly HeldReason[]): CheckResult[] => held.map((reason) => ({ code: `HOLD_${reason}`, words: HELD_REASONS[reason], overridable: HOLDS_WITH_REASON.includes(reason) }))

export const REMINDER_REFUSALS = {
  NOT_PREPARED: saidAlways('Only a reminder that waits for approval can be changed, approved or skipped.', 'Si cambia, si approva o si salta solo un sollecito che aspetta il tuo sì.'),
  NOT_APPROVED: saidAlways('A person approves a reminder before it is sent.', 'Prima una persona approva il sollecito, poi parte.'),
  FINAL: saidAlways('This reminder is sent, skipped or cancelled: it never changes.', 'Questo sollecito è già partito, saltato o annullato: non cambia più.'),
  SWITCHED_OFF:
    saidAlways("Reminders are switched off for this company: nothing is sent to a customer until the Owner switches them on (after the go-live, once the accountant decided the late-payment rule). The reminder can be approved and waits; one written by hand still goes.", 'I solleciti di questa società sono spenti: ai clienti non parte niente finché il titolare non li accende. Puoi approvarlo, e aspetta. Uno scritto a mano parte lo stesso.'),
  NO_CONTACT: saidAlways('Add an active contact of the customer who receives invoices (role Invoices) with an e-mail address: the reminder goes to them.', 'Il cliente non ha una persona attiva che riceve le fatture, con un indirizzo e-mail: aggiungila. Il sollecito va a lei.'),
  CHANGED: saidAlways('Something was paid or credited since this reminder was prepared: what it asks is no longer what is due. Cancel it; the ladder prepares it again.', 'Qualcosa è stato pagato o accreditato dopo che è nato questo sollecito: annullalo, ne arriva uno nuovo da solo.'),
  NO_TEXT: saidAlways('An e-mail or a letter is approved with its subject and text.', 'Una e-mail o una lettera si approva con il suo oggetto e il suo testo.'),
  CALL_NOTE: saidAlways('Say what was agreed on the call.', 'Scrivi che cosa avete deciso al telefono.'),
  OPEN_AT_LEVEL: saidAlways('A reminder of this level is already waiting for this customer: approve, skip or cancel it first.', 'Per questo cliente aspetta già un sollecito di questo livello: prima approvalo, saltalo o annullalo.'),
  NOTHING_OPEN: saidAlways('Nothing is open on these invoices.', 'Su queste fatture non c’è niente di aperto.'),
  NOTHING_LATE: saidAlways('Nothing is late on these invoices yet: a reminder asks only for what is past its day.', 'Su queste fatture non c’è ancora niente in ritardo: un sollecito chiede solo quello che è scaduto.'),
  SENT_TODAY: saidAlways('A reminder about this went to the customer today already, or its mail still waits to go: one a day is enough.', 'Per questo un sollecito è già partito oggi, o sta per partire: uno al giorno basta.'),
  NO_LADDER: saidAlways("The company has no reminder ladder: set its steps in the receivables settings first.", 'La società non ha ancora i passi dei solleciti: prima scrivili nelle impostazioni.'),
  NOT_A_CALL: saidAlways('Only a call is recorded with what was said.', 'Solo di una telefonata si scrive che cosa avete detto.'),
} as const
export type ReminderRefusal = keyof typeof REMINDER_REFUSALS

/** Whether a reminder may leave: the Owner's switch holds the ladder's ones back; one a person wrote by hand is that person's own act. The database holds the same rule. */
export const mayLeave = (remindersEnabled: boolean, byHand: boolean): boolean => remindersEnabled || byHand

/** At most this many reminders in one bulk approval. */
export const MAX_BULK_REMINDERS = 50
export const MAX_REMINDER_TEXT = { subject: 200, body: 8000, reason: 1000, callNote: 2000 } as const
