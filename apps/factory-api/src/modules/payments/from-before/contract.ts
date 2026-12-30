import { z } from 'zod'
import { amountMinor, businessDate, defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { money } from '@nexus/factory-domain/money/marked'
import { FROM_BEFORE_LIMITS } from '@nexus/factory-domain/payments/from-before/rules'

/**
 * What was open on the first day here (./from-before.ts): what customers owe (their sums are prices; payments.view, payments.record) and what we owe
 * suppliers (costs; payables.view, payables.manage). The same three doors on each side: the list, many written at once, and taken out again.
 */

const kept = {
  id: id(),
  party: output({ id: id(), name: z.string() }),
  number: z.string(),
  day: businessDate(),
  due: businessDate().nullable(),
  currency: z.string(),
  /** OPEN: money is still to come or to go; DONE: paid. */
  state: z.enum(['OPEN', 'DONE']),
  /** Nothing was paid on it, and this person may: it can be taken out again. */
  mayGoOut: z.boolean(),
}
/** Who is known on this side already, for the page that helps while a name is typed; empty for who may not write here. */
const known = z.array(output({ id: id(), name: z.string(), called: z.string().nullable(), currency: z.string() }))
/** What this person may: write here, and name somebody nobody typed in yet. */
const may = output({ write: z.boolean(), newOnes: z.boolean() })
const ofCompany = input({ companyId: id() })
export const listOwedBeforeContract = defineContract({
  querystring: ofCompany,
  response: { 200: output({ items: z.array(output({ ...kept, amount: money.price(z.number().int()), openAmount: money.price(z.number().int()) })), currency: z.string(), known, may }) },
})
export const listToPayBeforeContract = defineContract({
  querystring: ofCompany,
  response: { 200: output({ items: z.array(output({ ...kept, amount: money.cost(z.number().int()), openAmount: money.cost(z.number().int()) })), currency: z.string(), known, may }) },
})

const typed = {
  /** Who it is, or the name of somebody nobody typed in yet. */
  partyId: id().optional(),
  name: z.string().trim().min(1).max(FROM_BEFORE_LIMITS.name).optional(),
  number: z.string().trim().min(1).max(FROM_BEFORE_LIMITS.number),
  day: businessDate(),
  due: businessDate().optional(),
  /** Left out: the company's own, whatever this customer or supplier is kept in. */
  currency: z.string().regex(/^[A-Z]{3}$/).optional(),
}
const many = <T extends z.ZodType>(row: T) => input({ companyId: id(), rows: z.array(row).min(1).max(FROM_BEFORE_LIMITS.rows) })
const written = {
  /** One for each row, in its order. IN: written now; HERE: it was here already; NO: `why` says what stands in its way. */
  200: output({ rows: z.array(output({ state: z.enum(['IN', 'HERE', 'NO']), id: id().nullable(), why: z.string().nullable(), madeParty: z.boolean() })) }),
}
export const writeOwedBeforeContract = defineContract({ body: many(input({ ...typed, amount: money.price(amountMinor()) })), response: written })
export const writeToPayBeforeContract = defineContract({ body: many(input({ ...typed, amount: money.cost(amountMinor()) })), response: written })

export const takeOutBeforeContract = defineContract({
  body: input({ ids: z.array(id()).min(1).max(FROM_BEFORE_LIMITS.rows), reason: z.string().trim().min(1).max(500) }),
  response: { 200: output({ out: z.number().int(), /** By their number: something was paid on them, or somebody said yes meanwhile. */ stay: z.array(z.string()) }) },
})
