/**
 * Publish on a day — the person's side: plan it, see it, move it, take it back.
 *
 *   planPublish     POST /api/publish-plans             the publish window's own request, with a day and an hour. The reviews must be the
 *                                                       person's and still good, exactly as for "Now". Nothing is sent.
 *   listPlans       GET  /api/publish-plans             every open plan of the business (or of one product), and what became of the last ones
 *   movePlans       POST /api/publish-plans/move        another hour, for one plan or several
 *   takeBackPlans   POST /api/publish-plans/take-back   they never go
 *
 * A move and a take-back count also while a server checks the plan: they take its token away, so its hand-over fails
 * (run.service.ts). After the hand-over both say that it went out.
 */
import { randomUUID } from 'node:crypto'
import type { PlannedPublish, Prisma } from '@prisma/client'
import { publishPlanSummary } from '@nexus/shared/publish-actions'
import { publishPlanCounts } from '@nexus/shared/publish-plan'
import type { StudioPublishReview, StudioPublishScope } from '@nexus/shared/studio-publication'
import prisma from '../../db.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'
import { businessPlace } from '../numbers/period.js'
import { cancelPublicationBatch, checkReviews, type BatchReviewInput, type CheckedReview } from '../pim/publication-batch.service.js'
import { BATCH_KIND, manyOptionsOf } from '../pim/publication-batch.processor.js'
import { contentRefusal, planDestinationLabel, preparePlanSubmit, type PreparedPlanSubmit } from '../pim/publish-plan.js'
import { object } from '../pim/studio-publication-plan.js'
import { json, PUBLICATION_KIND } from '../pim/studio-publication-settle.js'
import { readActions, shopifyMark } from './actions.js'
import { isOldPlan, OLD_CANNOT_MOVE, oldPlans, refuseBesideOld, takeOldPlanBack } from './old-plans.js'
import { movable } from './run.service.js'
import { priceMark, seenReview } from './seen.js'
import { PlannedPublishError, type PlanPlace, type PlanRequest, type PlanStatus, type SeenPlace, type SeenPlan } from './types.js'
import { MAX_AHEAD_DAYS, plannedPublishOn, readWhen, whenWords, type When } from './when.js'

/** One press of the window of many products. More than this could not all be checked and sent in the two hours after it. */
export const MOST_FAMILIES = 50
export const MOST_PLACES = 150
const MOST_AT_ONCE = 200
const OPEN: PlanStatus[] = ['WAITING', 'CHECKING']
const SPARSE = new Set(['AMAZON', 'EBAY', 'ETSY'])

export const OFF_WORDS = 'Planned publishing is switched off on this server. Publish now, or ask the person who looks after Nexus.'
export const DELETE_WORDS = 'A delete is never sent on a day: it cannot be undone, and nobody would be there. Untick it, or publish now.'

const placeKey = (d: { channel: string; marketplace: string; accountId: string; aliasKey: string }) => [d.channel, d.marketplace, d.accountId, d.aliasKey].join('|')

// ── Planning ─────────────────────────────────────────────────────────────────────────────────────

export interface PlannedAnswer { plans: PlanView[]; /** Products of the press that could not be planned, and why. */ left: Array<{ sku: string; reason: string }> }

export async function planPublish(body: unknown, personId: string, now = new Date()): Promise<PlannedAnswer> {
  if (!plannedPublishOn()) throw new PlannedPublishError(OFF_WORDS, 409, 'off')
  const input = object(body)
  const when = readWhen(input, (await businessPlace()).timeZone, now)
  if ((input.plan === undefined) === (input.batchId === undefined)) throw new PlannedPublishError('Send the plan of one product, or the check of many products.', 400, 'invalid_request')
  return input.plan !== undefined ? { plans: [await planOne(input.plan, when, personId, now)], left: [] } : planMany(input.batchId, when, personId, now)
}

async function familyWords(familyId: string) {
  const family = await prisma.product.findFirst({ where: { id: familyId, deletedAt: null }, select: { sku: true, name: true } })
  if (!family) throw new PlannedPublishError('This product is unavailable.', 404, 'not_found')
  return family
}

/** What a checked review carries for a plan: its ticks, and what the person saw. Refuses what must not go without a person. */
async function placeOf(child: CheckedReview, d: { key: string; label: string; scope: StudioPublishScope }, productId: string): Promise<{ place: PlanPlace; seen: SeenPlace; review: StudioPublishReview }> {
  const review = child.data.review as StudioPublishReview, sparse = SPARSE.has(d.scope.channel)
  const ticks: string[] = sparse && Array.isArray(child.data.selection?.selectedIds) ? child.data.selection.selectedIds.map(String) : []
  if (sparse && !ticks.length) throw new PlannedPublishError(`${d.label}: no fields are ticked.`, 400, 'invalid_request')
  // A move to a new SKU deletes the old one on Amazon.
  const moved = new Set(review.rows.filter(row => row.mode === 'move').map(row => row.productId))
  if ((child.review as { confirm?: unknown }).confirm || review.changes?.some(change => moved.has(change.productId) && ticks.includes(change.id))) throw new PlannedPublishError(`${d.label}: ${DELETE_WORDS}`, 422, 'delete')
  if (!sparse && review.overwrite?.requiresConfirmation && child.review.confirmOverwrite !== true) throw new PlannedPublishError(`${d.label}: confirm the overwrite warning first.`, 400, 'invalid_request')
  if (review.locations && !review.locations.some(location => location.id === child.review.locationId)) throw new PlannedPublishError(`${d.label}: choose the stock location first.`, 400, 'invalid_request')
  const whole = sparse ? priceMark(child.data.changePlan) : await shopifyMark(productId, d.scope).catch(error => {
    if (typeof (error as { statusCode?: unknown })?.statusCode === 'number') throw error
    throw new PlannedPublishError(`${d.label}: the product could not be read for the plan. Try again.`, 409, 'unread')
  })
  return { review,
    place: { key: d.key, label: d.label, scope: d.scope, ticks, ...(child.review.confirmOverwrite ? { confirmOverwrite: true as const } : {}), ...(child.review.locationId ? { locationId: child.review.locationId } : {}) },
    seen: { key: d.key, label: d.label, review: seenReview(review, whole) } }
}

async function planOne(raw: unknown, when: When, personId: string, now: Date): Promise<PlanView> {
  // The same request as "Now", against the values as they are: a ticked status change must still hold what the review saw.
  const input = object(raw), prepared = await preparePlanSubmit(input)
  const productId = String(input.productId)
  const contents = prepared.destinations.flatMap(d => d.content ? [d] : [])
  if (!contents.length && !prepared.groups.length) throw new PlannedPublishError('Nothing is ticked to send. Tick a change or a waiting value.', 400, 'invalid_request')
  if (prepared.groups.some(group => group.action === 'delete')) throw new PlannedPublishError(DELETE_WORDS, 422, 'delete')
  // A place with nothing ticked is not part of the plan.
  const busy = prepared.destinations.filter((d, at) => d.content || prepared.groups.some(group => group.destinationIndex === at))
  const family = await familyWords(prepared.familyId)
  const children = await prisma.$transaction(tx => reviewed(tx, prepared, personId, now))
  const byReview = new Map(children.map(child => [child.row.id, child]))
  const places: PlanPlace[] = [], seen: SeenPlace[] = [], ticks: Record<string, string[]> = {}, reviews: StudioPublishReview[] = []
  for (const d of busy) {
    const at = { key: placeKey(d.destination), label: d.label, scope: d.scope }
    if (!d.content) { places.push({ ...at, ticks: null }); seen.push({ key: at.key, label: at.label, review: null }); continue }
    const made = await placeOf(byReview.get(d.content.reviewId)!, at, productId)
    places.push(made.place); seen.push(made.seen); reviews.push(made.review); ticks[made.review.id!] = made.place.ticks!
  }
  const actions = await readActions(prepared.familyId, prepared.groups, group => prepared.destinations[group.destinationIndex].label)
  const empty = actions.find(action => !action.sends.length)
  if (empty) throw new PlannedPublishError(`${empty.label}: nothing would be sent. Check again.`, 409, 'changed')
  const request: PlanRequest = { v: 1, via: 'window', productId, places, lifecycle: Array.isArray(input.lifecycle) ? input.lifecycle.map(String) : [], outgrown: Array.isArray(input.outgrown) ? input.outgrown.map(String) : [] }
  return keep({ familyId: prepared.familyId, family, request, seen: { v: 1, places: seen, actions }, when, personId, groupId: null, now,
    summary: summaryOf(reviews, ticks, actions.map(action => ({ action: action.action, rows: action.sends.length }))),
    // Checked once more, now with the family held: between the read above and this moment nobody sent one of them.
    recheck: tx => reviewed(tx, prepared, personId, now) })
}

const reviewed = (tx: Prisma.TransactionClient, prepared: PreparedPlanSubmit, personId: string, now: Date) =>
  checkReviews(tx, prepared.destinations.flatMap(d => d.content ? [d.content as BatchReviewInput] : []), personId, now, contentRefusal(prepared))

/** Many products: the check that the window waits on (phase REVIEWED). Each product becomes a plan of its own; one that cannot is named. */
async function planMany(rawBatch: unknown, when: When, personId: string, now: Date): Promise<PlannedAnswer> {
  if (typeof rawBatch !== 'string' || !rawBatch || rawBatch.length > 200) throw new PlannedPublishError('Check the products first.', 400, 'invalid_request')
  const batchId = rawBatch
  const header = await prisma.bulkOperation.findFirst({ where: { id: batchId, kind: BATCH_KIND, userId: personId }, select: { status: true, changes: true } })
  if (!header) throw new PlannedPublishError('This check was not found. Check the products again.', 404, 'not_found')
  if (header.status !== 'REVIEWED') throw new PlannedPublishError('This check is not waiting to be sent. Check the products again.', 409, 'conflict')
  const options = manyOptionsOf(object(object(header.changes).request).options)
  if (options.status || !options.content) throw new PlannedPublishError('A status for many products goes out now, not on a day. To plan one, open the product.', 422, 'status')
  const rows = await prisma.bulkOperation.findMany({ where: { batchId, kind: PUBLICATION_KIND, status: 'PREVIEW', userId: personId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, productId: true, channel: true, marketplace: true, channelConnectionId: true, aliasKey: true, changes: true } })
  const ready = rows.filter(row => row.productId && SPARSE.has(String(row.channel)) && typeof object(row.changes).selection?.token === 'string')
  const families = new Map<string, typeof ready>()
  for (const row of ready) families.set(row.productId!, [...(families.get(row.productId!) ?? []), row])
  if (!families.size) throw new PlannedPublishError('No product has a change ready to send.', 409, 'nothing')
  if (families.size > MOST_FAMILIES || ready.length > MOST_PLACES)
    throw new PlannedPublishError(`One plan holds at most ${MOST_FAMILIES} products and ${MOST_PLACES} listings. This is ${families.size} and ${ready.length}. Choose fewer.`, 422, 'too_many')
  const groupId = families.size > 1 ? randomUUID() : null
  const answer: PlannedAnswer = { plans: [], left: [] }
  for (const [familyId, mine] of families) {
    let sku = familyId
    try {
      const family = await familyWords(familyId)
      sku = family.sku
      const inputs = mine.map((row): BatchReviewInput => ({ reviewId: row.id, selectionToken: String(object(row.changes).selection.token) }))
      const look = async (tx: Prisma.TransactionClient) => {
        // "Publish" pressed for the same check in another tab at this moment: it goes out now, so it is not planned as well.
        if (!await tx.bulkOperation.findFirst({ where: { id: batchId, status: 'REVIEWED' }, select: { id: true } })) throw new PlannedPublishError('This check is being sent already, or was stopped.', 409, 'conflict')
        return checkReviews(tx, inputs, personId, now, undefined, batchId)
      }
      const children = await prisma.$transaction(look), byId = new Map(children.map(child => [child.row.id, child]))
      const places: PlanPlace[] = [], seen: SeenPlace[] = [], ticks: Record<string, string[]> = {}, reviews: StudioPublishReview[] = []
      for (const row of mine) {
        const destination = { channel: row.channel!, marketplace: row.marketplace!, accountId: row.channelConnectionId!, aliasKey: row.aliasKey ?? '' }
        const { aliasKey: _alias, ...scope } = destination
        const made = await placeOf(byId.get(row.id)!, { key: placeKey(destination), label: planDestinationLabel(destination), scope }, familyId)
        places.push(made.place); seen.push(made.seen); reviews.push(made.review); ticks[made.review.id!] = made.place.ticks!
      }
      const request: PlanRequest = { v: 1, via: 'many', productId: familyId, places, lifecycle: [], outgrown: [], ...(options.startAs ? { startAs: options.startAs } : {}) }
      answer.plans.push(await keep({ familyId, family, request, seen: { v: 1, places: seen, actions: [] }, when, personId, groupId, now, summary: summaryOf(reviews, ticks, []), recheck: look }))
    } catch (error) {
      const status = (error as { statusCode?: unknown })?.statusCode
      if (typeof status !== 'number' || status >= 500) throw error
      answer.left.push({ sku, reason: (error as Error).message })
    }
  }
  if (!answer.plans.length) throw new PlannedPublishError(answer.left[0].reason, 409, 'nothing')
  // The check is used up: what it reviewed is planned, or is named above. It can not be sent as well.
  await cancelPublicationBatch(batchId, personId).catch(() => undefined)
  return answer
}

function summaryOf(reviews: readonly StudioPublishReview[], ticks: Record<string, string[]>, actions: ReadonlyArray<{ action: string; rows: number }>): string {
  const counts = publishPlanCounts({ destinations: reviews.map(review => ({ review, lifecycle: [] })) as never }, { fields: ticks, lifecycle: [] })
  const add = (names: string[]) => actions.filter(one => names.includes(one.action)).reduce((sum, one) => sum + one.rows, 0)
  const whole = reviews.filter(review => !review.changes).length
  return [publishPlanSummary({ ...counts, active: add(['resume', 'relist']), inactive: add(['pause']), ended: add(['end']) }), whole ? `${whole} new ${whole === 1 ? 'product' : 'products'}` : null].filter(Boolean).join(' · ')
}

/** One plan at a time for one family: two presses, or a press and a move, stand in line here. */
const holdFamily = (tx: Prisma.TransactionClient, familyId: string) =>
  tx.$queryRawUnsafe('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))::text', `planned-publish:${workspaceIdForQuery()}:${familyId}`)

async function refuseSecond(tx: Prisma.TransactionClient, familyId: string, places: string[], request: PlanRequest, now: Date, but?: string) {
  const other = await tx.plannedPublish.findFirst({ where: { familyId, status: { in: OPEN }, places: { hasSome: places }, ...(but ? { id: { not: but } } : {}) }, select: { day: true, time: true, places: true } })
  if (!other) return
  const label = request.places.find(place => other.places.includes(place.key))?.label ?? 'This place'
  throw new PlannedPublishError(`${label} is planned already for ${whenWords(other.day, other.time, now)}. Move that plan, or take it back first.`, 409, 'planned_already')
}

interface Keep { familyId: string; family: { sku: string; name: string | null }; request: PlanRequest; seen: SeenPlan; when: When; personId: string; groupId: string | null; now: Date; summary: string
  recheck: (tx: Prisma.TransactionClient) => Promise<CheckedReview[]> }

async function keep(k: Keep): Promise<PlanView> {
  const places = k.request.places.map(place => place.key)
  await refuseBesideOld(k.familyId, k.request, k.when.timeZone, k.now)
  const row = await prisma.$transaction(async tx => {
    await holdFamily(tx, k.familyId)
    await refuseSecond(tx, k.familyId, places, k.request, k.now)
    const children = await k.recheck(tx)
    // The reviews end here: they are planned, so no other window or tab can send them as well.
    if (children.length) await tx.bulkOperation.updateMany({ where: { id: { in: children.map(child => child.row.id) }, status: 'PREVIEW' }, data: { expiresAt: k.now } })
    // A plan of these places that was asked about is answered with this new one.
    await tx.plannedPublish.updateMany({ where: { familyId: k.familyId, status: 'ASKED', places: { hasSome: places } }, data: { status: 'TAKEN_BACK', endedAt: k.now, endedById: k.personId, seen: {}, version: { increment: 1 } } })
    return tx.plannedPublish.create({ data: { familyId: k.familyId, familySku: k.family.sku, familyName: k.family.name, groupId: k.groupId, request: json(k.request), seen: json(k.seen), places, summary: k.summary,
      goesAt: k.when.goesAt, day: k.when.day, time: k.when.time, timeZone: k.when.timeZone, personId: k.personId, createdById: k.personId } })
  })
  return viewOf(row, await personNames([row.personId]), k.now, true)
}

// ── Seeing ───────────────────────────────────────────────────────────────────────────────────────

export interface PlanView {
  id: string; version: number; familyId: string; sku: string; name: string | null; groupId: string | null
  /** "eBay · IT", in the person's order. */
  places: string[]
  summary: string
  day: string; time: string; when: string; goesAt: string
  status: PlanStatus
  person: string | null
  /** Why it was not sent (ASKED), or why it is tried again (WAITING, with `triesAgainAt`). */
  why: string[]; askKind: string | null; triesAgainAt: string | null
  /** It may get another hour as it is. */
  canMove: boolean
  /** The product is still there to open. */
  here: boolean
  sentAt: string | null; batchId: string | null; result: string | null; resultWords: string | null
  /** A plan of the old list wizard (`old-plans.ts`): it can be taken back, not moved. */
  old?: true
}
export interface PlansAnswer { on: boolean; timeZone: string; /** Today, on the clock of the business. */ today: string; lastDay: string; plans: PlanView[]; /** Open plans that are not in the list. */ more: number }

type Row = Omit<PlannedPublish, 'seen' | 'workspaceId'>
const NO_SEEN = { seen: true, workspaceId: true } as const

function viewOf(row: Omit<Row, 'request'> & { request: Prisma.JsonValue }, people: Map<string, string>, now: Date, here: boolean): PlanView {
  const request = row.request as unknown as PlanRequest
  return { id: row.id, version: row.version, familyId: row.familyId, sku: row.familySku, name: row.familyName, groupId: row.groupId, places: request.places.map(place => place.label), summary: row.summary,
    day: row.day, time: row.time, when: whenWords(row.day, row.time, now), goesAt: row.goesAt.toISOString(), status: row.status as PlanStatus, person: people.get(row.personId) ?? null,
    why: Array.isArray(row.askWhy) ? row.askWhy.map(String) : [], askKind: row.askKind, triesAgainAt: row.status === 'WAITING' ? row.nextTryAt?.toISOString() ?? null : null,
    canMove: movable(row), here, sentAt: row.sentAt?.toISOString() ?? null, batchId: row.batchId, result: row.result, resultWords: row.resultWords }
}
async function personNames(ids: string[]): Promise<Map<string, string>> {
  const rows = await prisma.userProfile.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, displayName: true, email: true } })
  return new Map(rows.map(row => [row.id, row.displayName?.trim() || row.email]))
}
const dayIn = (at: Date, timeZone: string) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)

/** The open plans, the next one first; then those that went out in the last week. */
export async function listPlans(query: { productId?: unknown }, now = new Date()): Promise<PlansAnswer> {
  const { timeZone } = await businessPlace()
  let familyId: string | undefined
  if (query.productId !== undefined) {
    if (typeof query.productId !== 'string' || !query.productId || query.productId.length > 200) throw new PlannedPublishError('Name one product.', 400, 'invalid_request')
    const product = await prisma.product.findFirst({ where: { id: query.productId }, select: { id: true, parentId: true } })
    familyId = product ? product.parentId ?? product.id : query.productId
  }
  const mine = familyId ? { familyId } : {}
  const open = { ...mine, OR: [{ status: { in: ['WAITING', 'CHECKING', 'ASKED'] } }, { status: 'SENT', result: null }] } satisfies Prisma.PlannedPublishWhereInput
  const [rows, count, over, old] = await Promise.all([
    prisma.plannedPublish.findMany({ where: open, omit: NO_SEEN, orderBy: [{ goesAt: 'asc' }, { familySku: 'asc' }, { id: 'asc' }], take: MOST_AT_ONCE }),
    prisma.plannedPublish.count({ where: open }),
    prisma.plannedPublish.findMany({ where: { ...mine, status: 'SENT', result: { not: null }, resultAt: { gte: new Date(now.getTime() - 7 * 86_400_000) } }, omit: NO_SEEN, orderBy: [{ sentAt: 'desc' }, { id: 'asc' }], take: 50 }),
    oldPlans(familyId, timeZone, now),
  ])
  const all = [...rows, ...over]
  const [people, here] = await Promise.all([personNames(all.map(row => row.personId)), prisma.product.findMany({ where: { id: { in: [...new Set(all.map(row => row.familyId))] }, deletedAt: null }, select: { id: true } })])
  const there = new Set(here.map(row => row.id))
  return { on: plannedPublishOn(), timeZone, today: dayIn(now, timeZone), lastDay: dayIn(new Date(now.getTime() + MAX_AHEAD_DAYS * 86_400_000), timeZone), plans: [...all.map(row => viewOf(row, people, now, there.has(row.familyId))), ...old], more: count - rows.length }
}

// ── Moving and taking back ───────────────────────────────────────────────────────────────────────

export interface ChangedAnswer { done: PlanView[]; left: Array<{ id: string; sku: string | null; reason: string }> }

function wanted(body: unknown): Array<{ id: string; version: number }> {
  const plans = object(body).plans
  if (!Array.isArray(plans) || !plans.length || plans.length > MOST_AT_ONCE || plans.some(plan => typeof object(plan).id !== 'string' || !Number.isInteger(object(plan).version)))
    throw new PlannedPublishError('Name the plans.', 400, 'invalid_request')
  return [...new Map(plans.map(plan => [String(object(plan).id), { id: String(object(plan).id), version: Number(object(plan).version) }])).values()]
}

/** What stands against a change of this plan now, in words; null: nothing. */
function against(row: Pick<PlannedPublish, 'status' | 'version' | 'askKind'>, version: number, move: boolean): string | null {
  if (row.status === 'SENT') return 'It went out already. Look in the publish history.'
  if (row.status === 'TAKEN_BACK') return 'It was taken back already.'
  if (move && !movable(row)) return 'Something changed since it was planned. Open the product, look at it again, and plan it anew.'
  if (row.version !== version) return 'It was changed in another window. Look at it again.'
  return null
}

async function changeEach(body: unknown, now: Date, move: boolean, write: (tx: Prisma.TransactionClient, row: PlannedPublish) => Promise<PlannedPublish>): Promise<ChangedAnswer> {
  const answer: ChangedAnswer = { done: [], left: [] }
  const changed: PlannedPublish[] = [], old: PlanView[] = []
  for (const { id, version } of wanted(body)) {
    if (isOldPlan(id)) {
      try {
        if (move) throw new PlannedPublishError(OLD_CANNOT_MOVE, 422, 'old')
        old.push(await takeOldPlanBack(id, version, (await businessPlace()).timeZone, now))
      } catch (error) {
        if (!(error instanceof PlannedPublishError)) throw error
        answer.left.push({ id, sku: null, reason: error.message })
      }
      continue
    }
    const known = await prisma.plannedPublish.findFirst({ where: { id }, select: { familyId: true, familySku: true } })
    if (!known) { answer.left.push({ id, sku: null, reason: 'This plan is not there any more.' }); continue }
    try {
      changed.push(await prisma.$transaction(async tx => {
        await holdFamily(tx, known.familyId)
        // The row too: a server that claims it, or hands it over, waits for this step, and then finds it changed.
        await tx.$queryRaw`SELECT id FROM "PlannedPublish" WHERE id = ${id} FOR UPDATE`
        const row = await tx.plannedPublish.findFirst({ where: { id } })
        const no = row ? against(row, version, move) : 'This plan is not there any more.'
        if (!row || no) throw new PlannedPublishError(no!, 409, 'conflict')
        return write(tx, row)
      }))
    } catch (error) {
      if (!(error instanceof PlannedPublishError)) throw error
      answer.left.push({ id, sku: known.familySku, reason: error.message })
    }
  }
  if (!changed.length && !old.length) throw new PlannedPublishError(answer.left[0].reason, 409, 'conflict')
  const people = await personNames(changed.map(row => row.personId))
  answer.done = [...changed.map(row => viewOf(row, people, now, true)), ...old]
  return answer
}

/** Written only while it is as it was read. The token goes: a server in the middle of the check can not hand it over any more. */
async function step(tx: Prisma.TransactionClient, row: PlannedPublish, data: Prisma.PlannedPublishUpdateManyMutationInput): Promise<PlannedPublish> {
  const moved = await tx.plannedPublish.updateMany({ where: { id: row.id, status: row.status, version: row.version }, data: { ...data, version: { increment: 1 }, checkToken: null, checkUntil: null } })
  if (moved.count !== 1) throw new PlannedPublishError('It changed at this moment. Look at it again.', 409, 'conflict')
  return (await tx.plannedPublish.findFirst({ where: { id: row.id } }))!
}

/** Another hour, as the plan is. The person who moves it answers for it from now on: it goes out in their name. */
export async function movePlans(body: unknown, personId: string, now = new Date()): Promise<ChangedAnswer> {
  if (!plannedPublishOn()) throw new PlannedPublishError(OFF_WORDS, 409, 'off')
  const when = readWhen(object(body), (await businessPlace()).timeZone, now)
  return changeEach(body, now, true, async (tx, row) => {
    await refuseSecond(tx, row.familyId, row.places, row.request as unknown as PlanRequest, now, row.id)
    return step(tx, row, { status: 'WAITING', goesAt: when.goesAt, day: when.day, time: when.time, timeZone: when.timeZone, personId, tries: 0, nextTryAt: null, askKind: null, askWhy: [], askedAt: null })
  })
}

export async function takeBackPlans(body: unknown, personId: string, now = new Date()): Promise<ChangedAnswer> {
  return changeEach(body, now, false, (tx, row) => step(tx, row, { status: 'TAKEN_BACK', endedAt: now, endedById: personId, nextTryAt: null, seen: {} }))
}
