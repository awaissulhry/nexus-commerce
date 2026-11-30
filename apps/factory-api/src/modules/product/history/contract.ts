import { defineContract } from '@nexus/factory-domain/core/contracts'
import { historyParams, productHistoryView } from '@nexus/factory-domain/product/history/contracts'

/** owr-s4-14b item 14: the product history's route contract (factory-domain product/history/contracts; cost lines marked money.cost). */
export const productHistoryContract = defineContract({ params: historyParams, response: { 200: productHistoryView } })
