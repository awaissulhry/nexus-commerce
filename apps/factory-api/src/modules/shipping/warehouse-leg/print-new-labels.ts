import { DomainError } from '@nexus/factory-domain/core/errors'
import type { CommandCaller } from '../../../core/command'
import type { PackCallers } from '../cells'
import { printMarks } from '../cartons/marks'
import { newLabelsOf, newLabelView, type Sent } from './new-labels'

/**
 * After "Send on": the new labels on the warehouse's label printer. The goods are on their way whatever becomes of the print: what did not come out
 * is said, and stands in red until it is printed.
 */
export async function printNewLabels(callers: PackCallers, shipment: Sent, idempotencyKey: string | undefined) {
  const read = async (caller: CommandCaller) => (await caller.withClient((client) => newLabelsOf(client, [shipment]))).get(shipment.id) ?? []
  const due = (await read(callers.caller)).filter((box) => !box.good)
  let problem: string | null = null
  if (due.length > 0) {
    try {
      await printMarks(callers, shipment.id, { parcelIds: due.map((box) => box.id) }, idempotencyKey ? `${idempotencyKey}.labels` : undefined)
    } catch (error) {
      if (!(error instanceof DomainError)) throw error
      problem = error.message
    }
  }
  return { ...newLabelView(await read(callers.caller)), problem }
}
