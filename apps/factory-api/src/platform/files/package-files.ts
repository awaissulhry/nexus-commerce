import { can, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { SHIPPING_MANAGE, SHIPPING_PACK, SHIPPING_PLAN } from '@nexus/factory-domain/shipping/permissions'
import { isFactoryDesigner } from '@nexus/factory-domain/threads/designer/contact'
import type { CommandCaller } from '../../core/command'

/** The record a customer's own label hangs on: the package it asked for. */
export const PACKAGE_RECORD = 'Package'

const OPENED_BY: readonly Permission[] = [SHIPPING_PLAN, SHIPPING_MANAGE, SHIPPING_PACK]

/**
 * Who opens the files of a package in the office: who plans, manages or packs shipments of its company and customer; never a factory designer,
 * who reads nothing of the people in a package (modules/shipping/packages/office asRead). A package that is gone: nobody.
 */
export async function opensPackageFiles(caller: CommandCaller, actor: Actor, packageId: string): Promise<boolean> {
  const pack = await caller.withClient((client) => client.package.findUnique({ where: { id: packageId }, select: { companyId: true, partyId: true } }))
  if (pack === null) return false
  const at = { companyId: pack.companyId, partyId: pack.partyId }
  return !isFactoryDesigner(actor, at) && OPENED_BY.some((permission) => can(actor, permission, at))
}
