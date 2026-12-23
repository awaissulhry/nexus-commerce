import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { normalizeAddress } from '@nexus/factory-domain/email/rules'

/** Whom a mail went to, and which of these addresses the letter that came back called wrong. */
export interface SentTo {
  readonly to: readonly string[]
  readonly cc: readonly string[]
  readonly bcc: readonly string[]
}

/** The audit row that says at which places of a mail (`to/0`) a wrong address stood when it came back (returned.ts). */
export const RETURNED_AT = 'email.cameBackAt'
export const placesOf = (mail: SentTo) => (['to', 'cc', 'bcc'] as const).flatMap((field) => mail[field].map((address, index) => ({ at: `${field}/${index}`, address: normalizeAddress(address) })))

/** The addresses of a mail that came back which the letter called wrong. (A mail domain's service blocks them itself: then the block says it.) */
export async function wrongAddressesOf(db: FactoryClient | Prisma.TransactionClient, row: SentTo & { readonly id: string }): Promise<ReadonlySet<string>> {
  const places = placesOf(row)
  const said = (await db.auditLog.findMany({ where: { recordType: 'EmailOutbound', recordId: row.id, action: RETURNED_AT }, select: { after: true } })).flatMap((entry) => (entry.after as { at?: string[] } | null)?.at ?? [])
  if (said.length > 0) return new Set(places.filter((place) => said.includes(place.at)).map((place) => place.address))
  const blocked = await db.suppression.findMany({ where: { address: { in: places.map((place) => place.address) }, reason: 'BOUNCE' }, select: { address: true } })
  return new Set(blocked.map((entry) => entry.address))
}

/** Did a mail that came back still reach somebody: one of several had a wrong address? Nobody knows which one it was: it may have. */
export async function reachedSomebody(db: FactoryClient | Prisma.TransactionClient, row: SentTo & { readonly id: string }): Promise<boolean> {
  const all = placesOf(row).map((place) => place.address)
  if (all.length < 2) return false
  const wrong = await wrongAddressesOf(db, row)
  return wrong.size === 0 || all.some((address) => !wrong.has(address))
}
