import type { BoxSignIn } from '@nexus/factory-domain/shipping/cartons/marks'
import type { CommandTx } from '../../../core/command'

/** The portal a box label's link names (`/p/signin` takes the same two): the tenant's slug and the company's code. */
export async function boxSignInOf(db: CommandTx, of: { readonly companyId: string }): Promise<BoxSignIn | null> {
  const company = await db.company.findUnique({ where: { id: of.companyId }, select: { code: true, tenant: { select: { slug: true } } } })
  return company ? { tenant: company.tenant.slug, company: company.code } : null
}
