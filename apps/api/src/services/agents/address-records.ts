/**
 * Round 37 — where somebody lives, in the records of the requests that carry it (`set-order-address`).
 *
 * A request is kept for ever, and the person who approves it must read the new address. So the address stands in the request only while it
 * waits, is parked or runs. Then it goes out of every record of it:
 *
 *   the run of a call         never has it, nor in the title of a plan (secret-args.ts `keptArgs`).
 *   the request, a plan step  the argument, the lines of the preview, and the mark that says which address it was asked on.
 *   the title of a plan       Claude wrote it: the parts of the address in it become [address] and [name].
 *   the taught example        is made without it (exemplar.service.ts), and so is the list of the old Approvals door.
 *   the change, the history   never had it: the tool puts none there, and none into an error.
 *
 * What stays: which order, which parts changed (street, town), when, who said yes. The address itself stands in the order alone.
 *
 * At once: when the request ran, was refused, or was replaced (approval-gate.service.ts, change-plan.service.ts). And every 30 seconds for
 * all others: too old, closed by something else, a run that died, a clean that failed (approval-inbox.service.ts
 * `runApprovalMaintenance`). When the buyer is forgotten: buyer-text.ts.
 *
 * It imports no tool: the gate and the buyers' own services call it.
 */
import type { Prisma } from '@nexus/database'
import { workspaceIdForQuery } from '@nexus/database/workspace-context'
import { personOfAddress, withoutPerson, type PersonInText } from '@nexus/shared/message-privacy'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { faultPlace } from './fault-place.js'
import { PLAN_TOOL } from './tool-types.js'

/**
 * The tools whose requests carry where somebody lives, and the arguments of each that may STAY in a record. Every other one goes, also one
 * under a wrong name (a street given outside `address` is refused, and its run would keep it).
 */
export const ADDRESS_TOOLS: Readonly<Record<string, readonly string[]>> = { 'set-order-address': ['orderId', 'action'] }
const TOOLS = Object.keys(ADDRESS_TOOLS)
const holds = (toolName: string): boolean => Object.prototype.hasOwnProperty.call(ADDRESS_TOOLS, toolName)
/** What the record then says in its place. */
export const ADDRESS_OUT = '(taken out)'
/** The key of a cleaned preview: its words are for whoever reads the record, and it says that nothing is left to do. */
const DONE = 'addressTakenOut'
const DONE_WORDS = 'Where somebody lives is kept in the order only, never in the record of a request.'

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
/** Can a request of this tool hold an address, itself or in a step? */
export const mayHoldAddress = (toolName: string): boolean => toolName === PLAN_TOOL || holds(toolName)

/** The arguments of a request without the address. Any other tool: the same object back. */
export function argsWithoutAddress(toolName: string, args: unknown, inItsPlace = ADDRESS_OUT): unknown {
  if (!holds(toolName) || !isRecord(args)) return args
  return Object.fromEntries(Object.entries(args).map(([key, value]) => [key, ADDRESS_TOOLS[toolName].includes(key) || value == null ? value : inItsPlace]))
}
/** Its preview without the address: which parts change stays, what stands there now and then goes. Any other tool: the same object back. */
export function previewWithoutAddress(toolName: string, preview: unknown): unknown {
  if (!holds(toolName)) return preview
  const { changes, basis: _basis, ...rest } = isRecord(preview) ? preview : {}
  return { ...rest, ...(Array.isArray(changes) ? { changes: changes.map((one) => ({ field: isRecord(one) ? one.field : null, to: ADDRESS_OUT })) } : {}), [DONE]: DONE_WORDS }
}

type Row = { id: string; toolName: string; args: Prisma.JsonValue; preview: Prisma.JsonValue }
type Step = Row & { approvalId: string }
/** A run that died in the middle keeps its request "executing" for ever: after this long it is over. */
const DIED_AFTER_MS = 60 * 60_000
/** How far the pass of every 30 seconds looks back: a request waits a day. */
const LOOK_BACK_MS = 30 * 86_400_000

const cleaned = (row: Row) => ({ args: argsWithoutAddress(row.toolName, row.args) as Prisma.InputJsonValue, preview: previewWithoutAddress(row.toolName, row.preview) as Prisma.InputJsonValue })
/** The address of a request as a person in a text. Several of one plan together. */
function personsIn(rows: ReadonlyArray<{ toolName: string; args: unknown }>): PersonInText {
  const all = rows.flatMap((row) => (isRecord(row.args) ? [row.args, ...Object.values(row.args)].map(personOfAddress) : []))
  return { names: all.flatMap((one) => one.names), address: all.flatMap((one) => one.address) }
}

/** The title of a plan, which Claude wrote, without the address that these steps of it carry. */
export function titleWithoutAddress(title: string, steps: ReadonlyArray<{ toolName: string; args: unknown }>): string {
  const person = personsIn(steps.filter((step) => holds(step.toolName)))
  return person.names?.length || person.address?.length ? withoutPerson(title, person) : title
}
async function cleanTitle(approvalId: string, steps: readonly Step[]): Promise<void> {
  const plan = await prisma.agentApproval.findUnique({ where: { id: approvalId }, select: { args: true, preview: true } })
  const plain = (value: unknown) => (isRecord(value) && typeof value.title === 'string' ? { ...value, title: titleWithoutAddress(value.title, steps) } : value) as Prisma.InputJsonValue
  if (plan) await prisma.agentApproval.update({ where: { id: approvalId }, data: { args: plain(plan.args), ...(plan.preview ? { preview: plain(plan.preview) } : {}) } })
}

/**
 * The address goes out of this request, or of every one that is over. Nothing of one that waits, is parked or runs. Safe to run twice, and at
 * the same time. Never throws: the next pass takes what is left. Returns how many records it cleaned.
 */
export async function takeAddressesOut(approvalId?: string): Promise<number> {
  try {
    const workspaceId = workspaceIdForQuery()
    const [one, since, died] = [approvalId ?? null, new Date(Date.now() - LOOK_BACK_MS), new Date(Date.now() - DIED_AFTER_MS)]
    const approvals = await prisma.$queryRaw<Row[]>`
      SELECT id, "toolName", args, preview FROM "AgentApproval"
       WHERE "workspaceId" = ${workspaceId} AND "toolName" = ANY(${TOOLS}) AND preview->>${DONE} IS NULL
         AND (id = ${one} OR (${one}::text IS NULL AND "requestedAt" >= ${since}))
         AND (status NOT IN ('pending', 'scheduled', 'executing') OR (status = 'executing' AND "decidedAt" < ${died}))`
    const steps = await prisma.$queryRaw<Step[]>`
      SELECT s.id, s."approvalId", s."toolName", s.args, s.preview FROM "AgentApproval" a JOIN "AgentPlanStep" s ON s."approvalId" = a.id
       WHERE a."workspaceId" = ${workspaceId} AND s."workspaceId" = ${workspaceId} AND a."toolName" = ${PLAN_TOOL} AND s."toolName" = ANY(${TOOLS}) AND s.preview->>${DONE} IS NULL
         AND (a.id = ${one} OR (${one}::text IS NULL AND a."requestedAt" >= ${since}))
         AND (s.status IN ('done', 'skipped', 'failed') OR a.status NOT IN ('pending', 'scheduled', 'executing') OR (s.status = 'executing' AND s."startedAt" < ${died}))`
    await clean(approvals, steps)
    return approvals.length + steps.length
  } catch (error) {
    logger.warn('[address-records] the address of a request that is over could not be taken out; the next pass tries again', { approvalId, error: error instanceof Error ? error.name : 'unknown', at: faultPlace(error) })
    return 0
  }
}

async function clean(approvals: readonly Row[], steps: readonly Step[]): Promise<void> {
  // The titles first: they need the address that the step still has.
  for (const plan of new Set(steps.map((step) => step.approvalId))) await cleanTitle(plan, steps.filter((step) => step.approvalId === plan))
  for (const row of approvals) await prisma.agentApproval.update({ where: { id: row.id }, data: cleaned(row) })
  for (const step of steps) await prisma.agentPlanStep.update({ where: { id: step.id }, data: cleaned(step) })
}

/**
 * The buyer of these orders asked to be forgotten: every request with their address loses it, also one that waits. It is closed: it must never
 * run on an address that is gone. Throws when the database does not answer: the caller tries again.
 */
export async function forgetAddressesOf(orderIds: readonly string[], reason: string): Promise<number> {
  if (!orderIds.length) return 0
  const workspaceId = workspaceIdForQuery(), ids = [...orderIds]
  const steps = await prisma.$queryRaw<Step[]>`
    SELECT id, "approvalId", "toolName", args, preview FROM "AgentPlanStep"
     WHERE "workspaceId" = ${workspaceId} AND "toolName" = ANY(${TOOLS}) AND args->>'orderId' = ANY(${ids}) AND preview->>${DONE} IS NULL`
  await prisma.agentPlanStep.updateMany({ where: { id: { in: steps.map((step) => step.id) }, status: 'pending' }, data: { status: 'skipped', reason: `not run — ${reason}`, endedAt: new Date() } })
  const approvals = await prisma.$queryRaw<Row[]>`
    SELECT id, "toolName", args, preview FROM "AgentApproval"
     WHERE "workspaceId" = ${workspaceId} AND "toolName" = ANY(${TOOLS}) AND args->>'orderId' = ANY(${ids}) AND preview->>${DONE} IS NULL`
  await prisma.agentApproval.updateMany({ where: { id: { in: approvals.map((row) => row.id) }, status: { in: ['pending', 'scheduled'] } }, data: { status: 'expired', executeAfter: null, decisionVia: null, reason: `expired: ${reason}` } })
  await clean(approvals, steps)
  return approvals.length + steps.length
}
