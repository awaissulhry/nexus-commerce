import type { FactoryClient } from '@nexus/factory-db'
import { holdWaitMs } from '@nexus/factory-domain/approvals-out/hold'
import type { ApprovalDecision } from '@nexus/factory-domain/approvals-out/kinds'
import { events } from '@nexus/factory-domain/approvals-out/events'
import { isDomainError } from '@nexus/factory-domain/core/errors'
import { COMMAND_SETTINGS, runCommand, type CommandCaller } from '../../core/command'
import { serverClock, type Clock } from '../../core/time'
import { defineHandler, type EventHandler } from '../outbox/dispatch'
import { giveWaited } from './answer'
import { settleRequest } from './settle'
import { lockRequest, readPartner, RECORD } from './store'

/**
 * The end of an answer that waited its seconds (./hold.ts): the worker's handler on `approval_request.answer_held`, and the sweep for one
 * the worker missed. The answer is given as the person who pressed, in the partner's own scope and with every rule of an answer
 * (./answer.ts giveWaited), then settled as any other. Nothing is given that was taken back: the request is locked first, and the kept
 * answer is read again behind that lock, where an Undo waits too. A request that takes no answer any more (withdrawn, changed, answered by a
 * colleague meanwhile) ends the kept answer REFUSED: an open one waits on the customer's Home again.
 */

export const HELD_ANSWER_HANDLER = 'approvalsOut.heldAnswer'

export type HoldEnd = 'GIVEN' | 'REFUSED' | 'NOTHING'

/** Thrown inside the answer's own transaction: it was taken back a moment before. */
class HoldEnded extends Error {}

export interface GiveCallers {
  readonly system: CommandCaller
  readonly asPartner: (who: { readonly actorId: string; readonly partyId: string }) => CommandCaller
}

/** The question's files that were on the screen at the press, as the press's own audit row keeps them: the end of the wait asks for the same ones. */
async function filesLookedAt(client: FactoryClient, holdId: string, requestId: string): Promise<string[] | undefined> {
  const pressed = await client.auditLog.findFirst({ where: { action: 'approvalsOut.hold', recordType: RECORD, recordId: requestId, after: { path: ['holdId'], equals: holdId } }, select: { after: true } })
  const files = (pressed?.after as { files?: unknown } | null | undefined)?.files
  return Array.isArray(files) ? files.filter((id): id is string => typeof id === 'string') : undefined
}

export async function giveHeld(callers: GiveCallers, holdId: string, clock: Clock = serverClock): Promise<HoldEnd> {
  const { system } = callers
  const hold = await system.withClient((client) => client.approvalAnswerHold.findUnique({ where: { id: holdId } }))
  if (!hold || hold.state !== 'WAITING' || hold.finalAt.getTime() > clock.now().getTime()) return 'NOTHING'
  const { requestId, partyId, heldById } = hold
  const caller = callers.asPartner({ actorId: heldById, partyId })
  const files = await system.withClient((client) => filesLookedAt(client, holdId, requestId))
  try {
    await giveWaited(
      { caller, system, clock, seesPrices: hold.seesPrices, ipHash: hold.ipHash, userAgent: hold.userAgent, link: null },
      { tenantId: hold.tenantId, partyId, userId: heldById },
      requestId,
      { decision: hold.decision as ApprovalDecision, answer: hold.answer, typedName: hold.signedAs, version: hold.requestVersion, files },
      `held-answer:${holdId}`,
      async (tools) => {
        await lockRequest(tools.tx, requestId)
        if ((await tools.tx.approvalAnswerHold.findUnique({ where: { id: holdId }, select: { state: true } }))?.state !== 'WAITING') throw new HoldEnded()
      },
    )
  } catch (error) {
    if (error instanceof HoldEnded) return 'NOTHING'
    // Answered by an earlier try of this job, or no longer to be answered: the request itself says which (below).
    if (!isDomainError(error)) throw error
  }
  const request = await system.withClient((client) => readPartner(client, requestId))
  const given = request?.answeredByUserId === heldById && request.status === hold.decision
  const { result } = await runCommand(system, { name: 'approvalsOut.holdEnd', input: { holdId } }, async (tools) => {
    const state = given ? ('GIVEN' as const) : ('REFUSED' as const)
    const { count } = await tools.tx.approvalAnswerHold.updateMany({ where: { id: holdId, state: 'WAITING' }, data: { state, endedAt: tools.now, updatedAt: tools.now, version: { increment: 1 } } })
    tools.audit({ action: 'approvalsOut.holdEnd', recordType: RECORD, recordId: requestId, companyId: hold.companyId, after: { holdId, state: count === 1 ? state : null } })
    return { state: count === 1 ? state : null }
  }, { ...COMMAND_SETTINGS, clock })
  if (given) await settleRequest(system, requestId, clock)
  return result.state ?? 'NOTHING'
}

const held = events.find((event) => event.type === 'approval_request.answer_held')!.payload
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** The worker's handler (background.ts). A job may run a moment early (another clock): it waits what is left. */
export function heldAnswerHandler(options: { readonly clock?: Clock } = {}): EventHandler {
  const clock = options.clock ?? serverClock
  const finalAtOf = (payload: unknown): unknown => (payload as { readonly finalAt?: unknown } | null)?.finalAt
  return defineHandler({
    name: HELD_ANSWER_HANDLER,
    events: ['approval_request.answer_held'],
    delayMs: (event, now) => holdWaitMs(finalAtOf(event.payload), now),
    async handle(event, tools) {
      if (!tools.asPartner) return
      const { holdId, finalAt } = held.parse(event.payload) as { readonly holdId: string; readonly finalAt: string }
      const left = holdWaitMs(finalAt, clock.now())
      if (left > 0) await sleep(left)
      await giveHeld({ system: tools.caller, asPartner: tools.asPartner }, holdId, clock)
    },
  })
}
