import type { CommandTools } from '../../../core/command'
import { toldAfterAll } from '../../../platform/tasks/by-hand'

/** The task that asks a person to tell a supplier "we paid you", one for each payment list and supplier (./remittance.ts). */
export const remittanceTaskKeyOf = (proposalId: string, partyId: string): string => `remittance|${proposalId}|${partyId}`

/** Inside the command that took a supplier invoice's payment back: where nothing of the list is paid any more, nobody is asked to tell them so. */
export async function nothingToTell(tools: CommandTools, invoiceId: string): Promise<void> {
  const lists = await tools.tx.paymentProposalLine.findMany({ where: { supplierInvoiceId: invoiceId }, select: { proposalId: true, partyId: true } })
  for (const { proposalId, partyId } of lists) {
    const paid = await tools.tx.paymentProposalLine.count({ where: { proposalId, partyId, supplierInvoice: { status: 'PAID' } } })
    if (paid === 0) await toldAfterAll(tools, remittanceTaskKeyOf(proposalId, partyId), 'NOT_PAID')
  }
}
