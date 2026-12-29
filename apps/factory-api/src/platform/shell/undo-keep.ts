import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { defineContract, input, output } from '@nexus/factory-domain/core/contracts'
import { UNDO_KEEP_MORE_MS, UNDO_KEEP_REQUESTS } from '@nexus/factory-domain/portal/notifications/undo-keep'
import { UNDO_NOTICE_WAIT_MS } from '@nexus/factory-domain/portal/notifications/undo-wait'
import { requireContext, type RequestContext } from '../../core/context'
import { ApiError } from '../../core/errors'
import { asContext } from '../branding/branding'
import { systemContext } from '../outbox/system'
import { processUndoKeep } from '../outbox/undo-keep'

/**
 * POST /shell/undo-keep: "a person is at the message with Undo" (`here: true`), and "the message is gone" (`here: false`). What the named requests of
 * this page set going waits meanwhile, a minute at most in all, once and never renewed (factory-domain undo-keep). It writes nothing in the
 * database and changes no act.
 *
 * Only one's OWN acts: each number is looked up in the history (who wrote with this request, a moment ago), and those of anybody else are left alone in
 * silence, whoever told their number. Answered is what is true: `here: false` when none of them is this person's, or when the last one is so old that
 * what it set going may have gone already. Then the page's seconds go on.
 */
export const undoKeepContract = defineContract({
  body: input({
    /** The request numbers (`x-request-id`) of the acts the message stands for. */
    requests: z.array(z.string().trim().min(8).max(200)).min(1).max(UNDO_KEEP_REQUESTS),
    here: z.boolean(),
  }),
  response: { 200: output({ here: z.boolean() }) },
})

/** An act waits that long by itself at least; half a second for the way here. */
const IN_TIME_MS = UNDO_NOTICE_WAIT_MS - 500

/** The smallest id a row of the history written at this time can have (UUIDv7 sorts by time): the read walks a minute of it, never the whole. */
const firstIdAt = (ms: number): string => {
  const hex = Math.max(0, ms).toString(16).padStart(12, '0')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7000-8000-000000000000`
}

/**
 * Which of the requests this person wrote with, and when the last of them was. The portal's person may not read the history: the server asks for them. The
 * person's id is the wall, not the way they came in: what a customer does with a package is written as an act of the office, with their id.
 */
async function ownActs(request: FastifyRequest, context: Extract<RequestContext, { actorId: string; tenantId: string }>, requests: readonly string[]): Promise<{ readonly requests: readonly string[]; readonly last: number }> {
  const from = Date.now() - UNDO_NOTICE_WAIT_MS - UNDO_KEEP_MORE_MS
  const rows = await asContext(request, systemContext(context.tenantId, context.requestId)).withClient((client) =>
    client.auditLog.groupBy({
      by: ['requestId'],
      where: { id: { gte: firstIdAt(from) }, requestId: { in: [...new Set(requests)] }, actorId: context.actorId },
      _max: { at: true },
    }),
  )
  return { requests: rows.map((row) => row.requestId), last: Math.max(0, ...rows.map((row) => row._max.at?.getTime() ?? 0)) }
}

export async function keepUndo(request: FastifyRequest, ask: { readonly requests: readonly string[]; readonly here: boolean }): Promise<{ here: boolean }> {
  const context = requireContext(request)
  if (context.audience !== 'office' && context.audience !== 'partner') throw new ApiError('forbidden')
  const own = await ownActs(request, context, ask.requests)
  if (own.requests.length === 0 || (ask.here && Date.now() - own.last > IN_TIME_MS)) return { here: false }
  try {
    await processUndoKeep()[ask.here ? 'keep' : 'letGo'](context.tenantId, own.requests)
  } catch {
    // Nothing keeps the act: the page must know, so its button ends when the act goes.
    throw new ApiError('not_ready')
  }
  return { here: ask.here }
}
