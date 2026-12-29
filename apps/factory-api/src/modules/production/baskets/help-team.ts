import { ForbiddenError } from '@nexus/factory-domain/core/errors'
import { holds } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf, type FloorContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { floorOf } from '../scans/access'
import { siteTimeZone, type Reader } from '../scans/store'
import { otherTeamsBasket } from './help-take'
import { teamLook } from './store'

/** "Help this team today" and its way back (./help-take-contract.ts; what it opens: ./helped-team.ts). One line in the log each. */
const ACTION = 'production.baskets.helpTeam'

export async function helpTeam(caller: CommandCaller, bundleId: string, body: { readonly clientEventId: string }, key?: string) {
  const { context, bundle, workOrder, basketTeam, facts } = await otherTeamsBasket(caller, bundleId)
  const team = await caller.withClient((db: Reader) => teamLook(db, basketTeam))
  await said(caller, context, { teamId: basketTeam, day: facts.day, companyId: workOrder.companyId, key: key ?? `${context.deviceId}.${body.clientEventId}`, input: { bundleId: bundle.id, ...body } })
  return { team: team ? { id: team.id, name: team.name } : null }
}

export async function stopHelpingTeam(caller: CommandCaller, body: { readonly clientEventId: string }, key?: string) {
  const context = floorOf(caller)
  if (!holds(actorOf(context), 'floor.work')) throw new ForbiddenError('This is done on a floor device signed in to work.', 'Questo si fa da un dispositivo di reparto, dopo l’accesso.')
  const { day, companyId } = await caller.withClient(async (db: Reader) => ({
    day: businessDate(serverClock.now(), await siteTimeZone(db, context.siteId)),
    companyId: (await db.site.findUniqueOrThrow({ where: { id: context.siteId }, select: { companyId: true } })).companyId,
  }))
  await said(caller, context, { teamId: null, day, companyId, key: key ?? `${context.deviceId}.${body.clientEventId}`, input: body })
  return { team: null }
}

async function said(caller: CommandCaller, context: FloorContext, word: { readonly teamId: string | null; readonly day: string; readonly companyId: string; readonly key: string; readonly input: unknown }): Promise<void> {
  const device = await caller.withClient((db: Reader) => db.device.findUnique({ where: { id: context.deviceId }, select: { currentSessionId: true } }))
  const sessionId = device?.currentSessionId
  if (!sessionId) throw new ForbiddenError('Sign in on this device first.', 'Prima accedi su questo dispositivo.')
  await command(caller, { name: ACTION, idempotencyKey: word.key, input: word.input }, async (tools) => {
    await tools.tx.floorSession.update({ where: { id: sessionId }, data: { helpTeamId: word.teamId, helpDay: new Date(`${word.day}T00:00:00.000Z`), helpSaidAt: tools.now }, select: { id: true } })
    tools.audit({ action: ACTION, recordType: 'FloorSession', recordId: sessionId, companyId: word.companyId, siteId: context.siteId, after: { helpTeamId: word.teamId, day: word.day } })
    return { sessionId }
  })
}
