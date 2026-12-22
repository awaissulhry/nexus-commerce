import { newId } from '@nexus/factory-domain/core/ids'
import { boxesInUse, missingCartons, type UsualCarton } from '@nexus/factory-domain/shipping/usual-cartons'
import type { CommandTools, CommandTx } from '../../core/command'

/**
 * The boxes a packing bench starts with (factory-domain shipping/usual-cartons), made inside another command ("Fill in the usual things",
 * platform/admin/setup) whose caller has asked shipping.packaging.manage for the company and shown the person the list: only for a company
 * with no carton or box in use, with the same row and history as "Add a type".
 */

const language = (locale: string): 'en' | 'it' => (locale === 'en' ? 'en' : 'it')

/** What each of these companies has in use and lacks. Reads no cost. */
export async function cartonsOf(db: Pick<CommandTx, 'packagingType'>, companies: readonly { readonly id: string; readonly locale: string }[]): Promise<Map<string, { readonly boxes: number; readonly missing: readonly UsualCarton[] }>> {
  const types = companies.length === 0 ? [] : await db.packagingType.findMany({ where: { companyId: { in: companies.map((company) => company.id) } }, select: { companyId: true, kind: true, name: true, active: true } })
  return new Map(
    companies.map((company) => {
      const own = types.filter((row) => row.companyId === company.id)
      return [company.id, { boxes: boxesInUse(own), missing: missingCartons(own, language(company.locale)) }]
    }),
  )
}

/** How many were made: none when the company has one in use. Names in the company's language. */
export async function usualCartonsInCommand(tools: CommandTools, company: { readonly id: string; readonly locale: string }): Promise<number> {
  const { tx, now, context } = tools
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.usual-cartons', ${company.id}::text), 0))`
  const { missing } = (await cartonsOf(tx, [company])).get(company.id)!
  for (const { name, innerLengthCm, innerWidthCm, innerHeightCm, tareKg, maxWeightKg } of missing) {
    const id = newId()
    const values = { kind: 'CARTON' as const, name: name[language(company.locale)], innerLengthCm, innerWidthCm, innerHeightCm, tareKg, maxWeightKg, active: true }
    await tx.packagingType.create({ data: { id, companyId: company.id, ...values, createdAt: now, updatedAt: now, createdById: context.audience === 'office' ? context.actorId : null }, select: { id: true } })
    tools.audit({ recordType: 'PackagingType', recordId: id, companyId: company.id, after: values })
  }
  return missing.length
}
