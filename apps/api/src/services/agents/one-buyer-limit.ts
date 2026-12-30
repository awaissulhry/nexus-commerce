/**
 * Round 36 (the lead's decision) — how many buyers Claude may write to in a day without a person's yes.
 *
 * With the business's switch "Claude's changes need no approval" on, one answer to one buyer goes without a yes. One after the other
 * they could go to everybody. So: at most ONE_BUYER_PER_DAY requests of the tools that write to one buyer (person-locks.ts
 * ONE_BUYER_TOOLS) run by the switch in 24 hours, in each business. The next one is not refused: it waits for a person, who reads why.
 *
 *   counted    what the switch let through (decisionVia no-approval), from the moment it was let through, a step of a plan like a
 *              request of its own. Handed back, rejected, expired, skipped or failed: not counted. A person's yes never counts.
 *   when       as it is asked for, together with letting it through, one request of a business at a time (an advisory lock); and once
 *              more before it runs: only the first ONE_BUYER_PER_DAY of its own 24 hours go.
 */
import type { Prisma } from '@nexus/database'
import { workspaceIdForQuery } from '@nexus/database/workspace-context'
import prisma from '../../db.js'
import { inDatabaseTransaction } from '../../lib/database-context.js'
import { asRun } from './as-run.js'
import { ONE_BUYER_PER_DAY, ONE_BUYER_TOOLS, writesToOneBuyer } from './person-locks.js'
import { NO_APPROVAL_VIA } from './tool-types.js'

const DAY_MS = 24 * 3600_000
/** One sentence, for Claude and for the person. */
export const BUYER_LIMIT_WORDS = `${ONE_BUYER_PER_DAY} messages went to buyers without a yes in the last 24 hours; a person looks at the next ones`

/** The stored requests (or steps) that write to a buyer: person-locks.ts `writesToOneBuyer`, asked of the database. */
const WRITES: { OR: Array<{ toolName: string | { in: string[] }; args?: Prisma.JsonFilter }> } = {
  OR: [{ toolName: { in: [...ONE_BUYER_TOOLS].filter((name) => name !== 'decide-automatic-drafts') } }, { toolName: 'decide-automatic-drafts', args: { path: ['action'], not: 'stop' } }],
}

async function letThrough(when: Prisma.AgentApprovalWhereInput): Promise<number> {
  const by: Prisma.AgentApprovalWhereInput = { decisionVia: NO_APPROVAL_VIA, status: { in: ['scheduled', 'executing', 'executed'] }, ...when }
  const [single, steps] = [
    await prisma.agentApproval.count({ where: { AND: [by, WRITES as Prisma.AgentApprovalWhereInput] } }),
    await prisma.agentPlanStep.count({ where: { AND: [{ approval: by }, { status: { notIn: ['skipped', 'failed'] } }, WRITES as Prisma.AgentPlanStepWhereInput] } }),
  ]
  return single + steps
}

const writes = (changes: ReadonlyArray<{ toolName: string; args?: unknown }>) => changes.map(asRun).some((change) => writesToOneBuyer(change.toolName, change.args))

/** Let these changes through by the switch, or say that the day is full. Changes that write to no buyer are not counted and not held. */
export async function withinBuyerLimit<T>(changes: ReadonlyArray<{ toolName: string; args?: unknown }>, letGo: () => Promise<T>): Promise<{ full: string } | { gone: T }> {
  if (!writes(changes)) return { gone: await letGo() }
  return inDatabaseTransaction(prisma, async () => {
    await prisma.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`one-buyer-limit:${workspaceIdForQuery()}`}, 0))`
    if (await letThrough({ decidedAt: { gte: new Date(Date.now() - DAY_MS) } }) >= ONE_BUYER_PER_DAY) return { full: BUYER_LIMIT_WORDS }
    return { gone: await letGo() }
  }, { isolationLevel: 'ReadCommitted' })
}

/** Before a change that the switch let through runs: were there ONE_BUYER_PER_DAY before it in its own 24 hours? */
export async function buyerLimitAtRun(approvalId: string, changes: ReadonlyArray<{ toolName: string; args?: unknown }>): Promise<string | null> {
  if (!writes(changes)) return null
  const own = await prisma.agentApproval.findUnique({ where: { id: approvalId }, select: { decidedAt: true } })
  const at = own?.decidedAt ?? new Date()
  const before = await letThrough({ id: { not: approvalId }, OR: [{ decidedAt: { gte: new Date(at.getTime() - DAY_MS), lt: at } }, { decidedAt: at, id: { lt: approvalId } }] })
  return before >= ONE_BUYER_PER_DAY ? BUYER_LIMIT_WORDS : null
}
