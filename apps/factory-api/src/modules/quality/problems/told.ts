import { ConflictError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { scopeWhere } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { workerNames } from '../../production/scans/store'
import { officeOf } from '../ncr/ncr'
import { CALLS_ANSWER, CALLS_VIEW, mayAt } from './access'

/**
 * What the floor tells the office (production/floornotes/suggestions.ts: an idea, something wrong, a thanks; words or a voice note), read
 * by who reads the calls of the site (production.calls.view) and put away by who answers them (production.calls.answer).
 *
 * The name stands here only because the worker sent it with their name (the floor keeps no worker, employee or tablet on one sent without,
 * and refuses a name where the site names nobody). Nothing says who has not told anything, and nobody is counted. A suggestion is
 * append-only and the office's role may only read it: "read, put away" and its way back are audit rows of the suggestion.
 */

const RECORD = 'FloorSuggestion'
export const PUT_AWAY = 'quality.toldPutAway' as const
export const BROUGHT_BACK = 'quality.toldBroughtBack' as const
const DAYS = 90
const SHOWN = 200

export async function listTold(caller: CommandCaller, query: { readonly siteId?: string | undefined }) {
  const context = officeOf(caller)
  const now = Date.now()
  return caller.withClient(async (client) => {
    const where = scopeWhere(actorOf(context), CALLS_VIEW, { company: 'companyId', site: 'siteId' }) as Record<string, unknown>
    const rows = await client.floorSuggestion.findMany({
      where: { AND: [where, { createdAt: { gte: new Date(now - DAYS * 86_400_000) } }, query.siteId ? { siteId: query.siteId } : {}] },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: SHOWN + 1,
      select: { id: true, companyId: true, siteId: true, kind: true, words: true, voiceFileId: true, workerId: true, createdAt: true },
    })
    const shown = rows.slice(0, SHOWN)
    const names = await workerNames(client as never, shown.map((row) => row.workerId))
    const marks = new Map<string, { away: boolean; at: Date; by: string | null }>()
    for (const mark of await client.auditLog.findMany({ where: { recordType: RECORD, recordId: { in: shown.map((row) => row.id) }, action: { in: [PUT_AWAY, BROUGHT_BACK] } }, orderBy: [{ at: 'asc' }, { id: 'asc' }], select: { recordId: true, action: true, at: true, actorId: true } }))
      marks.set(mark.recordId, { away: mark.action === PUT_AWAY, at: mark.at, by: mark.actorId })
    const people = new Map((await client.user.findMany({ where: { id: { in: [...marks.values()].flatMap((mark) => (mark.by ? [mark.by] : [])) } }, select: { id: true, displayName: true } })).map((row) => [row.id, row.displayName]))
    return {
      told: shown.map((row) => {
        const mark = marks.get(row.id)
        return {
          id: row.id,
          siteId: row.siteId,
          kind: row.kind,
          words: row.words,
          voiceFileId: row.voiceFileId,
          at: toUtcIso(row.createdAt),
          name: row.workerId ? (names.get(row.workerId) ?? null) : null,
          away: mark?.away ? { at: toUtcIso(mark.at), by: mark.by ? (people.get(mark.by) ?? null) : null } : null,
          mayPutAway: mayAt(context, row)(CALLS_ANSWER),
        }
      }),
      more: rows.length > SHOWN,
    }
  })
}

/** POST /quality/problems/told/:toldId/put-away | bring-back. */
export async function markTold(caller: CommandCaller, toldId: string, away: boolean, key?: string) {
  const context = officeOf(caller)
  const row = isUuid(toldId) ? await caller.withClient((client) => client.floorSuggestion.findUnique({ where: { id: toldId }, select: { id: true, companyId: true, siteId: true } })) : null
  if (!row || !mayAt(context, row)(CALLS_ANSWER)) throw new NotFoundError('Not found.', 'Non si trova.')
  const { result } = await command(caller, { name: away ? PUT_AWAY : BROUGHT_BACK, idempotencyKey: key, input: { toldId } }, async (tools) => {
    await tools.tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`factory.told|${row.id}`}, 0))::text`
    const last = await tools.tx.auditLog.findFirst({ where: { recordType: RECORD, recordId: row.id, action: { in: [PUT_AWAY, BROUGHT_BACK] } }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { action: true } })
    if ((last?.action === PUT_AWAY) === away) throw new ConflictError(away ? 'Somebody put this away already.' : 'This stands in the list already.', away ? 'Qualcuno l’ha già messo via.' : 'È già nell’elenco.')
    tools.audit({ action: away ? PUT_AWAY : BROUGHT_BACK, recordType: RECORD, recordId: row.id, companyId: row.companyId, siteId: row.siteId, after: { away } })
    return { toldId: row.id, away }
  })
  return result
}
