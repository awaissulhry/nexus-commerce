/**
 * Outbound › FBA — the write behind the press on Shipped (easy send slice 5): POST …/plans/:id/shipped marks every shipment
 * of the send that still waits here. Tested.
 *
 * The server answers 200 also when one shipment could not be marked (`done` false, `message` names it). That answer ends the
 * command, so the next press carries a new key: the old key would only repeat the old answer. An answer that never came
 * keeps the key, so pressing again cannot take the units out twice.
 */
import type { FbaPlanShippedAnswer, FbaPlanShippedRequest } from '@nexus/shared/fba-send'

import { getBackendUrl } from '@/lib/backend-url'
import { commandConflictMessage, commandKeyFor, sendCommand } from '@/lib/command-key'

import { DRAWER_COPY, refusalText } from '@/app/products/[id]/edit/_studio/matrix/fba/plansDrawer'
import { writeOutcome } from '../fbaShipments'

export type ShippedResult =
  | { kind: 'answer'; answer: FbaPlanShippedAnswer }
  /** No clear answer: it may have run. */
  | { kind: 'unknown' }
  | { kind: 'refused'; words: string }

const isAnswer = (body: unknown): body is FbaPlanShippedAnswer =>
  !!body && typeof body === 'object' && 'plan' in body && !!body.plan && 'done' in body && typeof body.done === 'boolean' && 'shipments' in body && Array.isArray(body.shipments)

export async function pressShipped(planId: string, request: FbaPlanShippedRequest): Promise<ShippedResult> {
  try {
    const { response, body, conflict } = await sendCommand(commandKeyFor(`fba-plan-shipped:${planId}`), `${getBackendUrl()}/api/fba/inbound/plans/${encodeURIComponent(planId)}/shipped`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request),
    })
    if (writeOutcome(response.status, body) === 'unknown') return { kind: 'unknown' }
    if (conflict) return { kind: 'refused', words: commandConflictMessage(conflict, DRAWER_COPY.request) }
    if (response.ok) return isAnswer(body) ? { kind: 'answer', answer: body } : { kind: 'refused', words: DRAWER_COPY.noPlanInAnswer }
    const { message, problems } = refusalText(response.status, body)
    return { kind: 'refused', words: [message, ...problems].join(' · ') }
  } catch {
    return { kind: 'unknown' }
  }
}
