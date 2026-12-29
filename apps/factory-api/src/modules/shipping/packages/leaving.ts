import { inBoth, type CheckResult } from '@nexus/factory-domain/core/overrides'
import { pieceKey } from '@nexus/factory-domain/shipping-packages/rules'
import { changeWaitsWords, PACKAGE_CHANGE_WAITS } from '@nexus/factory-domain/shipping-packages/words'
import type { CommandTools } from '../../../core/command'
import { tenantOf } from '../cells'
import { changeTouches, endChange } from './acts'
import { agreedOf, readPackage, refused, stepsOf, tryLockCustomer } from './store'

/**
 * Goods of a package leave while our change of it waits for the customer's yes: a stop that one press passes ("Send as last agreed"). Then
 * the goods go as both sides agreed last, the change ends, and the customer is told. Asked inside the command that lets the shipment leave,
 * with its other checks (../ddt/ddt.ts). A change about other goods of the package only does not stop these: it waits on.
 *
 * The command holds the shipment's row already, and an act on the package takes the customer's lock before a shipment's row: so the lock is
 * only tried here, never waited for without an end.
 */
export async function changeWaitsCheck(tools: CommandTools, shipment: { readonly id: string; readonly partyId: string; readonly packageId: string | null }): Promise<CheckResult | null> {
  if (shipment.packageId === null) return null
  if (!(await tryLockCustomer(tools.tx, tenantOf(tools.context), shipment.partyId))) refused('ANSWERED_NOW')
  const pack = await readPackage(tools.tx, shipment.packageId)
  if (pack?.state !== 'CHANGED') return null
  const agreed = agreedOf((await stepsOf(tools.tx, [pack.id])).get(pack.id) ?? [])
  if (agreed?.toState !== 'CONFIRMED') return null
  const lines = await tools.tx.shipmentLine.findMany({ where: { shipmentId: shipment.id }, select: { salesOrderLineId: true, size: true } })
  if (!changeTouches(pack, agreed, new Set(lines.map(pieceKey)))) return null
  const { en, it } = changeWaitsWords(pack.customerSeq)
  return { code: PACKAGE_CHANGE_WAITS, ...inBoth(en, it), overridable: true }
}

/** The stop was passed: the package is as agreed last, for all its shipments. */
export async function goesAsAgreed(tools: CommandTools, packageId: string): Promise<void> {
  await endChange(tools, packageId, { side: 'OFFICE', userId: tools.context.audience === 'office' ? tools.context.actorId : null, workerId: null })
}
