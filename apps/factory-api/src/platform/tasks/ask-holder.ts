import type { FactoryClient } from '@nexus/factory-db'
import { businessDate } from '@nexus/factory-domain/core/time'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import type { CommandCaller } from '../../core/command'
import { serverClock } from '../../core/time'
import { liveAssignment } from '../auth/roles/access'
import { createTask, mayBeAssigned, officeOf } from './tasks'

/**
 * "Ask … to do it": a person without a right asks one who has it. One task in the asker's own words, due TODAY, so it stands on the other
 * person's Today at once; its Undo is the task's own (POST /tasks/:id/status, CANCELLED). Nobody gets a right by it.
 *
 *   who    the people named first (who know the customer, who made the record), then the ones whose role is `roleFirst`, then everybody else
 *          who holds the right over the company (and the customer), the Owner last: the Owner may do everything and is asked when nobody else
 *          is there. Never the asker. Nobody at all: the task waits for one (`asked` null)
 */
export interface HolderAsk {
  readonly permission: Permission
  /** A role's key whose people are asked before the others. */
  readonly roleFirst: string | null
  /** People to ask before anybody, by user id (only when they hold the right). */
  readonly first: readonly string[]
  readonly scope: { readonly companyId: string; readonly siteId: string | null; readonly partyId: string | null }
  readonly record: { readonly type: string; readonly id: string } | null
  readonly title: string
  readonly note?: string | undefined
}

const OWNER = 'owner'

/** Everybody who holds a right over the company (and the customer), in the order they are asked. */
async function holdersOf(db: FactoryClient, ask: { readonly permission: Permission; readonly roleFirst: string | null; readonly companyId: string | null; readonly partyId: string | null }, now: Date): Promise<string[]> {
  const holders = await db.roleAssignment.findMany({
    where: {
      ...liveAssignment(now),
      user: { status: 'ACTIVE' },
      role: { audience: 'OFFICE', permissions: { has: ask.permission } },
      AND: [{ OR: [{ allCompanies: true }, ...(ask.companyId ? [{ companyIds: { has: ask.companyId } }] : [])] }, ...(ask.partyId ? [{ OR: [{ partyIds: { isEmpty: true } }, { partyIds: { has: ask.partyId } }] }] : [])],
    },
    orderBy: [{ userId: 'asc' }],
    select: { userId: true, role: { select: { key: true } } },
    take: 200,
  })
  const rank = (key: string | null): number => (key !== null && key === ask.roleFirst ? 0 : key === OWNER ? 2 : 1)
  return [...new Set([...holders].sort((a, b) => rank(a.role.key) - rank(b.role.key)).map((row) => row.userId))]
}

/** The name of the first person who holds a right ("Otto fills it in"); null: nobody does. Never the person who reads. */
export async function holderNamed(caller: CommandCaller, ask: { readonly permission: Permission; readonly roleFirst: string | null; readonly companyId: string | null; readonly partyId: string | null }): Promise<string | null> {
  const context = officeOf(caller)
  return caller.withClient(async (db) => {
    const first = (await holdersOf(db, ask, serverClock.now())).find((userId) => userId !== context.actorId)
    return first ? ((await db.user.findUnique({ where: { id: first }, select: { displayName: true } }))?.displayName ?? null) : null
  })
}

export async function askHolder(caller: CommandCaller, ask: HolderAsk, idempotencyKey?: string): Promise<{ readonly task: { readonly id: string; readonly version: number }; readonly asked: string | null }> {
  const context = officeOf(caller)
  const now = serverClock.now()
  const { companyId, partyId } = ask.scope
  const answerer = await caller.withClient(async (db) => {
    const rest = await holdersOf(db, { permission: ask.permission, roleFirst: ask.roleFirst, companyId, partyId }, now)
    const may = new Set(rest)
    for (const userId of new Set([...ask.first, ...rest])) {
      if (userId === context.actorId || !may.has(userId)) continue
      if (await mayBeAssigned(db, context.tenantId, userId, ask.scope, ask.record !== null, now, ask.record?.type)) return userId
    }
    return null
  })
  const site = await caller.withClient((db) => db.site.findFirst({ where: { companyId }, orderBy: { code: 'asc' }, select: { timezone: true } }))
  const { task } = await createTask(caller, { title: ask.title, description: ask.note ?? null, ...(ask.record ? { record: ask.record } : { companyId }), assigneeId: answerer, dueDate: businessDate(now, site?.timezone ?? undefined) }, idempotencyKey)
  const asked = answerer ? ((await caller.withClient((db) => db.user.findUnique({ where: { id: answerer }, select: { displayName: true } })))?.displayName ?? null) : null
  return { task: { id: task.id, version: task.version }, asked }
}
