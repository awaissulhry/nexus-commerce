/**
 * Channels — the routes of the area (`/channels`, `/channels/activity`). Contract: every read answers what the page shows, in
 * the page's words; a refusal is one sentence.
 *
 *   GET  /api/channel-desk/accounts                     the accounts at the left, the channels to connect, the number to solve
 *   GET  /api/channel-desk/accounts/:id                 the six facts, what waits, the red card of an ended sign-in
 *   GET  /api/channel-desk/accounts/:id/problems        ?state=open|muted|solved
 *   GET  /api/channel-desk/accounts/:id/problem?key=    one group with every product
 *   GET  /api/channel-desk/accounts/:id/different       the values that the last comparison found different on the channel
 *   GET  /api/channel-desk/accounts/:id/connection      keys (dates only), account, rights, markets, calls
 *   GET  /api/channel-desk/accounts/:id/log             what happened to the connection
 *   GET  /api/channel-desk/markets/:market              an Amazon market before it goes off or on: what stops; POST { on } does it
 *   POST /api/channel-desk/problems/state               { accountId, key, to: open|muted|solved } → { was }
 *   POST /api/channel-desk/problems/fix/look | /fix     fill in a missing field for all of them
 *   GET  /api/channel-desk/activity                     ?kind&channel&account&state&hours&q&product&listing&problem&page&pageSize
 *   GET  /api/channel-desk/activity/head | /export | /:kind/:id
 *   POST /api/channel-desk/send-again/look              { ids } | { filter } → what goes, where, and what stays behind and why
 *   GET  /api/channel-desk/values                      the fields with a value list and what is missing (Field mapping › Values and sizes)
 *   GET  /api/channel-desk/values/:attribute           one field: our words × the markets
 *   POST /api/channel-desk/values/:attribute/propose   words for the missing cells; nothing is saved
 *   POST /api/channel-desk/values/:attribute           { edits } → { saved, before }; sending `before` back is the Undo
 *   GET  /api/channel-desk/sizes, POST /api/channel-desk/sizes { scale, edits }
 * Sending again, cancelling, reading a message again and running a job stay at their old addresses.
 * Rights: `permissions-manifest.ts` (pages.syncLogs reads, sync.manage presses, listings.edit fills in; a connection, its log and its
 * markets ask settings.integrations.manage, and without it no answer names the day on which a sign-in or a key ends).
 */
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify'
import { FEATURES as F } from '@nexus/shared/permissions'
import { viewerOf } from '../lib/auth/viewer.js'
import { sessionActor } from '../lib/auth/request-permission.js'
import { detailWithoutKeyDates, readAccount, readDesk, withoutKeyDates } from '../services/channel-desk/accounts.js'
import { activityDetail, activityHead, KINDS, listActivity, type ActivityQuery, type Kind } from '../services/channel-desk/activity.js'
import { activityCsv } from '../services/channel-desk/activity-file.js'
import { readDifferent } from '../services/channel-desk/different.js'
import { connectionLog, readConnection } from '../services/channel-desk/connection.js'
import { ProblemGone, rowsOfProblem, setProblemState, type FaultState } from '../services/channel-desk/faults.js'
import { lookAtMarket, MarketRefused, switchMarket } from '../services/channel-desk/markets.js'
import { fixLook, fixSave, problemOf, problemsOf } from '../services/channel-desk/problems.js'
import { lookSendAgain, type SendAgainAsk } from '../services/channel-desk/send-again.js'
import { proposeValues, readField, readSizes, readValues, saveSizes, saveValues, ValuesRefused, type SizeEdit, type ValueEdit } from '../services/channel-desk/values.js'
import { permissionCheckerFor } from './studio-matrix.routes.js'

const STATES: readonly FaultState[] = ['open', 'muted', 'solved']
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const GONE = 'This account is not here any more. Reload the page.'
const PROBLEM_GONE = 'This problem is gone already. Nothing to do.'
const found = <T>(reply: FastifyReply, value: T | null, words = GONE) => value ?? reply.code(404).send({ error: words })

type Query = Record<string, string | undefined>
const queryOf = async (q: Query): Promise<ActivityQuery> => ({
  kind: q.kind, channel: q.channel, account: q.account, state: q.state, q: q.q?.slice(0, 120), product: q.product, listing: q.listing, hours: Number(q.hours) || undefined, page: Number(q.page) || undefined, pageSize: Number(q.pageSize) || undefined,
  // "Open 5": the rows of one problem of one account, as they stand now.
  ids: q.problem && q.account ? await rowsOfProblem(q.account, q.problem) : undefined,
})

const channelDeskRoutes: FastifyPluginAsync = async (app) => {
  const at = '/channel-desk'
  const idOf = (request: FastifyRequest) => (request.params as { id: string }).id
  /** What this person may press: the page shows the other buttons grey with the reason. */
  const mayOf = async (request: FastifyRequest) => {
    const { can } = await viewerOf(request)
    return { send: can(F.syncManage), fix: can(F.listingsEdit), connect: can(F.channelsConnect), manage: can(F.settingsIntegrationsManage), jobs: can(F.jobsManage), history: can(F.auditView), raw: can(F.adminView) }
  }

  app.get(`${at}/accounts`, async (request) => {
    const { view } = await readDesk(), may = await mayOf(request)
    return { ...view, accounts: may.manage ? view.accounts : view.accounts.map(withoutKeyDates), may }
  })
  app.get(`${at}/accounts/:id`, async (request, reply) => {
    const detail = await readAccount(idOf(request))
    return found(reply, detail && !(await mayOf(request)).manage ? detailWithoutKeyDates(detail) : detail)
  })
  app.get(`${at}/accounts/:id/problems`, async (request) => {
    const state = text((request.query as Query).state) as FaultState
    return problemsOf(idOf(request), STATES.includes(state) ? state : 'open')
  })
  app.get(`${at}/accounts/:id/problem`, async (request, reply) => found(reply, await problemOf(idOf(request), text((request.query as Query).key)), PROBLEM_GONE))
  app.get(`${at}/accounts/:id/different`, async (request, reply) => {
    const account = (await readDesk()).view.accounts.find((a) => a.id === idOf(request))
    return found(reply, account ? await readDifferent(account) : null)
  })
  app.get(`${at}/accounts/:id/connection`, async (request, reply) => found(reply, await readConnection(idOf(request))))
  const NO_MARKET = 'This market has no switch here.'
  const marketOf = (request: FastifyRequest) => (request.params as { market: string }).market.toUpperCase()
  app.get(`${at}/markets/:market`, async (request, reply) => found(reply, await lookAtMarket(marketOf(request)), NO_MARKET))
  app.post(`${at}/markets/:market`, async (request, reply) => {
    const { on } = (request.body ?? {}) as Record<string, unknown>
    if (typeof on !== 'boolean') return reply.code(400).send({ error: 'Say if the market goes on or off.' })
    try { return found(reply, await switchMarket(marketOf(request), on, sessionActor(request) ?? null), NO_MARKET) } catch (error) {
      if (error instanceof MarketRefused) return reply.code(409).send({ error: error.message })
      throw error
    }
  })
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

  app.get(`${at}/activity`, async (request) => listActivity(await queryOf(request.query as Query), sessionActor(request) ?? null))
  app.get(`${at}/activity/head`, async () => activityHead())
  app.get(`${at}/activity/export`, async (request, reply) => {
    const { name, csv } = await activityCsv(await queryOf(request.query as Query), sessionActor(request) ?? null)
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

  // ── Field mapping › Values and sizes ──
  const FIELD_GONE = 'This field has no value list any more. Reload the page.'
  const attributeOf = (request: FastifyRequest) => (request.params as { attribute: string }).attribute
  const saved = async (reply: FastifyReply, run: () => Promise<unknown>) => { try { return await run() } catch (error) { if (error instanceof ValuesRefused) return reply.code(400).send({ error: error.message }); throw error } }
  const edits = <T>(request: FastifyRequest): T[] => { const e = (request.body as { edits?: unknown } | undefined)?.edits; return Array.isArray(e) ? e.filter((one) => one && typeof one === 'object') as T[] : [] }
  app.get(`${at}/values`, async () => readValues())
  app.get(`${at}/values/:attribute`, async (request, reply) => found(reply, await readField(attributeOf(request)), FIELD_GONE))
  app.post(`${at}/values/:attribute/propose`, async (request, reply) => found(reply, await proposeValues(attributeOf(request)), FIELD_GONE))
  app.post(`${at}/values/:attribute`, async (request, reply) => saved(reply, () => saveValues(attributeOf(request), edits<ValueEdit>(request), sessionActor(request) ?? null)))
  app.get(`${at}/sizes`, async () => ({ scales: await readSizes() }))
  app.post(`${at}/sizes`, async (request, reply) => saved(reply, () => saveSizes(text((request.body as { scale?: unknown })?.scale), edits<SizeEdit>(request), sessionActor(request) ?? null)))
}

export default channelDeskRoutes
