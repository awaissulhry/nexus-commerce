import type { FactoryClient } from '@nexus/factory-db'
import { events } from '@nexus/factory-domain/approvals-out/events'
import { holdWaitMs } from '@nexus/factory-domain/approvals-out/hold'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { EventEnvelope } from '@nexus/factory-domain/events/envelope'
import { COMMAND_SETTINGS, runCommand, type CommandCaller, type CommandTx } from '../../core/command'
import { serverClock, type Clock } from '../../core/time'
import { defineHandler, type EventHandler } from '../outbox/dispatch'
import { untilDue } from './hold-give'
import { adapterFor, reversalWords, tellAtOf, tellParty } from './override-acts'
import { lockRequest, RECORD } from './store'
import { makersOf } from './tell-makers'

/**
 * The party hears that its answer about the design of an order was taken back when the time for the office's Undo is over (./reverse-undo.ts), and not at all when it
 * was undone by then: nothing is written to its conversation before, so nothing ever has to be taken away from there.
 *
 * The office hears of it at the same time where goods were printed or cut with the design (./tell-makers.ts).
 *
 *   approval_request.reversed {tellAt}   the worker waits until then and writes OUR message, once: only while the very same taking back stands
 */

export const TELL_REVERSAL_HANDLER = 'approvalsOut.tellReversal'
const TOLD_ACTION = 'approvalsOut.toldReversal'
const reversed = events.find((event) => event.type === 'approval_request.reversed')!.payload

/** Whether the party was told of this taking back: with it (one from before it could be undone), or when its time came. */
export const wasTold = async (tx: FactoryClient | CommandTx, requestId: string, reversedAt: Date): Promise<boolean> => (await tellingsOf(tx, requestId, reversedAt)).length > 0
/** Whether the office was told to stop with the goods that were made with it (./tell-makers.ts). */
export const makersWereTold = async (tx: FactoryClient | CommandTx, requestId: string, reversedAt: Date): Promise<boolean> => (await tellingsOf(tx, requestId, reversedAt)).some((after) => typeof after.makersMessageId === 'string')

async function tellingsOf(tx: FactoryClient | CommandTx, requestId: string, reversedAt: Date): Promise<{ readonly makersMessageId?: unknown }[]> {
  const at = toUtcIso(reversedAt)
  const acts = await tx.auditLog.findMany({ where: { action: { in: [TOLD_ACTION, 'approvalsOut.reverse'] }, recordType: RECORD, recordId: requestId }, select: { after: true } })
  return acts.map(({ after }) => (after ?? {}) as { readonly reversedAt?: unknown; readonly messageId?: unknown; readonly makersMessageId?: unknown }).filter((after) => after.reversedAt === at && typeof after.messageId === 'string')
}

type Row = Awaited<ReturnType<typeof lockRequest>>
/** Whether this very taking back stands and nobody was told of it. Undone, or taken back once more since: then that one is told at its own time. */
const isToTell = async (tx: Parameters<typeof wasTold>[0], row: Pick<Row, 'id' | 'reversedAt' | 'reverseReason'>, tellAt: string): Promise<boolean> =>
  row.reversedAt !== null && row.reverseReason !== null && tellAtOf(row.reversedAt) === toUtcIso(new Date(tellAt)) && !(await wasTold(tx, row.id, row.reversedAt))

/** Tells the party (the handler's work; tests call it). Whether it was told now. */
export async function tellReversal(caller: CommandCaller, event: Pick<EventEnvelope, 'eventId' | 'payload'>, clock: Clock = serverClock): Promise<boolean> {
  const { requestId, tellAt } = reversed.parse(event.payload) as { readonly requestId: string; readonly tellAt?: string }
  if (!tellAt) return false
  const waits = await caller.withClient(async (client) => {
    const row = await client.approvalRequest.findUnique({ where: { id: requestId }, select: { id: true, reversedAt: true, reverseReason: true } })
    return row !== null && (await isToTell(client, row, tellAt))
  })
  if (!waits) return false
  const { result } = await runCommand(caller, { name: 'approvalsOut.tellReversal', idempotencyKey: `tell-reversal:${event.eventId}`, input: { requestId, tellAt } }, async (tools) => {
    const row = await lockRequest(tools.tx, requestId)
    // Undone in this very moment: nothing is said.
    const due = await isToTell(tools.tx, row, tellAt)
    const byId = due ? (await tools.tx.approvalRequest.findUniqueOrThrow({ where: { id: requestId }, select: { reversedById: true } })).reversedById : null
    const makers = due ? await makersOf(tools, row, { kind: 'TAKEN_BACK', byId }) : null
    const told = due ? await tellParty(tools, row, adapterFor(row), (locale) => reversalWords(row.reverseReason!, ['DESIGN_ASK_AGAIN'], locale), makers?.people) : null
    const note = await makers?.write()
    tools.audit({ action: TOLD_ACTION, recordType: RECORD, recordId: requestId, companyId: row.companyId, after: told ? { reversedAt: toUtcIso(row.reversedAt!), thread: told.thread, shared: told.shared, ...(note ? { makersMessageId: note.messageId } : {}), messageId: told.messageId } : { undone: true } })
    return { told: told !== null }
  }, { ...COMMAND_SETTINGS, clock })
  return result.told
}

/** The worker's handler (background.ts). */
export function tellReversalHandler(options: { readonly clock?: Clock } = {}): EventHandler {
  const clock = options.clock ?? serverClock
  const tellAtIn = (payload: unknown): unknown => (payload as { readonly tellAt?: unknown } | null)?.tellAt
  return defineHandler({
    name: TELL_REVERSAL_HANDLER,
    events: ['approval_request.reversed'],
    delayMs: (event, now) => holdWaitMs(tellAtIn(event.payload), now),
    async handle(event, tools) {
      const tellAt = tellAtIn(event.payload)
      if (!tellAt) return
      await untilDue(tellAt, clock)
      await tellReversal(tools.caller, event, clock)
    },
  })
}
