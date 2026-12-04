import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { NewShipmentBody, ReadyCell } from '../api'
import type { NewShipmentModel } from '../list/list-model'

/**
 * owr-b-68 (BLOCKS D22, D45; the override kit) — "Ship before the release", pure. A person with shipping.unreleased.override may put a
 * BATCH style's garments that quality has not released yet on a shipment, with a reason (the API's warning SHIP_UNRELEASED, quality is
 * told); a serial-tracked style never. The ready read lists them only when asked (`unreleased`) by a holder of the right: each cell's
 * `beforeRelease`, beside its released `shippable`. The cap of a cell is both (model.ts `newShipmentCap`).
 */
export const SHIP_UNRELEASED_RIGHT = 'shipping.unreleased.override'

/** The person may ship a batch style's garments before their release (the hosts ask the ready read for them only then). */
export const mayShipUnreleasedOf = (permissions: readonly string[]): boolean => permissions.includes(SHIP_UNRELEASED_RIGHT)

/** A cell's garments not released yet that the read listed — the mark "N not released yet" beside its stepper; 0: none. */
export const notReleasedYet = (cell: Pick<ReadyCell, 'beforeRelease'>): number => Math.max(0, cell.beforeRelease ?? 0)

/**
 * What Create sends: the order, the other orders of ship together (the first = salesOrderId), who carries it, the lines — and, sent
 * again from "Do it anyway…", the override (the reason and the warnings' codes).
 */
export function newShipmentBodyOf(
  model: Pick<NewShipmentModel, 'others' | 'transportBy' | 'carrierCode' | 'serviceCode'> & { readonly salesOrderId: string },
  lines: NewShipmentBody['lines'],
  override?: OverrideInput,
): NewShipmentBody {
  const others = model.others ?? []
  return {
    salesOrderId: model.salesOrderId,
    // Ship together: every order of the new shipment, the first = salesOrderId (each checked against it; B-OP-047: N6 on).
    ...(others.length > 0 ? { salesOrderIds: [model.salesOrderId, ...others] } : {}),
    transportBy: model.transportBy,
    // Blank: the site's default carrier and service (the API fills them); none at all without a carrier.
    ...(model.transportBy === 'CARRIER'
      ? { ...(model.carrierCode.trim() ? { carrierCode: model.carrierCode.trim() } : {}), ...(model.serviceCode.trim() ? { serviceCode: model.serviceCode.trim() } : {}) }
      : { carrierCode: null, serviceCode: null }),
    lines,
    ...(override ? { override } : {}),
  }
}
