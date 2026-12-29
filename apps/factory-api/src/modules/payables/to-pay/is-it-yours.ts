import { mayBeOurs, type OursBy } from '@nexus/factory-domain/payables/from-file/ours'
import type { ReceivedDocument, ReceivedParty } from '@nexus/factory-domain/payables/fatturapa'
import type { AddressFields } from '@nexus/factory-domain/parties/addresses'
import type { TaxIdentityFields } from '@nexus/factory-domain/parties/tax'
import type { CommandTools } from '../../../core/command'
import { assertNoTaxDuplicate, insertAddress, insertTaxIdentity } from '../../parties/store'
import type { Reader } from '../store'

/**
 * A supplier made in passing has a name and orders, and no tax number: their first e-invoice does not find them. Then the page asks "Is it yours?"
 * (factory-domain payables/from-file/ours). Yes: the numbers and the address of the file are written on them, and the bill finds its orders.
 * One that has any tax number already is never asked for: that is somebody else.
 */
export interface MaybeOurs {
  readonly id: string
  readonly code: string
  readonly name: string
  readonly by: OursBy
  readonly order: string | null
}

const SUPPLYING = ['SUPPLIER', 'SUBCONTRACTOR'] as const
const NUMBERLESS = { taxIdentities: { none: { OR: [{ vatNumber: { not: null } }, { fiscalCode: { not: null } }] } } }

/** Read by who reaches every supplier of the company only: it names one of them. */
export async function maybeOurs(db: Reader, companyId: string, sender: ReceivedParty, documents: readonly Pick<ReceivedDocument, 'orders'>[]): Promise<MaybeOurs | null> {
  const rows = await db.party.findMany({
    where: { OR: [{ companyId: null }, { companyId }], roles: { hasSome: [...SUPPLYING] }, status: { notIn: ['BLOCKED', 'ARCHIVED'] }, country: sender.country ?? 'IT', ...NUMBERLESS },
    select: { id: true, code: true, legalName: true, tradeName: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  if (rows.length === 0) return null
  const named = documents.flatMap((document) => document.orders.map((order) => order.document))
  const ids = rows.map((row) => row.id)
  const orders = new Map<string, string[]>()
  if (named.some((number) => number)) {
    const where = { companyId, partyId: { in: ids } }
    for (const row of [...(await db.purchaseOrder.findMany({ where, select: { partyId: true, number: true } })), ...(await db.subcontractOrder.findMany({ where, select: { partyId: true, number: true } }))]) orders.set(row.partyId, [...(orders.get(row.partyId) ?? []), row.number])
  }
  const found = mayBeOurs(sender, named, rows.map((row) => ({ ...row, orders: orders.get(row.id) ?? [] })))
  const row = found && rows.find((one) => one.id === found.id)
  return found && row ? { id: row.id, code: row.code, name: row.tradeName ?? row.legalName, by: found.by, order: found.order } : null
}

/** Yes, it is ours: the numbers of the file are theirs from today, and its address when they have none. The caller holds the party and looked again. */
export async function giveNumbers(tools: CommandTools, ours: MaybeOurs, identity: TaxIdentityFields, address: AddressFields | null): Promise<void> {
  const { tx } = tools
  const party = await tx.party.findUniqueOrThrow({ where: { id: ours.id }, select: { id: true, companyId: true, code: true } })
  await assertNoTaxDuplicate(tx, tools.context, party.id, identity)
  // Said today already how they pay tax, without a number: that line gets it (one a day).
  const today = await tx.partyTaxIdentity.findFirst({ where: { partyId: party.id, validFrom: new Date(`${identity.validFrom}T00:00:00.000Z`) }, select: { id: true } })
  if (today) await tx.partyTaxIdentity.update({ where: { id: today.id }, data: { ...identity, validFrom: new Date(`${identity.validFrom}T00:00:00.000Z`), version: { increment: 1 } }, select: { id: true } })
  const id = today?.id ?? (await insertTaxIdentity(tools, party, identity))
  tools.audit({ recordType: 'Party', recordId: party.id, companyId: party.companyId, after: { taxIdentity: { id, ...identity } } })
  tools.emit({ type: 'party.tax_identity_changed', subject: party.id, companyId: party.companyId, payload: { partyId: party.id, code: party.code, taxIdentityId: id } })
  if (address && !(await tx.partyAddress.findFirst({ where: { partyId: party.id }, select: { id: true } }))) await insertAddress(tools, party, address, { isDefaultBillTo: true, isDefaultShipTo: false })
}
