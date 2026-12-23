import type { TaskSource } from '../../../platform/portal/tasks/sources'

/**
 * Where the supplier's request to answer a claim comes from (its acts: ./tasks). A file of its own that imports nothing at run time: the list of
 * all sources reads it (platform/portal/tasks/sources), and the store of the requests reads that list.
 */
export const CLAIM_TASK_SOURCE: TaskSource = Object.freeze<TaskSource>({ name: 'purchasing.claim', prefix: 'SupplierClaim', kinds: ['ANSWER_MESSAGE'], partnerDone: false })
