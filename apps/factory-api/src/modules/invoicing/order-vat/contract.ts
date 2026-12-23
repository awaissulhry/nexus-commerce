import { z } from 'zod'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { ORDER_VAT_STANDS } from '@nexus/factory-domain/invoicing/order-vat'
import { money, notMoney } from '@nexus/factory-domain/money/marked'
import { VIES_STATES } from '@nexus/factory-domain/parties/vies'

/** Whether the VAT an order says still holds, and the deposits that wait for a person's word (./reads.ts). */
export const orderVatView = output({
  order: output({ id: id(), number: z.string() }),
  companyId: id(),
  party: output({ id: id(), name: z.string() }),
  stand: z.enum(ORDER_VAT_STANDS),
  words: output({ en: z.string(), it: z.string() }).nullable(),
  /** The order says VAT 0, whether it holds or not. */
  zero: z.boolean(),
  number: z.string().nullable(),
  vies: output({ state: z.enum(VIES_STATES), checkedAt: instant().nullable(), validUntil: instant().nullable() }),
  waiting: z.array(output({ depositRequestId: id(), amount: money.price(z.number().int()), currency: z.string() })),
  may: output({ check: z.boolean(), invoice: notMoney(z.boolean()) }),
})
export const orderVatContract = defineContract({ params: input({ orderId: id() }), response: { 200: orderVatView } })
