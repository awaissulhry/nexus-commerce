/**
 * What-if › "Ask an admin": a person who may look at a what-if but may not make orders sends it to the people of this business who may (the owners,
 * and whoever has the right "Run replenishment"). Only the bell inside Nexus: no mail, no new right, nothing is ordered.
 *
 * One question is one notice for each of them, however often it is pressed: the id of a notice is made of the business, the what-if as it stands
 * now, the person who asks and the person who gets it. When the what-if changes, or after a week without an order, it may be asked again.
 */
import { createHash } from 'node:crypto'
import { FEATURES } from '@nexus/shared/permissions'
import prisma from '../../../db.js'
import { workspaceIdForQuery } from '../../../lib/workspace-context.js'

export const ASKED = 'scenario-asked'
const DAY = 86_400_000
export const ASK_AGAIN_AFTER_DAYS = 7
/** A bell is not a place to knock all day. */
export const ASK_PER_DAY = 5

export class AskError extends Error {
  constructor(readonly status: 400 | 404 | 409 | 429, readonly code: string, message: string) { super(message) }
}
export interface AskState { /** When this what-if was sent last, as it stands now; null: not yet. */ askedAt: string | null; /** Who gets it. */ who: string[] }

const whoMay = async (workspaceId: string, but: string) => (await prisma.workspaceMembership.findMany({
  where: { workspaceId, status: 'active', userId: { not: but }, user: { status: 'active' }, roles: { some: { role: { OR: [{ key: 'OWNER' }, { permissions: { has: FEATURES.replenishmentRun } }] } } } },
  orderBy: { createdAt: 'asc' }, take: 20, select: { userId: true, user: { select: { displayName: true, email: true } } },
})).map((m) => ({ userId: m.userId, name: m.user.displayName?.trim() || m.user.email }))

const entityOf = (scenarioId: string, userId: string) => `${scenarioId}:${userId}`
/** The last time this person sent the what-if as it stands now. */
const lastAsked = async (scenario: { id: string; updatedAt: Date }, userId: string) =>
  (await prisma.notification.findFirst({ where: { type: ASKED, entityId: entityOf(scenario.id, userId), createdAt: { gte: scenario.updatedAt } }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }))?.createdAt ?? null

export async function readAsk(scenarioId: string, userId: string): Promise<AskState> {
  const scenario = await prisma.scenario.findUnique({ where: { id: scenarioId }, select: { id: true, updatedAt: true } })
  if (!scenario) throw new AskError(404, 'NOT_FOUND', 'This what-if is not there any more.')
  const [at, people] = await Promise.all([lastAsked(scenario, userId), whoMay(workspaceIdForQuery(), userId)])
  return { askedAt: at && Date.now() - at.getTime() < ASK_AGAIN_AFTER_DAYS * DAY ? at.toISOString() : null, who: people.map((p) => p.name) }
}

export async function askAboutScenario(scenarioId: string, userId: string): Promise<AskState & { sent: boolean }> {
  const workspaceId = workspaceIdForQuery()
  const scenario = await prisma.scenario.findUnique({ where: { id: scenarioId }, select: { id: true, name: true, updatedAt: true, runs: { where: { status: 'SUCCESS' }, orderBy: { startedAt: 'desc' }, take: 1, select: { recsAffected: true, totalUnitsDelta: true } } } })
  if (!scenario) throw new AskError(404, 'NOT_FOUND', 'This what-if is not there any more.')
  const people = await whoMay(workspaceId, userId), who = people.map((p) => p.name)
  if (!people.length) throw new AskError(409, 'NOBODY', 'Nobody in this business may make orders. Talk to an owner.')
  const last = await lastAsked(scenario, userId), now = new Date()
  if (last && now.getTime() - last.getTime() < ASK_AGAIN_AFTER_DAYS * DAY) return { askedAt: last.toISOString(), who, sent: false }
  const today = await prisma.notification.count({ where: { type: ASKED, userId: people[0].userId, entityId: { endsWith: `:${userId}` }, createdAt: { gt: new Date(now.getTime() - DAY) } } })
  if (today >= ASK_PER_DAY) throw new AskError(429, 'ASKED_ENOUGH', `You sent ${ASK_PER_DAY} what-ifs today. Send the next one tomorrow, or talk to them.`)

  const me = await prisma.userProfile.findUnique({ where: { id: userId }, select: { displayName: true, email: true } })
  const run = scenario.runs[0], pieces = run ? `${run.totalUnitsDelta > 0 ? '+' : run.totalUnitsDelta < 0 ? '−' : ''}${Math.abs(run.totalUnitsDelta).toLocaleString('en-GB')} pieces, ${run.recsAffected} ${run.recsAffected === 1 ? 'SKU' : 'SKUs'}` : 'Not run yet'
  // Two presses at once make the same ids, and the second one adds nothing. The last question is part of it, so that a new one after a week is a new notice.
  const { count } = await prisma.notification.createMany({
    skipDuplicates: true,
    data: people.map((p) => ({
      id: `${ASKED}-${createHash('sha256').update(JSON.stringify([workspaceId, scenario.id, scenario.updatedAt.toISOString(), last?.toISOString() ?? null, userId, p.userId])).digest('hex')}`,
      userId: p.userId, type: ASKED, severity: 'info', title: `${me?.displayName?.trim() || me?.email || 'Somebody'} asks you to look at a what-if`,
      // No amount: somebody who may order may still not see costs.
      body: `“${scenario.name}”: ${pieces}. They may not make the orders. Nothing was ordered.`,
      entityType: 'Scenario', entityId: entityOf(scenario.id, userId),
      // A bare path: the bell's router adds the business.
      href: `/fulfillment/replenishment/plan?scenario=${encodeURIComponent(scenario.id)}`,
    })),
  })
  return { askedAt: now.toISOString(), who, sent: count > 0 }
}
