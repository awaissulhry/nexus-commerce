import { saidAlways } from '../../core/errors'
import type { MinorUnits } from '../../core/money'

/**
 * Writing off a small difference (B-W2b-393; FIN-119; design finance.payments rec allocation "small difference →
 * write-off within tolerance"), pure. A customer who paid a few cents less closes what the payment left open on ONE
 * invoice (UNDERPAYMENT, on the allocation that short-pays it); one who paid a little more keeps the payment's leftover
 * out of the credit balance (OVERPAYMENT). Never more than the company's write-off tolerance in force (the receivables
 * settings: the company's row, else the tenant-wide one; none set = nothing is written off), always the WHOLE difference,
 * with a reason (rounding, the bank's charges, or another one in words). A wrong one is taken back by a reversal (the
 * ledger is append-only, a note says why). The …_bank_bridge_w2b_guards trigger holds every rule for every login.
 */

/** The most a company may ever set, and so the most of one invoice (minor units; the database holds the same number). */
export const WRITE_OFF_MOST: MinorUnits = 5000
/** The tolerance that counts of one that is set: never above the most. */
export const toleranceInForce = (set: MinorUnits | null): MinorUnits | null => (set === null ? null : Math.min(set, WRITE_OFF_MOST))

export const WRITE_OFF_KINDS = ['UNDERPAYMENT', 'OVERPAYMENT'] as const
export type WriteOffKind = (typeof WRITE_OFF_KINDS)[number]

export const WRITE_OFF_REASONS = ['ROUNDING', 'BANK_CHARGES', 'OTHER'] as const
export type WriteOffReason = (typeof WRITE_OFF_REASONS)[number]

export const WRITE_OFF_REASON_WORDS: Readonly<Record<WriteOffReason, string>> = Object.freeze({
  ROUNDING: 'rounding',
  BANK_CHARGES: "the bank's charges",
  OTHER: 'another reason',
})

export const WRITE_OFF_KIND_WORDS: Readonly<Record<WriteOffKind, string>> = Object.freeze({
  UNDERPAYMENT: 'paid a little less',
  OVERPAYMENT: 'paid a little more',
})

/** Why a difference is not written off, by code (the API's issue `writeOff/<CODE>`). */
export const WRITE_OFF_REFUSALS = ['NO_TOLERANCE', 'OVER_TOLERANCE', 'NOTHING_LEFT', 'SHORT_ON_SEVERAL', 'SHORT_ON_DEPOSIT', 'NOTE_NEEDED', 'NOT_RECEIVED', 'NOT_AN_INVOICE_ALLOCATION', 'REVERSED_ALREADY', 'A_REVERSAL'] as const
export type WriteOffRefusal = (typeof WRITE_OFF_REFUSALS)[number]

export const WRITE_OFF_REFUSAL_WORDS: Readonly<Record<WriteOffRefusal, string>> = Object.freeze({
  NO_TOLERANCE: saidAlways("The company has no write-off tolerance set (the accountant's, in the receivables settings): nothing is written off.", 'La società non ha una tolleranza per le piccole differenze (la decide il commercialista, nelle impostazioni): non si chiude niente.'),
  OVER_TOLERANCE: saidAlways("The difference is more than the company's write-off tolerance: place it, refund it or ask the customer.", 'La differenza è più della tolleranza della società: mettila da qualche parte, rimborsala, o chiedi al cliente.'),
  NOTHING_LEFT: saidAlways('There is no difference left to write off.', 'Non resta una differenza da chiudere.'),
  SHORT_ON_SEVERAL: saidAlways('More than one item is left short: a write-off closes what is left on one invoice.', 'Manca qualcosa su più di una fattura: una piccola differenza ne chiude una sola.'),
  SHORT_ON_DEPOSIT: saidAlways('A deposit request is left short: a deposit is paid in full, never written off.', 'Manca qualcosa su una richiesta di acconto: un acconto si paga intero.'),
  NOTE_NEEDED: saidAlways("Say in a note why it is written off (needed for 'another reason' and on a reversal).", 'Scrivi in una nota perché chiudi la differenza.'),
  NOT_RECEIVED: saidAlways('The payment is voided: nothing is written off on it.', 'Il pagamento è annullato: non c’è una differenza da chiudere.'),
  NOT_AN_INVOICE_ALLOCATION: saidAlways('Name an allocation of this payment to an invoice that is not taken back.', 'Scegli una fattura che questo pagamento paga ancora.'),
  REVERSED_ALREADY: saidAlways('This write-off is taken back already.', 'Questa differenza è già tolta.'),
  A_REVERSAL: saidAlways('This row takes a write-off back itself; it is not taken back.', 'Questa riga toglie già una differenza: non si toglie.'),
})

/** The most a note says. */
export const MAX_WRITE_OFF_NOTE = 500

/** Why this write-off cannot be written (null: it can): the tolerance, the difference, the note. */
export function writeOffProblem(input: { readonly amount: MinorUnits; readonly tolerance: MinorUnits | null; readonly reason: WriteOffReason; readonly note: string | null }): WriteOffRefusal | null {
  if (input.tolerance === null) return 'NO_TOLERANCE'
  if (input.amount <= 0) return 'NOTHING_LEFT'
  if (input.amount > input.tolerance) return 'OVER_TOLERANCE'
  if (input.reason === 'OTHER' && input.note === null) return 'NOTE_NEEDED'
  return null
}

/** A note as kept: trimmed, null when blank; refused when too long (the caller says so). */
export function noteOf(value: string | null | undefined): string | null {
  const text = (value ?? '').trim()
  return text === '' ? null : text
}
