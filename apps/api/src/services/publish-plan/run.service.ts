/**
 * Publish on a day — the hour comes. Nobody is watching, so every doubt ends the same way: nothing is sent and a person is asked.
 *
 * One look (`runPlannedPublishTick`, each minute, in one business):
 *   1. CLAIM. A plan whose hour came goes WAITING → CHECKING with a token and a lease. Only the server that holds the token goes on; two
 *      servers can look at the same plan, one gets it. A server that stopped leaves a lease that ends: the next look starts the check anew.
 *   2. CHECK. The switch, the two hours, the clock of the business, the person's right, the product, the sign-in of each account. Then
 *      the review is made AGAIN by the same code as the window (`reviewPublishPlan`, `previewStudioPublication`) and laid beside what the
 *      person saw (`differences`). Nothing is sent until every place of the plan is as it was.
 *   3. HAND OVER, once. The publication batch is made by the same door as "Now" (`createPublicationBatch`), and the plan goes
 *      CHECKING → SENT in the batch's OWN transaction, only while the token is still ours. So there is never a batch without a plan that is
 *      SENT, and never a second batch: a plan taken back, moved, or claimed by another server in the meantime makes the transaction fail.
 *      The batch checks each listing once more when it sends it, and stops at the switch and after the two hours (`plannedHold`).
 *   4. ASK. In every other case: CHECKING → ASKED with the reasons, and the bell, in one transaction.
 *      Only a channel that gave no answer is asked again by itself: three times in all, five minutes apart.
 * After the hand-over the look also follows the batch, and tells the person what became of it.
 */
import { randomUUID } from 'node:crypto'
import { Prisma, type PlannedPublish } from '@prisma/client'
import type { PublishPlan, PublishPlanBatchView } from '@nexus/shared/publish-plan'
import type { StudioPublishReview, StudioPublishScope, StudioPublishSelection } from '@nexus/shared/studio-publication'
import prisma from '../../db.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'
import { logger } from '../../utils/logger.js'
import { businessPlace } from '../numbers/period.js'
import { createPublicationBatch, readPublicationBatch, type BatchExtras } from '../pim/publication-batch.service.js'
import { preparePlanSubmit, reviewPublishPlan } from '../pim/publish-plan.js'
import { publicationScope } from '../pim/studio-publication-plan.js'
import { readActions, shopifyMark } from './actions.js'
import { mayPublish, names, peopleToTell, tell, type Notice } from './people.js'
import { actionDifferences, differences, priceMark } from './seen.js'
import { MOVABLE_ASKS, type AskKind, type Difference, type PlanPlace, type PlanRequest, type SeenPlan } from './types.js'
import { MAX_LATE_MS, plannedPublishOn, tooLate, whenWords } from './when.js'

/** How long a server holds a plan without a sign of life. */
export const LEASE_MS = 3 * 60_000
const BEAT_MS = 30_000
export const MOST_TRIES = 3
export const TRY_AGAIN_MS = 5 * 60_000
const PER_LOOK = 60
/** Products planned in one press go together, so that Amazon gets one feed for them. Their reviews live 15 minutes: no more than this at once. */
const TOGETHER_PLANS = 15
const TOGETHER_PLACES = 60
const MOST_REASONS = 12
/** After this time without a last word from the channel a person is asked to look there. */
const NO_ANSWER_MS = 24 * 60 * 60_000
const SPARSE = new Set(['AMAZON', 'EBAY', 'ETSY'])
const SIGN_IN_ENDED = new Set(['disconnected', 'revoked', 'needs_reauth'])
const SUCCEEDED = new Set(['ACCEPTED', 'VERIFIED', 'DONE'])

export interface PlannedRunDeps {
  now?: () => Date
  on?: () => boolean
  may?: (userId: string, db?: Prisma.TransactionClient) => Promise<boolean>
  /** The studio's content review of one place (default `previewStudioPublication`). */
  preview?: Preview
  prepare?: typeof preparePlanSubmit
  actions?: typeof readActions
  whole?: typeof shopifyMark
  select?: (productId: string, reviewId: string, ticks: string[], personId: string) => Promise<StudioPublishSelection>
  send?: (body: unknown, personId: string, extras: BatchExtras) => Promise<{ batchId: string }>
  readBatch?: (batchId: string, personId: string) => Promise<PublishPlanBatchView>
  /** The name of this server, for a test with two of them in one process. */
  server?: string
}
type Preview = (productId: string, scope: StudioPublishScope, userId: string | null, options: { fullProductIds?: string[]; heldProductIds?: string[]; startAs?: 'active' | 'inactive' }) => Promise<StudioPublishReview>
interface PlaceNow { review: StudioPublishReview | null; error: string | null; lifecycle: PublishPlan['destinations'][number]['lifecycle']; outgrown: string[]; held: string | null }
export interface PlannedPublishTick { due: number; sent: number; asked: number; again: number; followed: number }

type Plan = PlannedPublish
interface Claimed { plan: Plan; request: PlanRequest; seen: SeenPlan; token: string }
type Ready = { reviewId: string; selectionToken?: string; confirmOverwrite?: true; locationId?: string }
type Verdict = { go: { places: Array<Ready | null>; outgrown: string[] } } | { ask: AskKind; why: string[] } | { again: string[] }
/** The plan is not ours any more: a person took it back or moved it, or another server has it. Nothing is to be done. */
class NotOurs extends Error {}
/** Something that decides against it came up at the last moment, inside the batch's transaction. */
class Stopped extends Error { constructor(readonly kind: AskKind, readonly why: string) { super(why) } }

const text = (error: unknown) => error instanceof Error ? error.message : String(error)
/** A refusal in words for a person (every door of publishing throws them with a status); anything else is a fault of the machine. */
const isRefusal = (error: unknown) => { const status = (error as { statusCode?: unknown })?.statusCode; return typeof status === 'number' && status >= 400 && status < 500 }

const LATE = 'Its hour was more than two hours over, so nothing was sent.'
const OFF = 'Planned publishing is switched off on this server.'
const RIGHT = 'The person who planned it may not publish in this business any more.'

// ── The reviews at the hour, by the window's own code ────────────────────────────────────────────

async function reviewNow(request: PlanRequest, personId: string, given?: Preview): Promise<PlaceNow[]> {
  const scopes = request.places.map(place => place.scope)
  if (request.via === 'many') {
    // The window of many products reviews each place on its own, with "New listings start as" (publication-batch.processor.ts).
    const preview = given ?? (await import('../pim/studio-publication.service.js')).previewStudioPublication
    const out: PlaceNow[] = []
    for (const scope of scopes) {
      const none = { lifecycle: [], outgrown: [], held: null }
      try { out.push({ review: await preview(request.productId, publicationScope(scope), personId, request.startAs ? { startAs: request.startAs } : {}), error: null, ...none }) }
      catch (error) { out.push({ review: null, error: text(error), ...none }) }
    }
    return out
  }
  const plan = await reviewPublishPlan(request.productId, { destinations: scopes }, { userId: personId }, given ? { preview: given } : {})
  return plan.destinations.map(place => ({ review: place.review, error: place.error, lifecycle: place.lifecycle, outgrown: place.outgrown.map(row => row.id), held: place.contentHeld[0]?.reason ?? null }))
}
async function defaultSelect(productId: string, reviewId: string, ticks: string[], personId: string) {
  const { previewStudioPublicationSelection } = await import('../pim/studio-publication.service.js')
  return previewStudioPublicationSelection(productId, reviewId, { selectedIds: ticks }, personId)
}

// ── 1. The claim ─────────────────────────────────────────────────────────────────────────────────

async function claim(id: string, now: Date): Promise<Claimed | null> {
  const token = randomUUID(), checkUntil = new Date(now.getTime() + LEASE_MS)
  const fresh = await prisma.plannedPublish.updateMany({ where: { id, status: 'WAITING', goesAt: { lte: now }, OR: [{ nextTryAt: null }, { nextTryAt: { lte: now } }] }, data: { status: 'CHECKING', checkToken: token, checkUntil } })
  // A server that stopped in the middle of a check: nothing was sent (a hand-over would have made it SENT), so the check starts anew.
  const taken = fresh.count === 1 || (await prisma.plannedPublish.updateMany({ where: { id, status: 'CHECKING', checkUntil: { lte: now } }, data: { checkToken: token, checkUntil, tries: { increment: 1 } } })).count === 1
  if (!taken) return null
  const plan = await prisma.plannedPublish.findFirst({ where: { id, checkToken: token } })
  return plan ? { plan, request: plan.request as unknown as PlanRequest, seen: plan.seen as unknown as SeenPlan, token } : null
}

/** A sign of life for the plans we hold, while the channels answer. */
function keepAlive(held: readonly Claimed[], clock: () => Date): () => void {
  const timer = setInterval(() => {
    void prisma.plannedPublish.updateMany({ where: { status: 'CHECKING', checkToken: { in: held.map(plan => plan.token) } }, data: { checkUntil: new Date(clock().getTime() + LEASE_MS) } })
      .catch(error => logger.warn('[planned-publish] no sign of life could be written', { error: text(error) }))
  }, BEAT_MS)
  timer.unref?.()
  return () => clearInterval(timer)
}

// ── 2. The check ─────────────────────────────────────────────────────────────────────────────────

/** What decides without a look at the product: asked at the start, and once more at the moment of the hand-over. */
async function standing(plan: Plan, deps: PlannedRunDeps, now: Date, db?: Prisma.TransactionClient): Promise<{ kind: AskKind; why: string } | null> {
  if (!(deps.on ?? plannedPublishOn)()) return { kind: 'off', why: OFF }
  if (tooLate(plan.goesAt, now)) return { kind: 'late', why: LATE }
  if (!await (deps.may ?? mayPublish)(plan.personId, db)) return { kind: 'right', why: RIGHT }
  return null
}

/** The prices that the review of now would send without a line of their own (seen.ts), from the review as it is stored. */
async function priceNow(reviewId: string | null): Promise<string | null> {
  const row = reviewId ? await prisma.bulkOperation.findUnique({ where: { id: reviewId }, select: { changes: true } }) : null
  return priceMark((row?.changes as { changePlan?: unknown } | null | undefined)?.changePlan)
}

async function signIns(places: readonly PlanPlace[]): Promise<string[]> {
  const accounts = await prisma.channelConnection.findMany({ where: { id: { in: [...new Set(places.map(place => place.scope.accountId))] } }, select: { id: true, isActive: true, authStatus: true, displayName: true } })
  const byId = new Map(accounts.map(account => [account.id, account])), said = new Map<string, string>()
  for (const place of places) {
    const account = byId.get(place.scope.accountId)
    if (account?.isActive && !SIGN_IN_ENDED.has(account.authStatus)) continue
    if (!said.has(place.scope.accountId)) said.set(place.scope.accountId, account
      ? `${place.label}: the sign-in of ${account.displayName?.trim() || 'this account'} ended. Connect it again in Settings, Channels.` : `${place.label}: this account is not in this business any more.`)
  }
  return [...said.values()]
}

async function check({ plan, request, seen }: Claimed, deps: PlannedRunDeps, clock: () => Date): Promise<Verdict> {
  const stop = await standing(plan, deps, clock())
  if (stop) return { ask: stop.kind, why: [stop.why] }
  if (plan.tries >= MOST_TRIES) return { ask: 'stopped', why: [`Nexus could not finish the check ${MOST_TRIES} times.`] }
  const { timeZone } = await businessPlace()
  if (timeZone !== plan.timeZone) return { ask: 'clock', why: [`The time zone of the business is ${timeZone} now. It was ${plan.timeZone} when this was planned.`] }
  const product = await prisma.product.findFirst({ where: { id: request.productId, deletedAt: null }, select: { id: true, parentId: true } })
  const family = product && await prisma.product.findFirst({ where: { id: plan.familyId, deletedAt: null }, select: { id: true } })
  if (!product || !family) return { ask: 'gone', why: ['The product was deleted.'] }
  if ((product.parentId ?? product.id) !== plan.familyId) return { ask: 'changed', why: ['The product belongs to another family now.'] }
  const ended = await signIns(request.places)
  if (ended.length) return { ask: 'signin', why: ended }

  const found: Difference[] = []
  const say = (kind: Difference['kind'], words: string) => found.push({ kind, text: words })
  const fresh = await reviewNow(request, plan.personId, deps.preview)
  const seenOf = new Map(seen.places.map(place => [place.key, place]))
  for (const [at, place] of request.places.entries()) {
    const now = fresh[at], was = seenOf.get(place.key)
    if (!now || !was) { say('changed', `${place.label}: this place is not in the check.`); continue }
    // Only a status change goes here: it is checked below, whatever the content review of this place says.
    if (place.ticks === null) continue
    if (now.error) { say('unread', `${place.label}: ${now.error}`); continue }
    if (!now.review || !was.review) { say('changed', `${place.label}: ${now.held ?? 'nothing can be sent there now.'}`); continue }
    const whole = SPARSE.has(place.scope.channel) ? await priceNow(now.review.id) : await (deps.whole ?? shopifyMark)(request.productId, place.scope)
    found.push(...differences(place.label, was.review, place.ticks, now.review, whole))
    if (place.locationId && !now.review.locations?.some(location => location.id === place.locationId)) say('changed', `${place.label}: the stock location that was chosen is not there any more.`)
    if (!SPARSE.has(place.scope.channel) && now.review.overwrite?.requiresConfirmation && !place.confirmOverwrite) say('changed', `${place.label}: it would replace something there now.`)
  }
  if (request.lifecycle.length) {
    const rows = new Map(fresh.flatMap(place => place.lifecycle).map(row => [row.id, row]))
    for (const id of request.lifecycle) { const row = rows.get(id); if (row?.refused) say('red', `${row.sku}: ${row.refused}`) }
    if (!found.some(difference => difference.kind === 'unread')) {
      try {
        // Each ticked status change still holds the value the person saw, set at the same moment, and still leads to the same step.
        const prepared = await (deps.prepare ?? preparePlanSubmit)({ productId: request.productId, destinations: request.places.map(place => ({ scope: place.scope })), lifecycle: request.lifecycle })
        found.push(...actionDifferences(seen.actions, await (deps.actions ?? readActions)(plan.familyId, prepared.groups, group => prepared.destinations[group.destinationIndex].label)))
      } catch (error) { if (!isRefusal(error)) throw error; say('changed', text(error).replace(/\s*Review again\.?\s*$/, '')) }
    }
  }
  const against = found.filter(difference => difference.kind !== 'unread')
  if (against.length) return { ask: against.some(difference => difference.kind === 'red') ? 'red' : 'changed', why: reasons([...against].sort((a, b) => Number(b.kind === 'red') - Number(a.kind === 'red'))) }
  if (found.length) return { again: reasons(found) }

  // Everything is as it was: the same ticks, on the reviews made now. Their exact requests are built here; still nothing is sent.
  const places: Array<Ready | null> = []
  for (const [at, place] of request.places.entries()) {
    const review = fresh[at].review
    if (place.ticks === null) { places.push(null); continue }
    const ready: Ready = { reviewId: review!.id!, ...(place.confirmOverwrite ? { confirmOverwrite: true } : {}), ...(place.locationId ? { locationId: place.locationId } : {}) }
    if (SPARSE.has(place.scope.channel)) {
      try { ready.selectionToken = (await (deps.select ?? defaultSelect)(request.productId, ready.reviewId, place.ticks, plan.personId)).token }
      catch (error) { if (!isRefusal(error)) throw error; return { ask: 'refused', why: [`${place.label}: ${text(error)}`] } }
    }
    places.push(ready)
  }
  const outgrown = new Set(fresh.flatMap(place => place.outgrown))
  return { go: { places, outgrown: request.outgrown.filter(id => outgrown.has(id)) } }
}

function reasons(found: readonly Difference[]): string[] {
  const all = [...new Set(found.map(difference => difference.text))]
  return all.length > MOST_REASONS ? [...all.slice(0, MOST_REASONS), `And ${all.length - MOST_REASONS} more.`] : all
}

// ── 3. The hand-over ─────────────────────────────────────────────────────────────────────────────

type Going = { held: Claimed; places: Array<Ready | null>; outgrown: string[] }

/** One batch for these plans, or no batch: each of them becomes SENT in the batch's own transaction, or all of it is undone. */
async function handOver(going: readonly Going[], deps: PlannedRunDeps, clock: () => Date): Promise<void> {
  const { plan, request } = going[0].held
  const body = request.via === 'many'
    ? { reviews: going.flatMap(one => one.places.filter((place): place is Ready => !!place)) }
    : { plan: { productId: request.productId, destinations: request.places.map((place, at) => ({ scope: place.scope, ...(going[0].places[at] ?? {}) })), lifecycle: request.lifecycle, outgrown: going[0].outgrown } }
  const first = new Date(Math.min(...going.map(one => one.held.plan.goesAt.getTime())))
  await (deps.send ?? createPublicationBatch)(body, plan.personId, {
    most: TOGETHER_PLACES * 2, planned: { until: new Date(first.getTime() + MAX_LATE_MS).toISOString() },
    inTransaction: async (tx, batchId) => {
      const now = clock(), stop = await standing(going[0].held.plan, deps, now, tx)
      if (stop) throw new Stopped(stop.kind, stop.why)
      for (const { held } of going) {
        const moved = await tx.plannedPublish.updateMany({ where: { id: held.plan.id, status: 'CHECKING', checkToken: held.token, checkUntil: { gt: now }, batchId: null },
          // What was seen is needed no more (it can be large); what was asked for stays with the plan.
          data: { status: 'SENT', batchId, sentAt: now, seen: {}, checkToken: null, checkUntil: null, nextTryAt: null, askWhy: Prisma.DbNull, version: { increment: 1 } } })
        if (moved.count !== 1) throw new NotOurs(held.plan.id)
      }
    },
  })
}

// ── 4. Asking a person, or trying again ──────────────────────────────────────────────────────────

const ASK_TITLE = (skus: readonly string[]) => skus.length === 1 ? `Not published: ${skus[0]}` : `Not published: ${skus.length} planned products`
async function ask({ plan, token }: Claimed, kind: AskKind, why: string[], now: Date): Promise<boolean> {
  const people = await peopleToTell(plan.personId)
  const notice: Notice = { key: `${plan.groupId ?? plan.id}:asked:${plan.groupId ? plan.goesAt.getTime() : plan.version}`, severity: 'warn', sku: plan.familySku, title: ASK_TITLE,
    body: skus => skus.length === 1 ? `Planned for ${whenWords(plan.day, plan.time, now)}. Nothing was sent. ${why[0]}${why.length > 1 ? ` And ${why.length - 1} more.` : ''}`
      : `Planned for ${whenWords(plan.day, plan.time, now)}. Nothing of them was sent: ${names(skus)}. Open the plans to see why.` }
  return prisma.$transaction(async tx => {
    const moved = await tx.plannedPublish.updateMany({ where: { id: plan.id, status: 'CHECKING', checkToken: token },
      data: { status: 'ASKED', askKind: kind, askWhy: why as unknown as Prisma.InputJsonValue, askedAt: now, checkToken: null, checkUntil: null, nextTryAt: null, version: { increment: 1 } } })
    if (moved.count !== 1) return false
    await tell(tx, people, notice)
    return true
  })
}

/** No answer this time: the plan waits five minutes more. The third time a person is asked. */
async function again(held: Claimed, why: string[], now: Date): Promise<'again' | 'asked' | 'none'> {
  if (held.plan.tries + 1 >= MOST_TRIES) return await ask(held, 'unread', why, now) ? 'asked' : 'none'
  const moved = await prisma.plannedPublish.updateMany({ where: { id: held.plan.id, status: 'CHECKING', checkToken: held.token },
    data: { status: 'WAITING', tries: { increment: 1 }, nextTryAt: new Date(now.getTime() + TRY_AGAIN_MS), askWhy: why as unknown as Prisma.InputJsonValue, checkToken: null, checkUntil: null } })
  return moved.count === 1 ? 'again' : 'none'
}

async function runTogether(ids: readonly string[], deps: PlannedRunDeps, clock: () => Date, tick: PlannedPublishTick): Promise<void> {
  const held: Claimed[] = []
  for (const id of ids) { const got = await claim(id, clock()); if (got) held.push(got) }
  if (!held.length) return
  const quiet = keepAlive(held, clock)
  const settle = async (one: Claimed, verdict: Exclude<Verdict, { go: unknown }>) => {
    if ('ask' in verdict) { if (await ask(one, verdict.ask, verdict.why, clock())) tick.asked += 1; return }
    const end = await again(one, verdict.again, clock())
    if (end === 'again') tick.again += 1
    if (end === 'asked') tick.asked += 1
  }
  /** What a hand-over that failed means for one plan. */
  const failed = async (one: Claimed, error: unknown) => {
    if (error instanceof NotOurs) return
    if (error instanceof Stopped) return settle(one, { ask: error.kind, why: [error.why] })
    if (isRefusal(error)) return settle(one, { ask: 'refused', why: [text(error)] })
    // When it went wrong after the transaction, the plan is SENT already and the batch goes on by itself: then nothing below takes hold.
    logger.error('[planned-publish] a hand-over ended with an error; the plan itself says whether it went', { planId: one.plan.id, error: text(error) })
    return settle(one, { again: ['Nexus could not start the publish.'] })
  }
  try {
    const going: Going[] = []
    for (const one of held) {
      try {
        const verdict = await check(one, deps, clock)
        if ('go' in verdict) going.push({ held: one, ...verdict.go }); else await settle(one, verdict)
      } catch (error) {
        logger.error('[planned-publish] a check failed; nothing was sent', { planId: one.plan.id, error: text(error) })
        await settle(one, isRefusal(error) ? { ask: 'refused', why: [text(error)] } : { again: ['Nexus could not finish the check.'] })
      }
    }
    if (going.length > 1) {
      try { await handOver(going, deps, clock); tick.sent += going.length; return }
      catch (error) { logger.info('[planned-publish] these plans do not go together; each goes alone', { plans: going.length, error: text(error) }) }
    }
    for (const one of going) {
      try { await handOver([one], deps, clock); tick.sent += 1 }
      catch (error) { await failed(one.held, error) }
    }
  } finally { quiet() }
}

// ── What became of it ────────────────────────────────────────────────────────────────────────────

const RESULT_TITLE: Record<string, (skus: readonly string[]) => string> = {
  OK: skus => skus.length === 1 ? `Published as planned: ${skus[0]}` : `Published as planned: ${skus.length} products`,
  PART: skus => skus.length === 1 ? `Only a part of the plan went out: ${skus[0]}` : `Only a part went out: ${skus.length} planned products`,
  NOT: ASK_TITLE,
  UNSURE: skus => skus.length === 1 ? `Look at the channel: ${skus[0]}` : `Look at the channel: ${skus.length} planned products`,
}
const LABEL: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy' }

/** PURE. The end of a plan, read from its batch; null while a channel still has to answer. */
export function outcomeOf(view: Pick<PublishPlanBatchView, 'phase' | 'children'>, familyId: string, sentAt: Date, now: Date, held: string | null): { result: 'OK' | 'PART' | 'NOT' | 'UNSURE'; words: string } | null {
  const mine = view.children.filter(child => child.productId === familyId)
  const over = (view.phase === 'SENT' || view.phase === 'CANCELLED') && mine.every(child => child.terminal)
  const where = (child: (typeof mine)[number]) => `${LABEL[String(child.channel)] ?? child.channel}${child.channel === 'SHOPIFY' ? '' : ` · ${child.marketplace}`}`
  if (!over) return now.getTime() - sentAt.getTime() < NO_ANSWER_MS ? null
    : { result: 'UNSURE', words: `The channel gave no last answer in a day: ${[...new Set(mine.filter(child => !child.terminal).map(where))].join(', ')}. Look in the publish history.` }
  const good = mine.filter(child => SUCCEEDED.has(child.status)), bad = mine.filter(child => !SUCCEEDED.has(child.status))
  if (!bad.length && mine.length) return { result: 'OK', words: `It went to ${[...new Set(good.map(where))].join(', ')}.` }
  const why = [...new Set(bad.map(child => `${where(child)}: ${held && child.status === 'CANCELLED' ? held : child.message ?? 'not sent.'}`))]
  const unsure = bad.some(child => child.checked || child.status === 'UNKNOWN')
  return { result: good.length ? 'PART' : unsure ? 'UNSURE' : 'NOT', words: [...why.slice(0, 4), ...(why.length > 4 ? [`And ${why.length - 4} more.`] : [])].join(' ') || 'Nothing was sent.' }
}

async function follow(deps: PlannedRunDeps, now: Date): Promise<number> {
  const rows = await prisma.plannedPublish.findMany({ where: { status: 'SENT', result: null, batchId: { not: null }, OR: [{ nextTryAt: null }, { nextTryAt: { lte: now } }] }, orderBy: { sentAt: 'asc' }, take: PER_LOOK,
    select: { id: true, familyId: true, familySku: true, groupId: true, batchId: true, personId: true, sentAt: true, day: true, time: true } })
  let done = 0
  // The plans of one press share a batch: it is read once.
  const read = new Map<string, Promise<{ view: PublishPlanBatchView; held: string | null } | null>>()
  const batchOf = (batchId: string, personId: string) => {
    if (!read.has(batchId)) read.set(batchId, (async () => {
      const header = await prisma.bulkOperation.findFirst({ where: { id: batchId }, select: { changes: true } })
      if (!header) return null
      const held = (header.changes as { held?: unknown } | null)?.held
      return { view: await (deps.readBatch ?? readPublicationBatch)(batchId, personId), held: typeof held === 'string' ? held : null }
    })())
    return read.get(batchId)!
  }
  for (const row of rows) {
    try {
      const batch = await batchOf(row.batchId!, row.personId)
      const end = batch ? outcomeOf(batch.view, row.familyId, row.sentAt!, now, batch.held) : { result: 'UNSURE' as const, words: 'The publish is not in the history. Look at the channel.' }
      if (!end) { await prisma.plannedPublish.updateMany({ where: { id: row.id, result: null }, data: { nextTryAt: new Date(now.getTime() + 2 * 60_000) } }); continue }
      const people = end.result === 'OK' ? (await peopleToTell(row.personId)).filter(id => id === row.personId) : await peopleToTell(row.personId)
      done += await prisma.$transaction(async tx => {
        const moved = await tx.plannedPublish.updateMany({ where: { id: row.id, status: 'SENT', result: null }, data: { result: end.result, resultWords: end.words, resultAt: now, nextTryAt: null, version: { increment: 1 } } })
        if (moved.count !== 1) return 0
        await tell(tx, people, { key: `${row.groupId ?? row.id}:${end.result.toLowerCase()}:${row.batchId}`, severity: end.result === 'OK' ? 'success' : 'warn', sku: row.familySku, title: RESULT_TITLE[end.result],
          body: skus => skus.length === 1 ? `Planned for ${whenWords(row.day, row.time, now)}. ${end.words}` : `Planned for ${whenWords(row.day, row.time, now)}: ${names(skus)}.` })
        return 1
      })
    } catch (error) { logger.warn('[planned-publish] the result of a plan could not be read; the next look tries again', { planId: row.id, error: text(error) }) }
  }
  return done
}

// ── One look ─────────────────────────────────────────────────────────────────────────────────────

const looking = new Map<string, number>()
/** Plans of one press and one hour together, in parts that one hand-over can hold; every other plan alone. PURE. */
export function parts(due: ReadonlyArray<{ id: string; groupId: string | null; personId: string; goesAt: Date; places: string[] }>): string[][] {
  const out: Array<{ key: string | null; ids: string[]; places: number }> = []
  for (const row of due) {
    const key = row.groupId ? `${row.groupId}|${row.goesAt.getTime()}|${row.personId}` : null
    const part = key ? out.find(one => one.key === key && one.ids.length < TOGETHER_PLANS && one.places + row.places.length <= TOGETHER_PLACES) : undefined
    if (part) { part.ids.push(row.id); part.places += row.places.length } else out.push({ key, ids: [row.id], places: row.places.length })
  }
  return out.map(part => part.ids)
}

/** One look in the current business. Any number of servers may look at once. */
export async function runPlannedPublishTick(deps: PlannedRunDeps = {}): Promise<PlannedPublishTick> {
  const clock = deps.now ?? (() => new Date()), started = clock()
  const tick: PlannedPublishTick = { due: 0, sent: 0, asked: 0, again: 0, followed: 0 }
  // A look that is still at work in this process (a slow channel) is not doubled: two reviews at once make Amazon refuse both.
  const business = `${workspaceIdForQuery()}|${deps.server ?? ''}`, since = looking.get(business)
  if (since !== undefined && started.getTime() - since < 30 * 60_000) return tick
  looking.set(business, started.getTime())
  try {
    const due = await prisma.plannedPublish.findMany({ where: { OR: [
      { status: 'WAITING', goesAt: { lte: started }, OR: [{ nextTryAt: null }, { nextTryAt: { lte: started } }] },
      { status: 'CHECKING', checkUntil: { lte: started } }] },
      orderBy: [{ goesAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }], take: PER_LOOK, select: { id: true, groupId: true, personId: true, goesAt: true, places: true } })
    tick.due = due.length
    for (const part of parts(due)) await runTogether(part, deps, clock, tick)
    tick.followed = await follow(deps, clock())
  } finally { looking.delete(business) }
  if (tick.due || tick.followed) logger.info('[planned-publish] look', { ...tick })
  return tick
}

export const movable = (plan: Pick<Plan, 'status' | 'askKind'>) => plan.status === 'WAITING' || plan.status === 'CHECKING' || (plan.status === 'ASKED' && MOVABLE_ASKS.has(String(plan.askKind)))
