import type { Prisma } from '@nexus/factory-db'
import type { CommandTools } from '../../../core/command'
import { addressOf, auditedSite, SITE } from './org'

/**
 * Where a company's places are. The only place of a company that says no address of its own is where the company is: that address is
 * offered for it (the window of a new site, its page, "Fill in the usual things"). With a second place nobody guesses which one is there.
 */

type Client = Pick<Prisma.TransactionClient, 'site' | 'company'>

/** The company's address for each of these sites that has none and is its company's only active place. */
export async function addressesToStart(client: Client, siteIds: readonly string[]): Promise<Map<string, NonNullable<ReturnType<typeof addressOf>>>> {
  const found = new Map<string, NonNullable<ReturnType<typeof addressOf>>>()
  const bare = (await client.site.findMany({ where: { id: { in: [...siteIds] }, status: 'ACTIVE' }, select: { id: true, companyId: true, address: true, company: { select: { address: true, country: true } } } })).filter((site) => addressOf(site.address) === null)
  if (bare.length === 0) return found
  const places = await client.site.groupBy({ by: ['companyId'], where: { companyId: { in: bare.map((site) => site.companyId) }, status: 'ACTIVE' }, _count: { _all: true } })
  const alone = new Set(places.filter((row) => row._count._all === 1).map((row) => row.companyId))
  for (const site of bare) {
    const address = addressOf(site.company.address, site.company.country)
    // Half an address (the company's page may hold one) is none for a paper.
    if (address && address.line1 !== '' && address.city !== '' && (address.postalCode !== '' || address.country !== 'IT') && alone.has(site.companyId)) found.set(site.id, address)
  }
  return found
}

/** Inside a command whose caller has asked sites.manage: the only place of a company gets the company's address, while it has none. True: written. */
export async function addressFromCompanyInCommand({ tx, audit }: CommandTools, site: { readonly id: string }): Promise<boolean> {
  await tx.$queryRaw`SELECT "id" FROM "Site" WHERE "id" = ${site.id}::uuid FOR UPDATE`
  const address = (await addressesToStart(tx, [site.id])).get(site.id)
  if (!address) return false
  const before = await tx.site.findUniqueOrThrow({ where: { id: site.id }, select: SITE })
  const row = await tx.site.update({ where: { id: site.id }, data: { address: { ...address }, version: { increment: 1 } }, select: SITE })
  audit({ action: 'org.editSite', recordType: 'Site', recordId: row.id, companyId: row.companyId, siteId: row.id, before: auditedSite(before), after: auditedSite(row) })
  return true
}
