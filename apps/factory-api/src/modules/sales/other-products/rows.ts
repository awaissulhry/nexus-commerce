import { kindOfGarment, productWordsKey } from '@nexus/factory-domain/sales/other-products/rules'
import type { CommandCaller } from '../../../core/command'
import { valuedLines } from '../portal-ordering/empty-rows'
import { officeRequest } from '../portal-ordering/office'
import { ownWordsOf } from '../portal-ordering/store'
import { didYouMean, mayMakeProducts, NO_PRODUCTS, offeredProductsOf } from './make'

/**
 * GET /sales/order-requests/:requestId/other-rows (s2-lines-tabs, the Owner's plan D3 and N13): the rows of a draft or sent order that name
 * no product yet, for the Confirm window — the customer's words, the kind its garment type names, and "Did you mean …?": this customer's
 * own products of the same or close words, then those for everybody (never another customer's). `group`: rows with the same one are ONE new product.
 */
export async function otherRows(caller: CommandCaller, requestId: string) {
  const { row } = await officeRequest(caller, requestId)
  return caller.withClient(async (client) => {
    const lines = (await valuedLines(client, row.id)).filter((line) => line.styleId === null)
    const products = lines.length === 0 ? NO_PRODUCTS : await offeredProductsOf(client, row)
    return {
      mayMake: mayMakeProducts(caller, row.companyId),
      rows: lines.map((line) => {
        const words = ownWordsOf(line)?.trim() || null
        return { lineId: line.id, seq: line.seq, words, group: words ? productWordsKey(words) : null, garmentType: line.garmentType, kind: kindOfGarment(line.garmentType), colourText: line.colourText, close: didYouMean(words, products) }
      }),
    }
  })
}
