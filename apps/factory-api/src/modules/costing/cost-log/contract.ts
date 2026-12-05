import { defineContract } from '@nexus/factory-domain/core/contracts'
import { costLogParams, costLogView } from '@nexus/factory-domain/costing/cost-log/contracts'

/** owr-s5-f5 (row 11): the Cost tab's last changes of a price or a rate (factory-domain costing/cost-log). */
export const costLogContract = defineContract({ params: costLogParams, response: { 200: costLogView } })
