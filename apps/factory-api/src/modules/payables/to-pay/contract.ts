import { z } from 'zod'
import { periodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import { businessDate, defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { money } from '@nexus/factory-domain/money/marked'
import { INVOICE_STATUSES, PAYABLES_LIMITS } from '@nexus/factory-domain/payables/rules'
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
  orders: z.array(output({ kind: z.enum(['PURCHASE', 'SUBCONTRACT']), id: id(), number: z.string() })),
  /** What it asks: its total less the tax held back. */
  amount: money.cost(z.number().int()),
  currency: z.string(),
  dueDate: businessDate().nullable(),
  version: z.number().int(),
}

export const toPayContract = defineContract({
  querystring: input({ companyId: id().optional() }),
  response: {
    200: output({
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
          /** It lies in a payment list that is not paid yet. */
          inList: output({ id: id(), weekStart: businessDate(), /** Approved: it is paid there; a draft: paid by hand it leaves the list. */ approved: z.boolean() }).nullable(),
          /** The open credit notes that name it. With their yes they come off what is transferred. */
          creditNotes: z.array(output({ id: id(), number: z.string(), amount: money.cost(z.number().int()), /** Another one than the invoice's: it comes off nothing. */ currency: z.string(), hasYes: z.boolean(), /** false: it comes off no open invoice; it stands beside each one of its supplier until a person says which. */ named: z.boolean() })),
          /** Claims of broken goods of its order, for a credit the supplier has not given yet: read before a yes and before it is paid. `gross`: with the invoice's VAT. */
          claims: z.array(output({ id: id(), number: z.string(), status: z.enum(['SENT', 'ACCEPTED']), net: money.cost(z.number().int().nullable()), gross: money.cost(z.number().int().nullable()) })),
          /** What is transferred now: `amount` less those with a yes. */
          transfer: money.cost(z.number().int()),
          /** The bank has a payment for it already: nobody pays it again without a word. `fits`: the same amount; `may`: this person says "it is this one". */
          bankSays: output({ matchId: id(), lineId: id(), day: businessDate(), amount: money.cost(z.number().int()), accepted: z.boolean(), fits: z.boolean(), may: z.boolean() }).nullable(),
        }),
      ),
      /** The last ones said paid, newest first: a wrong one is taken back from here. */
      paid: z.array(output({ ...base, /** What left the bank: less the credit notes settled with it, or the sum of its payment list. */ wentOut: money.cost(z.number().int()), paidOn: businessDate(), /** A line of the bank says so: it goes back with it. */ byBank: z.boolean(), /** The bank's words; null: none given. */ words: z.string().nullable() })),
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
