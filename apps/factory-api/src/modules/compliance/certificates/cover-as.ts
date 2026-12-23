import { newId } from '@nexus/factory-domain/core/ids'
import { acceptsCoverage, type CertificateStatus } from '@nexus/factory-domain/compliance/certificates/rules'
import type { CommandTools } from '../../../core/command'

/**
 * "The certificate covers it too: same cut, same leather." A product made like another one goes under the certificates that cover that one
 * now, never wider than there: the same sizes (of its own range), the same colours (its own that match), the same word on made to measure. A
 * judgement of the person who presses, who holds compliance.certificates.manage (the caller asks); the note and the audit say whose product it
 * was taken from. A certificate that takes no more coverage (expired, withdrawn) covers nothing new.
 */
export async function coverAsInCommand(tools: CommandTools, input: { readonly from: { readonly id: string; readonly code: string; readonly brandPartyId: string | null }; readonly to: { readonly id: string; readonly companyId: string | null; readonly brandPartyId: string | null; readonly sizes: readonly string[] }; readonly colourwayMap: ReadonlyMap<string, string> }): Promise<string[]> {
  const { tx, now } = tools
  const rows = await tx.certificateCoverage.findMany({ where: { styleId: input.from.id, status: 'ACTIVE' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { certificateId: true, colourwayIds: true, sizes: true, allowsMadeToMeasure: true } })
  const covered: string[] = []
  for (const row of rows) {
    // The certificate's row is held: a status that moved meanwhile is seen here.
    await tx.$queryRaw`SELECT "id" FROM "Certificate" WHERE "id" = ${row.certificateId}::uuid FOR UPDATE`
    const certificate = await tx.certificate.findUniqueOrThrow({ where: { id: row.certificateId }, select: { id: true, number: true, status: true, companyId: true } })
    if (!acceptsCoverage(certificate.status as CertificateStatus) || (certificate.companyId && input.to.companyId && certificate.companyId !== input.to.companyId)) continue
    const colourwayIds = row.colourwayIds.flatMap((id) => (input.colourwayMap.has(id) ? [input.colourwayMap.get(id)!] : []))
    const sizes = row.sizes.filter((size) => input.to.sizes.includes(size))
    // It names some colours or some sizes, and the new product has none of them: it does not cover it.
    if ((row.colourwayIds.length > 0 && colourwayIds.length === 0) || (row.sizes.length > 0 && sizes.length === 0)) continue
    const id = newId()
    const data = { styleId: input.to.id, colourwayIds, sizes, allowsMadeToMeasure: row.allowsMadeToMeasure, note: input.from.brandPartyId !== null && input.from.brandPartyId !== input.to.brandPartyId ? 'Same cut, same leather as another product of ours.' : `Same cut, same leather as ${input.from.code}.` }
    await tx.certificateCoverage.create({ data: { id, certificateId: certificate.id, ...data, createdAt: now, updatedAt: now, createdById: tools.context.audience === 'office' ? tools.context.actorId : null }, select: { id: true } })
    tools.audit({ recordType: 'CertificateCoverage', recordId: id, companyId: certificate.companyId, after: { certificateId: certificate.id, ...data, status: 'ACTIVE', likeStyleId: input.from.id } })
    tools.audit({ recordType: 'Certificate', recordId: certificate.id, companyId: certificate.companyId, after: { coverageAdded: id, ...data } })
    covered.push(certificate.number)
  }
  return covered
}
