import { markRowsOf, templateFor, type MarkTemplate } from '@nexus/factory-domain/shipping/packaging/rules'
import type { CommandTx } from '../../../core/command'

/**
 * Box labels (2026-12-22): the template that prints a shipment's box labels — its customer's own live one, else its company's
 * live default, else null — with its rows and logos as they are kept. Another customer's template is never read (the brand wall:
 * its rows and its logo print on its own boxes only). An office or a system reader.
 */
export async function shipmentMarkTemplate(db: CommandTx, shipment: { readonly companyId: string; readonly partyId: string }): Promise<MarkTemplate | null> {
  const templates = await db.shippingMarkTemplate.findMany({
    where: { companyId: shipment.companyId, active: true, OR: [{ partyId: shipment.partyId }, { partyId: null }] },
    select: { partyId: true, fields: true, rows: true, logoFileId: true, secondLogoFileId: true, showCode: true, language: true, active: true },
  })
  const template = templateFor(templates, shipment.partyId)
  if (!template) return null
  return {
    rows: markRowsOf(template),
    logos: [template.logoFileId, template.secondLogoFileId].flatMap((fileId) => (fileId ? [{ fileId }] : [])),
    showCode: template.showCode,
    language: template.language,
  }
}
