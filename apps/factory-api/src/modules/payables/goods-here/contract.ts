import { z } from 'zod'
import { businessDate, defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { money, notMoney } from '@nexus/factory-domain/money/marked'

/** What came from a supplier and has no invoice yet, for the invoice somebody is typing in (./read.ts). */
export const goodsHereContract = defineContract({
  querystring: input({ companyId: id(), supplierId: id() }),
  response: {
    200: output({
      deliveries: z.array(
        output({
          receipt: output({ id: id(), number: z.string() }),
          cameOn: businessDate(),
          /** null: nobody ordered them. */
          order: output({ id: id(), number: z.string() }).nullable(),
          currency: z.string(),
          /** Somebody still has to write their price: this invoice says it. */
          waitsForPrice: notMoney(z.boolean()),
          lines: z.array(
            output({
              /** The delivery's line. */
              id: id(),
              /** The order's line the invoice bills; null while there is no order, or no price on it. */
              orderLineId: id().nullable(),
              /** The line its price is written on when it waits for one (the delivery's without an order, else the order's). */
              priceLineId: notMoney(id().nullable()),
              thing: output({ code: z.string(), name: z.string(), kind: z.string(), colour: z.string().nullable() }),
              quantity: z.string(),
              uom: z.string(),
              /** For one unit, as ordered. */
              unitPrice: money.cost(z.string().nullable()),
            }),
          ),
        }),
      ),
    }),
  },
})
