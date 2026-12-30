import { mayBeOurs, type OursBy } from '@nexus/factory-domain/payables/from-file/ours'
import type { ReceivedDocument, ReceivedParty } from '@nexus/factory-domain/payables/fatturapa'
import type { AddressFields } from '@nexus/factory-domain/parties/addresses'
import type { TaxIdentityFields } from '@nexus/factory-domain/parties/tax'
import { DomainError, NotFoundError, said } from '@nexus/factory-domain/core/errors'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { PARTIES_MANAGE } from '@nexus/factory-domain/parties/permissions'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { assertNoTaxDuplicate, insertAddress, insertTaxIdentity, lockParty, mayWrite } from '../../parties/store'
import { officeOf, type Reader } from '../store'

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
  /** This person may write on them: a supplier of every company is changed only by a role over every company, here as on their own page. */
  readonly may: boolean
}

const notYours = (name: string): DomainError => {
  const message = said(`${name} is a supplier of every company: their tax number is written by who may change them for every company.`, `${name} è un fornitore di tutte le società: la sua partita IVA la scrive chi lo può cambiare per tutte.`)
  return new DomainError('conflict', message, [{ path: 'refusal/OURS_NOT_YOU', message }])
}

const SUPPLYING = ['SUPPLIER', 'SUBCONTRACTOR'] as const
const NUMBERLESS = { taxIdentities: { none: { OR: [{ vatNumber: { not: null } }, { fiscalCode: { not: null } }] } } }

/** Read by who reaches every supplier of the company only: it names one of them. */
export async function maybeOurs(db: Reader, actor: Actor, companyId: string, sender: ReceivedParty, documents: readonly Pick<ReceivedDocument, 'orders'>[]): Promise<MaybeOurs | null> {
  const rows = await db.party.findMany({
    where: { OR: [{ companyId: null }, { companyId }], roles: { hasSome: [...SUPPLYING] }, status: { notIn: ['BLOCKED', 'ARCHIVED'] }, country: sender.country ?? 'IT', ...NUMBERLESS },
    select: { id: true, companyId: true, code: true, legalName: true, tradeName: true },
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
  return found && row ? { id: row.id, code: row.code, name: row.tradeName ?? row.legalName, by: found.by, order: found.order, may: mayWrite(actor, PARTIES_MANAGE, row) } : null
}

/** What a yes wrote on the supplier: for the way back. */
export interface Given {
  readonly partyId: string
  readonly taxIdentityId: string
  readonly version: number
  readonly addressId: string | null
}

/** Yes, it is ours: the numbers of the file are theirs from today, and its address when they have none. The caller holds the party and looked again. */
export async function giveNumbers(tools: CommandTools, ours: MaybeOurs, identity: TaxIdentityFields, address: AddressFields | null): Promise<Given> {
  const { tx } = tools
  if (!ours.may) throw notYours(ours.name)
  const party = await tx.party.findUniqueOrThrow({ where: { id: ours.id }, select: { id: true, companyId: true, code: true } })
  await assertNoTaxDuplicate(tx, tools.context, party.id, identity)
  // Said today already how they pay tax, without a number: that line gets it (one a day).
  const today = await tx.partyTaxIdentity.findFirst({ where: { partyId: party.id, validFrom: new Date(`${identity.validFrom}T00:00:00.000Z`) }, select: { id: true } })
  if (today) await tx.partyTaxIdentity.update({ where: { id: today.id }, data: { ...identity, validFrom: new Date(`${identity.validFrom}T00:00:00.000Z`), version: { increment: 1 } }, select: { id: true } })
  const id = today?.id ?? (await insertTaxIdentity(tools, party, identity))
  tools.audit({ recordType: 'Party', recordId: party.id, companyId: party.companyId, after: { taxIdentity: { id, ...identity } } })
  tools.emit({ type: 'party.tax_identity_changed', subject: party.id, companyId: party.companyId, payload: { partyId: party.id, code: party.code, taxIdentityId: id } })
  const { version } = await tx.partyTaxIdentity.findUniqueOrThrow({ where: { id }, select: { version: true } })
  const none = address !== null && !(await tx.partyAddress.findFirst({ where: { partyId: party.id, status: 'ACTIVE' }, select: { id: true } }))
  return { partyId: party.id, taxIdentityId: id, version, addressId: none ? await insertAddress(tools, party, address, { isDefaultBillTo: true, isDefaultShipTo: false }) : null }
}

/** Asked before the way back does anything: whoever may not write on them takes nothing off them. */
export async function mayTakeBack(caller: CommandCaller, given: Pick<Given, 'partyId'>): Promise<void> {
  const context = officeOf(caller)
  const party = await caller.withClient((db) => db.party.findUnique({ where: { id: given.partyId }, select: { id: true, companyId: true, legalName: true, tradeName: true } }))
  if (!party) throw new NotFoundError('Party not found.')
  if (!mayWrite(actorOf(context), PARTIES_MANAGE, party)) throw notYours(party.tradeName ?? party.legalName)
}

/**
 * The way back: the numbers are taken off them again, and the address that came with them, so the next file asks once more. They stay when somebody
 * corrected them meanwhile, or when an invoice with these numbers stands here.
 */
export async function takeNumbersBack(caller: CommandCaller, given: Given, idempotencyKey: string): Promise<{ readonly back: boolean; readonly name: string }> {
  const { result } = await command(caller, { name: 'payables.takeNumbersBack', idempotencyKey, input: { ...given } }, async (tools) => {
    const { tx } = tools
    await lockParty(tx, given.partyId)
    const party = await tx.party.findUniqueOrThrow({ where: { id: given.partyId }, select: { id: true, companyId: true, code: true, legalName: true, tradeName: true } })
    const name = party.tradeName ?? party.legalName
    if (!mayWrite(actorOf(tools.context), PARTIES_MANAGE, party)) throw notYours(name)
    const identity = await tx.partyTaxIdentity.findUnique({ where: { id: given.taxIdentityId }, select: { partyId: true, version: true, vatNumber: true, fiscalCode: true } })
    const stands = await tx.supplierInvoice.findFirst({ where: { partyId: party.id, status: { not: 'VOIDED' }, OR: [{ source: 'SDI' }, { xmlFileId: { not: null } }] }, select: { id: true } })
    const back = identity !== null && identity.partyId === party.id && identity.version === given.version && stands === null
    if (back) {
      await tx.partyTaxIdentity.update({ where: { id: given.taxIdentityId }, data: { vatNumber: null, fiscalCode: null, version: { increment: 1 } }, select: { id: true } })
      if (given.addressId) await tx.partyAddress.updateMany({ where: { id: given.addressId, partyId: party.id, version: 1 }, data: { status: 'ARCHIVED', isDefaultBillTo: false, isDefaultShipTo: false, version: { increment: 1 } } })
      tools.emit({ type: 'party.tax_identity_changed', subject: party.id, companyId: party.companyId, payload: { partyId: party.id, code: party.code, taxIdentityId: given.taxIdentityId } })
    }
    tools.audit({ recordType: 'Party', recordId: party.id, companyId: party.companyId, ...(back ? { before: { taxIdentity: { id: given.taxIdentityId, vatNumber: identity.vatNumber, fiscalCode: identity.fiscalCode } } } : {}), after: { taxIdentity: back ? { id: given.taxIdentityId, vatNumber: null, fiscalCode: null } : { stays: true } } })
    return { back, name }
  })
  return result
}
