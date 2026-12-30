import { SAYS_OTHER } from '@nexus/factory-domain/payables/from-file/same'
import { z } from 'zod'
import { periodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import { businessDate, defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { money } from '@nexus/factory-domain/money/marked'
import { INVOICE_STATUSES, PAYABLES_LIMITS } from '@nexus/factory-domain/payables/rules'
import { KEPT_STATES } from '@nexus/factory-domain/payables/to-pay/claims'
import { TO_PAY_PARTS, TO_PAY_STATES } from '@nexus/factory-domain/payables/to-pay/rules'

/**
 * To pay: what the company owes its suppliers, for the person who pays (./to-pay.ts), several invoices paid with one press and a wrong
 * "paid" taken back (./pay.ts). What a supplier charges is a cost: every amount is marked and dropped for a person without the cost grain.
 */

const person = output({ id: id(), name: z.string().nullable() })
const base = {
  id: id(),
  companyId: id(),
  supplier: output({ id: id(), name: z.string() }),
  number: z.string(),
  issueDate: businessDate(),
  /** What it is for: its first line's words, and the orders it names. */
  what: z.string().nullable(),
  /** Of the old program: there is no order of it here, and nobody looks for one. */
  fromBefore: z.boolean(),
  orders: z.array(output({ kind: z.enum(['PURCHASE', 'SUBCONTRACT']), id: id(), number: z.string() })),
  /** What it asks: its total less the tax held back. */
  amount: money.cost(z.number().int()),
  currency: z.string(),
  dueDate: businessDate().nullable(),
  version: z.number().int(),
}

/** What was kept back for a claim when an invoice was paid, and is still open. `amount`: kept back; `open`: what is to pay, or (MORE) to come in. */
export const keptBackRow = output({
  claim: output({ id: id(), number: z.string() }),
  invoice: output({ id: id(), number: z.string(), version: z.number().int() }),
  supplier: output({ id: id(), name: z.string() }),
  companyId: id(),
  state: z.enum(KEPT_STATES),
  amount: money.cost(z.number().int()),
  open: money.cost(z.number().int()),
  currency: z.string(),
  since: businessDate(),
  credit: output({ id: id(), number: z.string() }).nullable(),
})
/** POST /payables/claims/:claimId/kept-back: what stayed open is paid (or came in) on this day; `done: false` takes that word back. */
export const keptBackContract = defineContract({
  params: z.strictObject({ claimId: id() }),
  body: input({ invoiceVersion: z.number().int().min(1), done: z.boolean(), paidOn: businessDate().optional(), paymentRef: z.string().trim().max(PAYABLES_LIMITS.paymentRef).nullish(), periodLockOverride: periodLockOverride.optional() }),
  response: { 200: output({ done: z.boolean(), invoiceVersion: z.number().int() }) },
})

/** What the tax office's own copy says otherwise. */
const taxOffice = output({ why: z.enum(SAYS_OTHER), amount: money.cost(z.number().int()), currency: z.string() }).nullable()
export const toPayContract = defineContract({
  querystring: input({ companyId: id().optional() }),
  response: {
    200: output({
      /** Kept back for claims when an invoice was paid, and still open: said until it is settled. */
      kept: z.array(keptBackRow),
      rows: z.array(
        output({
          ...base,
          state: z.enum(TO_PAY_STATES),
          part: z.enum(TO_PAY_PARTS),
          /** What it asks beyond (below: negative) what was ordered and received, over the differences nobody took. */
          difference: money.cost(z.number().int().nullable()),
          /** Who said yes, and to what: the last yes, or the first of two. */
          yes: person.nullable(),
          /** This person typed it in: somebody else says yes. */
          mine: z.boolean(),
          /** The supplier's checked account, its number covered; null: none (nothing is transferred to an unchecked one). */
          account: output({ id: id(), masked: z.string(), holder: z.string() }).nullable(),
          /** It came from a file, and the tax office's own copy says something else: that one counts. */
          taxOffice,
          /** It lies in a payment list that is not paid yet. */
          inList: output({ id: id(), weekStart: businessDate(), /** Approved: it is paid there; a draft: paid by hand it leaves the list. */ approved: z.boolean() }).nullable(),
          /** The open credit notes that name it. With their yes they come off what is transferred. */
          creditNotes: z.array(output({ id: id(), number: z.string(), amount: money.cost(z.number().int()), /** Another one than the invoice's: it comes off nothing. */ currency: z.string(), hasYes: z.boolean(), /** false: it comes off no open invoice; it stands beside each one of its supplier until a person says which. */ named: z.boolean() })),
          /** Claims of broken goods of its order, for a credit the supplier has not given yet: read before a yes and before it is paid. `gross`: with the VAT of those goods, null when it is not one rate. */
          claims: z.array(output({ id: id(), number: z.string(), status: z.enum(['SENT', 'ACCEPTED']), net: money.cost(z.number().int().nullable()), gross: money.cost(z.number().int().nullable()), /** Its sum can be kept back from the payment now. */ keep: z.boolean(), /** A credit note of theirs that names no claim: say first which one it is for. */ creditHere: output({ id: id(), number: z.string() }).nullable() })),
          /** What is transferred now: `amount` less those with a yes. */
          transfer: money.cost(z.number().int()),
          /** The bank has a payment for it already: nobody pays it again without a word. `fits`: the same amount; `may`: this person says "it is this one". */
          bankSays: output({ matchId: id(), lineId: id(), day: businessDate(), amount: money.cost(z.number().int()), accepted: z.boolean(), fits: z.boolean(), /** One transfer for several: the other invoices, by number. */ together: z.array(z.string()), /** It fits less these claims, to the cent: their ids. */ less: z.array(id()), may: z.boolean() }).nullable(),
        }),
      ),
      /** The last ones said paid, newest first: a wrong one is taken back from here. */
      paid: z.array(output({ ...base, /** What left the bank: less the credit notes settled with it, or the sum of its payment list. */ wentOut: money.cost(z.number().int()), paidOn: businessDate(), /** A line of the bank says so: it goes back with it. */ byBank: z.boolean(), /** The bank's words; null: none given. */ words: z.string().nullable(), taxOffice })),
      /** Credit notes of suppliers that wait (they are not paid: they stand in the list of all invoices). */
      credits: z.number().int(),
      weekEnds: businessDate(),
      /** The day of the next one, when nothing is to pay this week. */
      nextDue: businessDate().nullable(),
      /** More invoices are open than this answer holds. */
      more: z.boolean(),
      readAt: instant(),
    }),
  },
})

const items = z.array(input({ id: id(), version: z.number().int().min(1) })).min(1).max(PAYABLES_LIMITS.bulk)
const refusal = output({ code: z.string(), message: z.string() })
const row = { id: id(), status: z.enum(INVOICE_STATUSES).nullable(), version: z.number().int().nullable(), refusals: z.array(refusal) }

const itemsPaid = z.array(input({ id: id(), version: z.number().int().min(1), /** Claims of broken goods the supplier said yes to: their sum is kept back now. */ lessClaims: z.array(id()).max(20).optional() })).min(1).max(PAYABLES_LIMITS.bulk)
export const payManyContract = defineContract({
  body: input({ items: itemsPaid, paidOn: businessDate(), paymentRef: z.string().trim().max(PAYABLES_LIMITS.paymentRef).nullish(), /** Paid as they are although a credit note for one is open. */ whole: z.boolean().optional(), /** The bank has a payment for one already, and this is another one. */ bankOther: z.boolean().optional(), periodLockOverride: periodLockOverride.optional() }),
  response: { 200: output({ results: z.array(output({ ...row, paid: z.boolean() })), paid: z.number().int(), refused: z.number().int() }) },
})

export const takeBackPaidContract = defineContract({
  body: input({ items, reason: z.string().trim().min(3).max(PAYABLES_LIMITS.reason), /** The line of the bank that says so goes back too. */ bankLine: z.boolean().optional(), periodLockOverride: periodLockOverride.optional() }),
  response: { 200: output({ results: z.array(output({ ...row, takenBack: z.boolean() })), takenBack: z.number().int(), refused: z.number().int() }) },
})
