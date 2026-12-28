/**
 * Step 4 Send to FBA (Owner 2026-10-07) — the Matrix "Send to FBA…" dialog, the FBA plans drawer and (Owner 2026-10-08) the
 * FBA shipments page (Fulfillment › Outbound): the dialog fills ONE open draft per From + To; the page edits, deletes and
 * sends it.
 * All under `/api/fba/inbound` → permission `inbound.manage` (permissions-manifest.ts). Zero database calls here
 * (check-route-prisma-ratchet): the route parses, calls the services through `services/fba-inbound/contract.ts`, and maps
 * a thrown `FbaSendError` to its status with `{ ok: false, code, error, problems }`.
 *
 *   GET  /fba/inbound/send-draft?productIds=a,b&from=IT-MAIN&market=IT   → 200 FbaSendDraft (+ the open draft's lines)
 *   GET  /fba/inbound/send-draft?planId=<draft>                          → 200 FbaSendDraft (the draft's own)
 *        &readListing=1 also asks Amazon's listing for a unit weight nobody knows; `unitFactsBlocked` = this person may not save one
 *   POST /fba/inbound/drafts                    (Idempotency-Key)        → 200 { planId }      "Add to draft"
 *   POST /fba/inbound/drafts/from-need          (Idempotency-Key)        → 200 FbaDraftFromNeedAnswer   "Send 36 units"
 *   PATCH /fba/inbound/plans/:id                                         → 200 FbaPlanView     edit a DRAFT
 *   DELETE /fba/inbound/plans/:id                                        → 200 { planId, deleted: true }
 *   POST /fba/inbound/plans/:id/send            (Idempotency-Key)        → 202 { planId }      "Send to Amazon"
 *   GET  /fba/inbound/plans?view=drafts|active|done&productId=&cursor=&limit=  (or open=1) → 200 FbaPlanListAnswer
 *   GET  /fba/inbound/plans/:id                                          → 200 FbaPlanView | 404 (+ FB-17c window facts)
 *   POST /fba/inbound/plans/:id/choice          (Idempotency-Key)        → 200 FbaPlanView     FbaBookRequest: with the shown price
 *   POST /fba/inbound/plans/:id/cancel          (Idempotency-Key)        → 200 FbaPlanView
 *   POST /fba/inbound/plans/:id/retry           (Idempotency-Key)        → 200 FbaPlanView
 *   POST /fba/inbound/plans/:id/shipped         (Idempotency-Key)        → 200 FbaPlanShippedAnswer   every shipment of the send
 *   GET  /fba/inbound/shipments/:id/labels                               → 200 { downloadUrl }
 *   POST /fba/inbound/shipments/:id/shipped     (Idempotency-Key)        → 200 FbaPlanView
 *
 * Every POST is in COMMAND_SCOPES (lib/command-idempotency.ts): a double-click with one key runs once. The choice is the
 * only door to Amazon's final confirms, and it needs a signed-in person (`confirmedBy` = their user id).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { FEATURES as F } from '@nexus/shared/permissions'
import {
  FBA_PLAN_VIEWS, FBA_SEND_COPY,
  type FbaAgreedPrice, type FbaBookRequest, type FbaDraftAddRequest, type FbaDraftFromNeedRequest, type FbaDraftSendRequest, type FbaDraftUpdateRequest, type FbaPlanListView,
  type FbaPackingFeeOffer, type FbaPlanShippedRequest, type FbaShippedRequest,
} from '@nexus/shared/fba-send'
import {
  addToDraft, cancelPlan, confirmChoice, deleteDraft, FbaSendError, labelsFor, markPlanShipped, markShipped, readPlanDetail, readPlanList, readSendDraft,
  retryPlan, sendDraft, stopAutoPlan, updateDraft, type FbaActor,
} from '../services/fba-inbound/contract.js'
import { copyIntoDraft } from '../services/fba-inbound/copy-draft.service.js'
import { draftFromNeed } from '../services/fba-inbound/draft-from-need.service.js'
import { permissionCheckerFor } from './studio-matrix.routes.js'

/** Who acts: the signed-in person's e-mail (or id), as the Matrix doors name the actor. */
function actorOf(request: FastifyRequest): FbaActor {
  const user = request.authUser
  return { actor: user?.email ?? user?.id ?? 'matrix-fba-send', userId: user?.id ?? null, isOwner: user?.roleKeys?.includes('OWNER') ?? false }
}

/** The price the Owner accepts on a retry. Named wrong = refused: never read as a plain "try again". */
function packingFeeOf(value: unknown): FbaPackingFeeOffer | undefined {
  if (value === undefined) return undefined
  const { packingOptionId, feeCents, currency } = (value ?? {}) as Record<string, unknown>
  if (typeof packingOptionId !== 'string' || !packingOptionId || !Number.isInteger(feeCents) || typeof currency !== 'string' || !currency) {
    throw new FbaSendError('REFUSED', 'packingFee names packingOptionId, feeCents and currency. Nothing was accepted.')
  }
  return { packingOptionId, feeCents: feeCents as number, currency }
}

/** The price the pressed button showed. Missing (an old browser tab) or not a price = refused: nobody books a price not seen. */
function shownPriceOf(value: unknown): FbaAgreedPrice {
  const { carrierCents, feeCents, currency } = (value ?? {}) as Record<string, unknown>
  if (!Number.isInteger(carrierCents) || (carrierCents as number) < 0 || !Number.isInteger(feeCents) || typeof currency !== 'string' || !currency) {
    throw new FbaSendError('REFUSED', FBA_SEND_COPY.noShownPrice)
  }
  return { carrierCents: carrierCents as number, feeCents: feeCents as number, currency }
}

/** `a,b` or `productIds=a&productIds=b` → ['a', 'b']. */
function idsOf(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : typeof value === 'string' ? [value] : []
  return [...new Set(raw.flatMap((item) => String(item).split(',')).map((id) => id.trim()).filter(Boolean))]
}

/** A thrown FbaSendError answers its status; anything else is a 500 with the message. */
async function answer<T>(reply: FastifyReply, work: () => Promise<T>, okStatus = 200) {
  try {
    const result = await work()
    return reply.code(okStatus).send(result)
  } catch (error) {
    if (error instanceof FbaSendError) {
      return reply.code(error.httpStatus).send({ ok: false, code: error.code, error: error.message, problems: error.problems })
    }
    logFailure(reply, error)
    return reply.code(500).send({ ok: false, code: 'FAILED', error: error instanceof Error ? error.message : String(error), problems: [] })
  }
}

/** Never log a request body (credentials rule): only the route and the message. */
function logFailure(reply: FastifyReply, error: unknown) {
  reply.request.log.error({ route: reply.request.routeOptions.url, message: error instanceof Error ? error.message : String(error) }, '[fba-send] failed')
}

export default async function fbaSendRoutes(app: FastifyInstance) {
  app.get('/fba/inbound/send-draft', async (request, reply) => {
    const q = (request.query ?? {}) as Record<string, unknown>
    const planId = typeof q.planId === 'string' && q.planId.trim() ? q.planId.trim() : null
    const productIds = idsOf(q.productIds)
    if (!planId && productIds.length === 0) return reply.code(400).send({ ok: false, code: 'REFUSED', error: 'Name the SKUs: productIds=a,b', problems: [] })
    return answer(reply, async () => ({
      ...(await readSendDraft({
        productIds,
        planId,
        from: typeof q.from === 'string' && q.from.trim() ? q.from.trim() : null,
        market: typeof q.market === 'string' && q.market.trim() ? q.market.trim() : null,
        readListing: q.readListing === '1',
      })),
      // The weight is saved on the product (PATCH /api/products/bulk), which takes `products.edit` beside this page's right.
      unitFactsBlocked: permissionCheckerFor(request)(F.productsEdit) ? null : FBA_SEND_COPY.unitFacts.askEditor,
    }))
  })

  app.post('/fba/inbound/drafts', async (request, reply) => {
    const body = (request.body ?? {}) as FbaDraftAddRequest
    return answer(reply, () => addToDraft(body, actorOf(request), 'matrix'))
  })

  app.post('/fba/inbound/drafts/from-need', async (request, reply) => {
    return answer(reply, () => draftFromNeed((request.body ?? {}) as FbaDraftFromNeedRequest, actorOf(request)))
  })

  // A send that ended, as a new draft: nothing goes to Amazon, and what may go is checked again.
  app.post('/fba/inbound/plans/:id/copy', async (request, reply) => answer(reply, () => copyIntoDraft((request.params as { id: string }).id, actorOf(request))))

  app.get('/fba/inbound/plans', async (request, reply) => {
    const q = (request.query ?? {}) as Record<string, unknown>
    const productId = typeof q.productId === 'string' && q.productId.trim() ? q.productId.trim() : null
    const open = q.open === '1' || q.open === 'true'
    const view = typeof q.view === 'string' && (FBA_PLAN_VIEWS as readonly string[]).includes(q.view) ? (q.view as FbaPlanListView) : null
    if (typeof q.view === 'string' && q.view && !view) {
      return reply.code(400).send({ ok: false, code: 'REFUSED', error: `view must be one of ${FBA_PLAN_VIEWS.join(', ')}`, problems: [] })
    }
    const cursor = typeof q.cursor === 'string' && q.cursor.trim() ? q.cursor.trim() : null
    const limit = typeof q.limit === 'string' && q.limit.trim() ? Number(q.limit) : null
    return answer(reply, () => readPlanList({ productId, open, view, cursor, limit }))
  })

  app.get('/fba/inbound/plans/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    return answer(reply, async () => {
      const plan = await readPlanDetail(id)
      if (!plan) throw new FbaSendError('NOT_FOUND', 'FBA plan not found')
      return plan
    })
  })

  app.patch('/fba/inbound/plans/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    return answer(reply, () => updateDraft(id, (request.body ?? {}) as FbaDraftUpdateRequest, actorOf(request)))
  })

  app.delete('/fba/inbound/plans/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    return answer(reply, () => deleteDraft(id, actorOf(request)))
  })

  app.post('/fba/inbound/plans/:id/send', async (request, reply) => {
    const { id } = request.params as { id: string }
    return answer(reply, () => sendDraft(id, (request.body ?? {}) as FbaDraftSendRequest, actorOf(request)), 202)
  })

  app.post('/fba/inbound/plans/:id/choice', async (request, reply) => {
    const { id } = request.params as { id: string }
    const who = actorOf(request)
    return answer(reply, () => {
      if (!who.userId) throw new FbaSendError('NEEDS_PERSON', 'Confirming with Amazon is final: a person confirms it in Nexus.')
      const body = (request.body ?? {}) as FbaBookRequest
      return confirmChoice(id, body, { ...who, userId: who.userId }, { agreed: shownPriceOf(body.shownPrice), inWindow: true })
    })
  })

  app.post('/fba/inbound/plans/:id/cancel', async (request, reply) => {
    const { id } = request.params as { id: string }
    return answer(reply, () => cancelPlan(id, actorOf(request)))
  })

  app.post('/fba/inbound/plans/:id/retry', async (request, reply) => {
    const { id } = request.params as { id: string }
    const body = request.body as { book?: unknown; packingFee?: unknown } | null
    return answer(reply, () => retryPlan(id, actorOf(request), { book: body?.book === true, packingFee: packingFeeOf(body?.packingFee) }))
  })

  app.post('/fba/inbound/plans/:id/stop-run', async (request, reply) => {
    const { id } = request.params as { id: string }
    return answer(reply, () => stopAutoPlan(id, actorOf(request)))
  })

  app.post('/fba/inbound/plans/:id/shipped', async (request, reply) => {
    const { id } = request.params as { id: string }
    const who = actorOf(request)
    return answer(reply, () => {
      if (!who.userId) throw new FbaSendError('NEEDS_PERSON', 'Shipped is pressed by a person, when the boxes are gone.')
      return markPlanShipped(id, (request.body ?? {}) as FbaPlanShippedRequest, { ...who, userId: who.userId })
    })
  })

  app.get('/fba/inbound/shipments/:id/labels', async (request, reply) => {
    const { id } = request.params as { id: string }
    return answer(reply, () => labelsFor(id))
  })

  app.post('/fba/inbound/shipments/:id/shipped', async (request, reply) => {
    const { id } = request.params as { id: string }
    return answer(reply, () => markShipped(id, (request.body ?? {}) as FbaShippedRequest, actorOf(request)))
  })
}
