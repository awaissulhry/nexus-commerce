import type { LabelRefusal } from '@nexus/factory-domain/production/serials/rules'
import type { CommandCaller } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { certificateGateFor } from '../../compliance/certificates/gate'
import { labelPrintGate, type LabelGate } from '../../compliance/gates/at-steps'
import { classLabelHoldFor } from '../../compliance/type-changes/reviews'
import { printDay } from './facts'
import { gatedLabel } from './labels'
import { readCells, type LabelHeader } from './store'

/**
 * What no reason passes of a garment that has no label: a change to the approved type that waits for its answer (asked of the certificate
 * itself, so also of an order without a label, and while no printer is there), and a rule of the label print (compliance/gates). A garment
 * may be released before its label is on it; never one whose certificate or rule holds it. Null: nothing holds it. A certificate that covers
 * nothing is the release's own check. Asked by every page that releases garments: the quick check of a basket and the check's own page.
 */
export async function labelHeldBy(caller: CommandCaller, header: LabelHeader, cellId: string, gate?: LabelGate): Promise<LabelRefusal | null> {
  const change = await caller.withClient(async (client) => {
    const cell = (await readCells(client, header.id)).find((entry) => entry.id === cellId)
    if (!cell) return null
    const answer = await certificateGateFor(client, { styleId: header.styleId, colourwayId: cell.colourwayId, size: cell.size }, printDay(serverClock.now()))
    return answer.outcome === 'covered' && answer.certificate ? classLabelHoldFor(client, header.styleRevisionId, answer.certificate.id) : null
  })
  if (change) return { code: 'CERTIFICATE', message: change, fix: 'Tell quality: the change to the approved type waits for its answer.', cellId }
  return header.labelTemplateId === null ? null : (gate ?? (await labelPrintGate(caller, gatedLabel(header), [cellId]))).refusalFor(cellId)
}
