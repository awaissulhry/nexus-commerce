import type { CommandTools } from '../../../core/command'
import type { TaskSource } from '../../../platform/portal/tasks/sources'
import { closeTasksInCommand, openTaskInCommand } from '../../../platform/portal/tasks/store'

/**
 * The supplier's request to answer a claim: one for each time it was sent (sourceKey `SupplierClaim:<claim>:<its mail, or the moment>`).
 * The send opens it, the answer closes it (in the portal by the person, else the office wrote it down), closing the claim withdraws it.
 * It stands in the supplier's list, its Home and its reminders; a supplier without the portal has the mail.
 */
export const CLAIM_TASK_SOURCE: TaskSource = Object.freeze<TaskSource>({ name: 'purchasing.claim', prefix: 'SupplierClaim', kinds: ['ANSWER_MESSAGE'], partnerDone: false })
const RECORD = 'SupplierClaim'

export async function openClaimTask(tools: CommandTools, claim: { readonly id: string; readonly companyId: string; readonly partyId: string; readonly number: string }, input: { readonly messageId: string | null; readonly askedBy: { readonly id: string; readonly name: string } | null }): Promise<void> {
  await openTaskInCommand(tools, {
    companyId: claim.companyId,
    partyId: claim.partyId,
    kind: 'ANSWER_MESSAGE',
    record: { type: RECORD, id: claim.id, label: claim.number },
    sourceKey: `${CLAIM_TASK_SOURCE.prefix}:${claim.id}:${input.messageId ?? tools.now.getTime()}`,
    dueAt: null,
    askedBy: input.askedBy,
  })
}
/** `doneById`: the supplier's person; null: told another way. */
export const closeClaimTasks = (tools: CommandTools, claimId: string, status: 'DONE' | 'CANCELLED', doneById: string | null = null): Promise<number> => closeTasksInCommand(tools, { recordType: RECORD, recordId: claimId, kinds: ['ANSWER_MESSAGE'], status, doneById })
