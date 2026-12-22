import { inItaly } from '@nexus/factory-domain/documents/legal'
import type { PostalAddress } from '@nexus/factory-domain/documents/model'
import type { Reader } from './store'

/** The company's way to the tax office: null outside Italy (no file is made), else none, linked for practice, or linked. */
export async function taxOfficeOf(db: Reader, companyId: string): Promise<'none' | 'practice' | 'linked' | null> {
  const company = await db.company.findUnique({ where: { id: companyId }, select: { country: true, address: true } })
  if (!company || !inItaly({ country: company.country, address: company.address as unknown as PostalAddress | null })) return null
  const accounts = await db.integrationAccount.findMany({ where: { provider: 'SDI', companyId, status: { not: 'DISABLED' } }, select: { mode: true, status: true } })
  const only = accounts.length === 1 && accounts[0]!.status === 'ACTIVE' ? accounts[0]! : null
  return only === null ? 'none' : only.mode === 'LIVE' ? 'linked' : 'practice'
}
