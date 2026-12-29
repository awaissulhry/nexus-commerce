import { checkInBoth } from '@nexus/factory-domain/compliance/gates/in-italian'
import type { CheckResult } from '@nexus/factory-domain/core/overrides'
import { PAPERS_NOT_ON_FILE } from '@nexus/factory-domain/quality/release/rules'
import { euLawHolds } from '@nexus/factory-domain/shipping/customs/rules'
import type { CommandTx } from '../../../core/command'
import { countryOf, shipToPlace } from '../customs/facts'
import type { ShipmentHeader } from '../store'
import { legOf } from '../warehouse-leg/store'
import { customerAddressOf } from '../warehouse-leg/way'
import { shipmentDocumentBlockers } from './read'

/**
 * Protective clothing reaches the EU only with its papers (Reg. (EU) 2016/425 art. 8(7), 8(8)): asked at EVERY door the goods leave by — the
 * factory's ("It left"), our warehouse's ("Send on") and that of one piece ("Send pieces…"). It holds when any place on the way that is still to
 * come lies where that law holds: a warehouse of ours outside the EU never takes it off goods for a customer inside it. A place whose country
 * nobody said counts as inside.
 */
export const lawHoldsAt = (...addresses: readonly unknown[]): boolean => addresses.some((address) => euLawHolds(countryOf(address), shipToPlace(address)))

/** Whether the law holds for the goods of this shipment: at the place they are sent to and, behind our warehouse, at the customer's. */
export async function lawHoldsFor(db: CommandTx, shipment: Pick<ShipmentHeader, 'id' | 'shipTo' | 'salesOrderId'>): Promise<boolean> {
  if (lawHoldsAt(shipment.shipTo)) return true
  if (!(await legOf(db, shipment.id))) return false
  return lawHoldsAt(await customerAddressOf(db, shipment))
}

/**
 * The check of a door: the papers that are not on file, a stop where the law holds (passed only by who may open that gate), elsewhere a warning
 * that whoever lets the goods leave passes with a reason. `styleIds`: only these styles leave. None missing: no check.
 */
export async function lawPapersChecks(tx: CommandTx, shipmentId: string, law: { readonly holds: boolean; readonly mayPass: boolean; readonly styleIds?: readonly string[] | undefined }): Promise<CheckResult[]> {
  const blockers = await shipmentDocumentBlockers(tx, shipmentId, law.styleIds)
  if (blockers.length === 0) return []
  const both = blockers.map((check) => checkInBoth(check).message)
  const en = [...both.map((words) => words.en), ...(law.holds ? [] : ['The goods go outside the EU: say why they leave without it.'])].join(' ')
  const it = [...both.map((words) => words.it), ...(law.holds ? [] : ['La merce va fuori dall’UE: di’ perché parte senza.'])].join(' ')
  return [{ code: PAPERS_NOT_ON_FILE, words: en, said: { en, it }, overridable: law.mayPass || !law.holds }]
}
