import type { ApiClient } from '../../../lib/api/client'
import { getShipment } from '../shipments/api'
import { movedByAnswer, type DoorDraft } from './door'

/**
 * The version a press after the door's question names. A label printed in the window, or a line put right there, moved the shipment on: then the one it
 * has now; else the one that was read, so that a change by somebody else is refused. Not read: the old one, and the server says what is the matter.
 */
export const versionNow = async (api: ApiClient, draft: DoorDraft | null, shipmentId: string, read: number): Promise<number> =>
  draft && movedByAnswer(draft, shipmentId) ? getShipment(api, shipmentId).then((shipment) => shipment.version, () => read) : read
