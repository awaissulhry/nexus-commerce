/**
 * Channels — the routes of the area (`/channels`, `/channels/activity`). Contract: every read answers what the page shows, in
 * the page's words; a refusal is one sentence.
 *
 *   GET  /api/channel-desk/accounts                     the accounts at the left, the channels to connect, the number to solve
 *   GET  /api/channel-desk/accounts/:id                 the six facts, what waits, the red card of an ended sign-in
 *   GET  /api/channel-desk/accounts/:id/problems        ?state=open|muted|solved
 *   GET  /api/channel-desk/accounts/:id/problem?key=    one group with every product
 *   GET  /api/channel-desk/accounts/:id/connection      keys (dates only), account, rights, markets, calls
 *   GET  /api/channel-desk/accounts/:id/log             what happened to the connection
 *   POST /api/channel-desk/problems/state               { accountId, key, to: open|muted|solved } → { was }
 *   POST /api/channel-desk/problems/fix/look | /fix     fill in a missing field for all of them
 *   GET  /api/channel-desk/activity                     ?kind&channel&account&state&hours&q&product&ids&page&pageSize
 *   GET  /api/channel-desk/activity/head | /export | /:kind/:id
 *   POST /api/channel-desk/send-again/look              { ids } | { filter } → what goes, where, and what stays behind and why
 * Sending again, cancelling, reading a message again and running a job stay at their old addresses.
 * Rights: `permissions-manifest.ts` (pages.syncLogs reads, sync.manage presses, listings.edit fills in).
 */
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify'
import { FEATURES as F } from '@nexus/shared/permissions'
import { viewerOf } from '../lib/auth/viewer.js'
import { sessionActor } from '../lib/auth/request-permission.js'
import { readAccount, readDesk } from '../services/channel-desk/accounts.js'
import { activityDetail, activityHead, KINDS, listActivity, type ActivityQuery, type Kind } from '../services/channel-desk/activity.js'
import { activityCsv } from '../services/channel-desk/activity-file.js'
import { connectionLog, readConnection } from '../services/channel-desk/connection.js'
import { ProblemGone, setProblemState, type FaultState } from '../services/channel-desk/faults.js'
import { fixLook, fixSave, problemOf, problemsOf } from '../services/channel-desk/problems.js'
import { lookSendAgain, type SendAgainAsk } from '../services/channel-desk/send-again.js'
import { permissionCheckerFor } from './studio-matrix.routes.js'

const STATES: readonly FaultState[] = ['open', 'muted', 'solved']
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const GONE = 'This account is not here any more. Reload the page.'
const PROBLEM_GONE = 'This problem is gone already. Nothing to do.'
const found = <T>(reply: FastifyReply, value: T | null, words = GONE) => value ?? reply.code(404).send({ error: words })

type Query = Record<string, string | undefined>
const queryOf = (q: Query): ActivityQuery => ({
  kind: q.kind, channel: q.channel, account: q.account, state: q.state, q: q.q?.slice(0, 120), product: q.product, hours: Number(q.hours) || undefined, page: Number(q.page) || undefined, pageSize: Number(q.pageSize) || undefined,
  ids: q.ids ? q.ids.split(',').filter(Boolean).slice(0, 500) : undefined,
})

const channelDeskRoutes: FastifyPluginAsync = async (app) => {
  const at = '/channel-desk'
  const idOf = (request: FastifyRequest) => (request.params as { id: string }).id
  /** What this person may press: the page shows the other buttons grey with the reason. */
  const mayOf = async (request: FastifyRequest) => {
    const { can } = await viewerOf(request)
    return { send: can(F.syncManage), fix: can(F.listingsEdit), connect: can(F.channelsConnect), manage: can(F.settingsIntegrationsManage), jobs: can(F.jobsManage), history: can(F.auditView), raw: can(F.adminView) }
  }

  app.get(`${at}/accounts`, async (request) => ({ ...(await readDesk()).view, may: await mayOf(request) }))
  app.get(`${at}/accounts/:id`, async (request, reply) => found(reply, await readAccount(idOf(request))))
  app.get(`${at}/accounts/:id/problems`, async (request) => {
    const state = text((request.query as Query).state) as FaultState
    return problemsOf(idOf(request), STATES.includes(state) ? state : 'open')
  })
  app.get(`${at}/accounts/:id/problem`, async (request, reply) => found(reply, await problemOf(idOf(request), text((request.query as Query).key)), PROBLEM_GONE))
  app.get(`${at}/accounts/:id/connection`, async (request, reply) => found(reply, await readConnection(idOf(request))))
  app.get(`${at}/accounts/:id/log`, async (request) => ({ rows: await connectionLog(idOf(request), sessionActor(request) ?? null) }))

  app.post(`${at}/problems/state`, async (request, reply) => {
    const { accountId, key, to } = (request.body ?? {}) as Record<string, unknown>
    if (!text(accountId) || !text(key) || !STATES.includes(to as FaultState)) return reply.code(400).send({ error: 'Say which problem, and if it is muted, solved or open.' })
    try { return await setProblemState({ accountId: text(accountId), key: text(key), to: to as FaultState }, sessionActor(request) ?? null) } catch (error) {
      if (error instanceof ProblemGone) return reply.code(404).send({ error: error.message })
      throw error
    }
  })
  app.post(`${at}/problems/fix/look`, async (request, reply) => {
    const { accountId, key } = (request.body ?? {}) as Record<string, unknown>
    return found(reply, await fixLook(text(accountId), text(key)), PROBLEM_GONE)
  })
  app.post(`${at}/problems/fix`, async (request, reply) => {
    const { accountId, key, values, keep } = (request.body ?? {}) as Record<string, unknown>
    const rows = Array.isArray(values) ? values.flatMap((v) => (v && typeof v === 'object' && text((v as { listingId?: unknown }).listingId) && text((v as { value?: unknown }).value) ? [{ listingId: text((v as { listingId: string }).listingId), value: text((v as { value: string }).value) }] : [])) : []
    if (rows.length === 0) return reply.code(400).send({ error: 'Type at least one value.' })
    if (rows.length > 500) return reply.code(400).send({ error: 'At most 500 products at a time.' })
    const answer = await fixSave({ accountId: text(accountId), key: text(key), values: rows, keep: keep === true }, { formulaCascade: false, userId: sessionActor(request), ip: request.ip, logger: request.log, can: permissionCheckerFor(request), readinessAfterResponse: true } as never)
    return found(reply, answer, PROBLEM_GONE)
  })

  app.get(`${at}/activity`, async (request) => listActivity(queryOf(request.query as Query), sessionActor(request) ?? null))
  app.get(`${at}/activity/head`, async () => activityHead())
  app.get(`${at}/activity/export`, async (request, reply) => {
    const { name, csv } = await activityCsv(queryOf(request.query as Query), sessionActor(request) ?? null)
    return reply.header('Content-Type', 'text/csv; charset=utf-8').header('Content-Disposition', `attachment; filename="${name}"`).send(csv)
  })
  app.get(`${at}/activity/:kind/:id`, async (request, reply) => {
    const { kind, id } = request.params as { kind: string; id: string }
    if (!(KINDS as readonly string[]).includes(kind)) return reply.code(400).send({ error: 'A push, a call, an incoming message or a job.' })
    const { can, userId } = await viewerOf(request)
    return found(reply, await activityDetail(kind as Kind, id, { userId, seesRaw: can(F.adminView) }), 'This row is not there any more.')
  })
  app.post(`${at}/send-again/look`, async (request, reply) => {
    const ask = (request.body ?? {}) as SendAgainAsk
    const ids = Array.isArray(ask.ids) ? ask.ids.filter((id): id is string => typeof id === 'string' && id !== '') : undefined
    if (!ids?.length && !ask.filter) return reply.code(400).send({ error: 'Say which changes to send again.' })
    return lookSendAgain(ids?.length ? { ids } : { filter: ask.filter })
  })
}

export default channelDeskRoutes
