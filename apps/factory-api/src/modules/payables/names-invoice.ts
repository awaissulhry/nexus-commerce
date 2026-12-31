import { heldByKept } from './to-pay/claims'
import { inWords, ValidationError } from '@nexus/factory-domain/core/errors'
import { PAYABLES_MANAGE } from '@nexus/factory-domain/payables/permissions'
import { command, type CommandCaller } from '../../core/command'
import { creditedOf, detailInCommand, RefusedError } from './invoices'
import { keptByApprovedList, refreshDraftLines } from './pay-with'
import { invoiceInCommand, invoiceRecord, officeInvoice, RECORD } from './store'
import type { DetailView } from './views'

/**
 * payables.manage: which invoice an open credit note is for, said by a person (null: none), also of an approved one and of one from SDI: what the
 * supplier's file says stays in the file. Not while an approved payment list counts it. The lists that are still drafts follow.
 */
export async function nameInvoice(caller: CommandCaller, invoiceId: string, input: { readonly version: number; readonly creditOfId: string | null }, idempotencyKey?: string): Promise<{ invoice: DetailView }> {
  await officeInvoice(caller, invoiceId, PAYABLES_MANAGE)
  const { result } = await command(caller, { name: 'payables.nameInvoice', idempotencyKey, input: { invoiceId, ...input }, record: invoiceRecord(invoiceId, input.version, { creditOfId: input.creditOfId }) }, async (tools) => {
    const { tx } = tools
    const before = await invoiceInCommand(tx, invoiceId)
    if (before.kind !== 'CREDIT_NOTE') throw new ValidationError('Only a credit note names the invoice it credits.', [{ path: 'body/creditOfId', ...inWords('Only a credit note names the invoice it credits.', 'Solo una nota di credito dice per quale fattura è.') }])
    if (before.status === 'PAID' || before.status === 'VOIDED') throw new RefusedError([{ code: 'NOT_OPEN', ...inWords(`Credit note ${before.number} is ${before.status === 'PAID' ? 'settled' : 'voided'}: it stays as it is.`, before.status === 'PAID' ? `La nota di credito ${before.number} è già usata: resta com’è.` : `La nota di credito ${before.number} è annullata: resta com’è.`) }])
    await keptByApprovedList(tx, before)
    await heldByKept(tx, before)
    const creditOfId = input.creditOfId ? await creditedOf(tx, input.creditOfId, before) : null
    await tx.supplierInvoice.update({ where: { id: invoiceId }, data: { creditOfId }, select: { id: true } })
    if (before.status === 'APPROVED') for (const id of new Set([before.creditOfId, creditOfId])) if (id) await refreshDraftLines(tools, { id, companyId: before.companyId })
    tools.audit({ action: 'payables.nameInvoice', recordType: RECORD, recordId: invoiceId, companyId: before.companyId, before: { creditOfId: before.creditOfId }, after: { step: before.version, creditOfId } })
    tools.emit({ type: 'supplier_invoice.changed', subject: invoiceId, companyId: before.companyId, payload: { supplierInvoiceId: invoiceId, partyId: before.partyId, status: before.status, matchStatus: before.matchStatus, fields: ['creditOfId'] } })
    return { invoice: await detailInCommand(tools, invoiceId) }
  })
  return result
}
