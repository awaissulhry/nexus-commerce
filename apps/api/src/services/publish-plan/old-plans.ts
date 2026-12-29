/**
 * Plans of the old list wizard (`ScheduledWizardPublish`). Its page closed on 29 December 2026 and makes no new ones; its job goes on for those
 * that still wait (`jobs/scheduled-wizard-publish.job.ts`), exactly as it was switched before. Here they stand in the same list as the new
 * plans, so that a person sees them and can take one back. They cannot be moved: the wizard they were made in is gone.
 *
 * The job takes a plan before it sends (`firedAt`), and a take-back counts only before that: one of the two happens, never both.
 */
import { channelLabel } from '@nexus/shared/channel-label'
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { normalizeChannels } from '../listing-wizard/channels.js'
import type { PlanView } from './plans.service.js'
import { PlannedPublishError, type PlanRequest } from './types.js'
import { clockAt, whenWords } from './when.js'

const OLD = 'wizard:'
export const isOldPlan = (id: string) => id.startsWith(OLD)
/** So long after it was taken by the job a plan without an answer is no plan that "goes out now" any more. */
const STUCK_MS = 15 * 60_000
/** The job looks each minute: two hours after its hour nobody sent it. */
/** Older than this it does not go any more: the list says so, and the job (jobs/scheduled-wizard-publish.job.ts) keeps to it. */
export const LATE_MS = 2 * 3_600_000
const MOST = 200
export const oldPlansGoOut = () => process.env.NEXUS_ENABLE_SCHEDULED_WIZARD_PUBLISH === '1'

const FROM = 'It was planned in the old list wizard.'
export const OLD_GOES = `${FROM} At its hour it goes out as it was written there. Nexus does not check it again. When that is not right, take it back and publish the product from its own page.`
export const OLD_OFF = `${FROM} The sending of those plans is switched off here, so it does not go out by itself. Take it back, then publish the product from its own page.`
export const OLD_CANNOT_MOVE = 'A plan of the old list wizard cannot get another hour. Take it back, then plan it anew from the product.'

const select = { id: true, scheduledFor: true, status: true, firedAt: true, fireResult: true, fireError: true, updatedAt: true, wizard: { select: { productId: true, status: true, channels: true, product: { select: { id: true, sku: true, name: true, deletedAt: true, parentId: true } } } } } satisfies Prisma.ScheduledWizardPublishSelect
type Row = Prisma.ScheduledWizardPublishGetPayload<{ select: typeof select }>
const at = (row: Pick<Row, 'wizard'>) => normalizeChannels(row.wizard.channels)

function viewOf(row: Row, timeZone: string, now: Date): PlanView {
  const product = row.wizard.product, { day, time } = clockAt(row.scheduledFor, timeZone), here = !!product && !product.deletedAt
  const base = { id: `${OLD}${row.id}`, version: row.updatedAt.getTime(), old: true as const, familyId: product?.parentId ?? row.wizard.productId, sku: product?.sku ?? 'A deleted product', name: product?.name ?? null, groupId: null, places: at(row).map((c) => `${channelLabel(c.platform)} · ${c.marketplace}`),
    summary: 'The whole listing, as it was written in the old list wizard', day, time, when: whenWords(day, time, now), goesAt: row.scheduledFor.toISOString(), person: null, askKind: null, triesAgainAt: null, canMove: false, here, batchId: null, sentAt: null, result: null, resultWords: null }
  if (row.status === 'CANCELLED') return { ...base, status: 'TAKEN_BACK', why: [] }
  if (row.status === 'PENDING' && !row.firedAt) {
    // Thrown away under “Not finished”, or sent another way: the job sends only drafts.
    if (row.wizard.status !== 'DRAFT') return { ...base, status: 'ASKED', askKind: 'gone', why: [`${FROM} What was written there was thrown away or sent since, so it does not go out. Close this plan.`] }
    const late = now.getTime() - row.scheduledFor.getTime() > LATE_MS
    return { ...base, status: late ? 'ASKED' : 'WAITING', askKind: late ? 'late' : null, why: [!oldPlansGoOut() ? OLD_OFF : late ? `${FROM} Its hour is over and it was not sent. Take it back, then publish the product from its own page.` : OLD_GOES] }
  }
  const sentAt = row.firedAt!.toISOString()
  if (row.status === 'PENDING') return now.getTime() - row.firedAt!.getTime() < STUCK_MS ? { ...base, status: 'SENT', sentAt, why: [] }
    : { ...base, status: 'SENT', sentAt, why: [], result: 'UNSURE', resultWords: 'Nexus stopped while it went out. Look at the shop before you publish it again.' }
  const said = (row.fireResult as { wizardStatus?: string } | null)?.wizardStatus
  return { ...base, status: 'SENT', sentAt, why: [], ...(row.status === 'FAILED' ? { result: 'NOT', resultWords: `It was not sent. ${row.fireError ?? ''}`.trim() }
    : said === 'LIVE' || said === 'SUBMITTED' ? { result: 'OK', resultWords: said === 'LIVE' ? 'It went out.' : 'It went out. The shop still has to finish it.' } : { result: 'NOT', resultWords: 'It was not taken by the shop. Open the product and publish it from there.' }) }
}

/** Those that still wait, and for a week those that went out. */
export async function oldPlans(familyId: string | undefined, timeZone: string, now: Date): Promise<PlanView[]> {
  const rows = await prisma.scheduledWizardPublish.findMany({
    where: { OR: [{ status: 'PENDING' }, { status: { in: ['FIRED', 'FAILED'] }, firedAt: { gte: new Date(now.getTime() - 7 * 86_400_000) } }], ...(familyId ? { wizard: { OR: [{ productId: familyId }, { product: { parentId: familyId } }] } } : {}) },
    select, orderBy: [{ scheduledFor: 'asc' }, { id: 'asc' }], take: MOST })
  return rows.map((row) => viewOf(row, timeZone, now))
}

/** Taken back before the job took it; else it says what became of it. */
export async function takeOldPlanBack(id: string, version: number, timeZone: string, now: Date): Promise<PlanView> {
  const key = id.slice(OLD.length), taken = await prisma.scheduledWizardPublish.updateMany({ where: { id: key, status: 'PENDING', firedAt: null, updatedAt: new Date(version) }, data: { status: 'CANCELLED', cancelledAt: now } })
  const row = await prisma.scheduledWizardPublish.findFirst({ where: { id: key }, select })
  if (!row) throw new PlannedPublishError('This plan is not there any more.', 409, 'conflict')
  if (!taken.count) throw new PlannedPublishError(row.status === 'CANCELLED' ? 'It was taken back already.' : row.firedAt || row.status !== 'PENDING' ? 'It went out already. Look at the shop.' : 'It was changed in another window. Look at it again.', 409, 'conflict')
  return viewOf(row, timeZone, now)
}

/** A new plan for a place where an old one still waits would send the product twice. */
export async function refuseBesideOld(familyId: string, request: PlanRequest, timeZone: string, now: Date): Promise<void> {
  const rows = await prisma.scheduledWizardPublish.findMany({ where: { status: 'PENDING', firedAt: null, wizard: { OR: [{ productId: familyId }, { product: { parentId: familyId } }] } }, select, take: MOST })
  for (const row of rows) {
    const place = request.places.find((p) => at(row).some((c) => c.platform === p.scope.channel && c.marketplace === p.scope.marketplace))
    if (!place) continue
    const plan = viewOf(row, timeZone, now)
    throw new PlannedPublishError(`${place.label} is planned already for ${plan.when}, in the old list wizard. Take that plan back first.`, 409, 'planned_already')
  }
}
