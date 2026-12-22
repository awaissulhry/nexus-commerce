import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { SHIPPING_MANAGE, SHIPPING_PACK, SHIPPING_PLAN } from '@nexus/factory-domain/shipping/permissions'
import type { CommandCaller } from '../../core/command'

/** The record a customer's own label hangs on: the package it asked for. */
export const PACKAGE_RECORD = 'Package'

/** Who opens the files of a package in the office: who plans, manages or packs shipments of its company and customer. A package that is gone: nobody. */
export async function opensPackageFiles(caller: CommandCaller, actor: Actor, packageId: string): Promise<boolean> {
  const pack = await caller.withClient((client) => client.package.findUnique({ where: { id: packageId }, select: { companyId: true, partyId: true } }))
  return pack !== null && [SHIPPING_PLAN, SHIPPING_MANAGE, SHIPPING_PACK].some((permission) => can(actor, permission, { companyId: pack.companyId, partyId: pack.partyId }))
}
