import { PRINT_LABELS } from '@nexus/factory-domain/auth/permissions/catalogue'
import { DomainError } from '@nexus/factory-domain/core/errors'
import { can } from '@nexus/factory-domain/core/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { queueLabel } from '../../../platform/print/jobs'
import { officeContextOf } from '../ledger/access'
import { tagsOf } from '../receiving/tags'

/**
 * The tags of the hides a delivery brought print by themselves right after the press, as on the goods-in tablet (receiving/tags.ts: one job
 * for each hide, the same key, so nothing prints twice): on the site's label printer when it has exactly one in use and the person may print
 * labels. Else nothing prints and the answer says so: the tags are printed from the hides. The delivery stands whatever the printer does.
 */
export async function printTagsOf(caller: CommandCaller, receipt: { readonly id: string; readonly hides: number }): Promise<{ printing: number; printer: string | null }> {
  if (receipt.hides === 0) return { printing: 0, printer: null }
  const context = officeContextOf(caller)
  const found = await caller.withClient(async (client) => {
    const row = await client.goodsReceipt.findUnique({ where: { id: receipt.id }, select: { siteId: true, companyId: true, status: true } })
    if (!row || row.status !== 'POSTED') return null
    const printers = await client.printer.findMany({ where: { siteId: row.siteId, kind: 'LABEL_ZPL', status: 'ACTIVE' }, select: { id: true, name: true }, take: 2 })
    const company = await client.company.findUnique({ where: { id: row.companyId }, select: { locale: true } })
    return { row, printer: printers.length === 1 ? printers[0]! : null, language: company?.locale === 'en' ? ('en' as const) : ('it' as const) }
  })
  if (!found?.printer || !can(actorOf(context), PRINT_LABELS, { companyId: found.row.companyId, siteId: found.row.siteId })) return { printing: 0, printer: null }
  const { tags } = await tagsOf(caller, receipt.id, undefined, found.language)
  let printing = 0
  for (const tag of tags) {
    try {
      await queueLabel(caller, { printerId: found.printer.id, recordType: 'Hide', recordId: tag.hideId, copies: 1, label: tag.label }, `hide-tag.${tag.hideId}`)
      printing++
    } catch (error) {
      if (!(error instanceof DomainError)) throw error
    }
  }
  return { printing, printer: found.printer.name }
}
