import { z } from 'zod'
import { periodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import { businessDate, defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { money } from '@nexus/factory-domain/money/marked'
import { FILE_STATES } from '@nexus/factory-domain/payables/from-file/rules'
import { PAYABLES_LIMITS } from '@nexus/factory-domain/payables/rules'

/** Suppliers' e-invoices from their files (./take.ts): looked at first, taken with one press, and brought back with one. */

const file = input({ name: z.string().trim().min(1).max(255), /** Base64. */ content: z.string().min(1).max(36_000_000).regex(/^[A-Za-z0-9+/]+={0,2}$/, 'Expected Base64.') })
const files = { companyId: id(), files: z.array(file).min(1).max(100) }

const row = output({
  /** Its content: the same file twice is one. */
  key: z.string(),
  name: z.string(),
  zip: z.string().nullable(),
  state: z.enum(FILE_STATES),
  /** Why not, by its code; `who` is named in it (whom it is for, the supplier that is closed). */
  why: z.string().nullable(),
  who: z.string().nullable(),
  sender: output({ name: z.string().nullable(), taxNumber: z.string().nullable() }).nullable(),
  /** The sender is known already, though not as a supplier: they become one too. */
  known: output({ id: id(), name: z.string() }).nullable(),
  invoices: z.array(
    output({
      /** Once it is here. */
      id: id().nullable(),
      number: z.string(),
      day: businessDate(),
      kind: z.enum(['INVOICE', 'CREDIT_NOTE']),
      amount: money.cost(z.number().int()),
      currency: z.string(),
      dueDate: businessDate().nullable(),
    }),
  ),
})

const answer = output({
  rows: z.array(row),
  /** This person adds new suppliers; else `who` may. */
  addsSuppliers: z.boolean(),
  who: z.array(z.string()),
})

export const lookAtFilesContract = defineContract({ body: input(files), response: { 200: answer } })
export const takeFilesContract = defineContract({
  body: input({ ...files, /** The day they came to us; today when left out. */ receivedOn: businessDate().optional(), /** Left out of the press, by their key. */ without: z.array(z.string().max(200)).max(300).optional(), periodLockOverride: periodLockOverride.optional() }),
  response: { 200: answer },
})
export const takeBackFilesContract = defineContract({
  body: input({ invoiceIds: z.array(id()).min(1).max(300), /** Kept with each one, as the page says it. */ reason: z.string().trim().min(1).max(PAYABLES_LIMITS.reason) }),
  response: { 200: output({ back: z.number().int(), /** Not taken back: somebody went on with them meanwhile. */ stay: z.array(z.string()) }) },
})
