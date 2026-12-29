import type { FastifyRequest } from 'fastify'
import type { FactoryClient, FactoryDatabase, FactoryScope, FloorSessionEndReason, Prisma } from '@nexus/factory-db'
import { CREW } from '@nexus/factory-domain/auth/floor/crew'
import { floorGrants, type FloorRole } from '@nexus/factory-domain/auth/floor/grants'
import type { DeviceMode } from '@nexus/factory-domain/auth/floor/modes'
import { defaultTiming, idleMinutesOn, sessionState, type FloorTiming } from '@nexus/factory-domain/auth/floor/session'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant } from '@nexus/factory-domain/core/permissions'
import { callerFor, COMMAND_SETTINGS, runCommand, type CommandOutcome, type CommandSpec, type CommandTools, type CommandTx } from '../../../core/command'
import type { FloorContext } from '../../../core/context'
import type { Clock } from '../../../core/time'
import { forgetPhoneAlarms } from './alarm'
import { leaveCrewsOf } from './crew-store'
import { matchesHash, type SiteToken } from './tokens'

/**
 * What the floor routes and the floor authenticator share (plan A1 §3.10 "Floor"). Every read and write a tablet
 * causes runs in the FLOOR scope of the device token's tenant and site (factory_floor_runtime): before an operator is
 * signed in the scope's actor is the device (or the enrolment code), afterwards the worker. Office administrators end
 * floor sessions from the office scope with `endSessions` too.
 */

export interface FloorCore {
  readonly database: FactoryDatabase
  readonly clock: Clock
}

/** The floor scope of a device token or enrolment code, with the device (or code) as the actor. */
export const siteScope = (token: SiteToken): FactoryScope => ({ audience: 'floor', tenantId: token.tenantId, siteId: token.siteId, actorId: token.id })

/** The device of a token, as the floor routes need it. */
export interface FloorDevice {
  readonly id: string
  readonly tenantId: string
  readonly siteId: string
  readonly companyId: string
  readonly stationId: string | null
  readonly name: string
  readonly kind: string
  readonly currentSessionId: string | null
  readonly lastSeenAt: Date | null
  /** B-W2b-52 (MES-181, MES-186): what it is for, the line it shows (LINE, DISPLAY) and the one worker of a PHONE. */
  readonly mode: DeviceMode
  readonly lineId: string | null
  readonly personalWorkerId: string | null
  /** A PHONE's own switch: its person stays signed in until the shift ends (factory-domain auth/floor/session `staysSignedIn`). */
  readonly staySignedIn: boolean
  /** The office said that it stands at the warehouse, so it needs no station. */
  readonly atWarehouse: boolean
}

const DEVICE_SELECT = {
  id: true,
  companyId: true,
  stationId: true,
  name: true,
  kind: true,
  status: true,
  tokenHash: true,
  currentSessionId: true,
  lastSeenAt: true,
  mode: true,
  lineId: true,
  personalWorkerId: true,
  staySignedIn: true,
  atWarehouse: true,
  site: { select: { status: true } },
} as const

/**
 * The live device of a token, read in the token's site: it exists there, is ACTIVE, its token matches (constant time),
 * and its site and tenant are active. Null otherwise (a revoked device, another site's id, a forged secret).
 */
export async function liveDevice(client: FactoryClient | CommandTx, token: SiteToken): Promise<FloorDevice | null> {
  const row = await client.device.findUnique({ where: { id: token.id }, select: DEVICE_SELECT })
  if (!row || row.status !== 'ACTIVE' || !matchesHash(row.tokenHash, token.value) || row.site.status !== 'ACTIVE') return null
  const tenant = await client.tenant.findUnique({ where: { id: token.tenantId }, select: { status: true } })
  if (tenant?.status !== 'ACTIVE') return null
  return {
    id: row.id,
    tenantId: token.tenantId,
    siteId: token.siteId,
    companyId: row.companyId,
    stationId: row.stationId,
    name: row.name,
    kind: row.kind,
    currentSessionId: row.currentSessionId,
    lastSeenAt: row.lastSeenAt,
    mode: row.mode,
    lineId: row.lineId,
    personalWorkerId: row.personalWorkerId,
    staySignedIn: row.staySignedIn,
    atWarehouse: row.atWarehouse,
  }
}

/** The site's floor session times (its FloorSettings row, whose id is the site's id), or the defaults. */
export async function siteTiming(client: FactoryClient | CommandTx, siteId: string): Promise<FloorTiming> {
  const [site, settings] = await Promise.all([
    client.site.findUnique({ where: { id: siteId }, select: { timezone: true } }),
    client.floorSettings.findUnique({ where: { id: siteId }, select: { idleMinutes: true, shiftEnds: true } }),
  ])
  const timeZone = site?.timezone ?? defaultTiming().timeZone
  return settings ? { idleMinutes: settings.idleMinutes, shiftEnds: settings.shiftEnds, timeZone } : defaultTiming(timeZone)
}

/** The same for one device: a person's own phone keeps them signed in until the shift ends; every other device has the site's minutes. */
export async function deviceTiming(client: FactoryClient | CommandTx, device: Pick<FloorDevice, 'siteId' | 'mode' | 'personalWorkerId' | 'staySignedIn'>): Promise<FloorTiming> {
  const timing = await siteTiming(client, device.siteId)
  return { ...timing, idleMinutes: idleMinutesOn(device, timing.idleMinutes) }
}

/** owr-s5-ov-c3b (BLOCKS.md C23): the site's crew size (its FloorSettings row; 4 without one): a team leader adds more with a reason. */
export async function siteCrewSize(client: FactoryClient | CommandTx, siteId: string): Promise<number> {
  const settings = await client.floorSettings.findUnique({ where: { id: siteId }, select: { crewMaxMembers: true } })
  return settings?.crewMaxMembers ?? CREW.maxMembers
}

/** Whether a badge alone signs a worker in at this site (its FloorSettings row; false without one). Owner answer F1. */
export async function badgeOnlySignIn(client: FactoryClient | CommandTx, siteId: string): Promise<boolean> {
  const settings = await client.floorSettings.findUnique({ where: { id: siteId }, select: { badgeOnlySignIn: true } })
  return settings?.badgeOnlySignIn ?? false
}

export const SESSION_SELECT = {
  id: true,
  deviceId: true,
  workerId: true,
  badgeId: true,
  startedAt: true,
  lastSeenAt: true,
  idleExpiresAt: true,
  endsAt: true,
  endedAt: true,
  pinVerifiedAt: true,
} as const

export type FloorSessionRow = Prisma.FloorSessionGetPayload<{ select: typeof SESSION_SELECT }>

/** A live session row: not ended, before its idle and shift end. */
export const isLiveSession = (row: Pick<FloorSessionRow, 'endedAt' | 'idleExpiresAt' | 'endsAt'>, now: Date): boolean => sessionState(row, now) === 'live'

/** The worker's live floor roles (FLOOR audience only), as the grants are built from. */
export async function floorRolesOf(client: FactoryClient | CommandTx, workerId: string): Promise<FloorRole[]> {
  const rows = await client.workerRole.findMany({
    where: { workerId, endedAt: null, role: { audience: 'FLOOR' } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { role: { select: { permissions: true, grains: true } } },
  })
  return rows.map((row) => row.role)
}

/** The grants of a floor session of this worker on this device. */
export async function floorGrantsOf(
  client: FactoryClient | CommandTx,
  worker: { readonly id: string; readonly pinMustChange: boolean },
  device: Pick<FloorDevice, 'companyId' | 'siteId'>,
): Promise<Grant[]> {
  if (worker.pinMustChange) return []
  return floorGrants(await floorRolesOf(client, worker.id), { companyId: device.companyId, siteId: device.siteId })
}

/**
 * Ends the open sessions matching `where` (inside a command: office or floor scope) and frees their devices. Returns
 * the ended sessions' ids. A device whose current session ended no longer has an operator.
 */
export async function endSessions(tx: CommandTx, where: Prisma.FloorSessionWhereInput, reason: FloorSessionEndReason, now: Date): Promise<string[]> {
  // The phone was taken away or its person left (only the office does that): its alarm goes for good, signed in or not.
  if (reason === 'DEVICE_REVOKED' && typeof where.deviceId === 'string') await forgetPhoneAlarms(tx, { deviceId: where.deviceId }, 'OFF', now)
  if (reason === 'WORKER_DEACTIVATED' && typeof where.workerId === 'string') await forgetPhoneAlarms(tx, { workerId: where.workerId }, 'OFF', now)
  const open = await tx.floorSession.findMany({ where: { AND: [where, { endedAt: null }] }, select: { id: true } })
  const ids = open.map((row) => row.id)
  if (ids.length === 0) return []
  await tx.floorSession.updateMany({ where: { id: { in: ids }, endedAt: null }, data: { endedAt: now, endReason: reason } })
  // B-W2b-24: in use since — cleared with the session on every path that ends one (sign-out, idle, revoke, a new sign-in).
  await tx.device.updateMany({ where: { currentSessionId: { in: ids } }, data: { currentSessionId: null, inUseSince: null } })
  // B-W2b-52 (PLT-059): a crew member whose session ended has left the crew; a crew whose last member left ends.
  await leaveCrewsOf(tx, ids, reason, now)
  return ids
}

/** The floor context of a device's request: the device's site, the worker (or the device) as the actor. */
export function floorContext(request: FastifyRequest, device: Pick<FloorDevice, 'tenantId' | 'siteId' | 'id'>, actorId: string, grants: readonly Grant[] = []): FloorContext {
  return { audience: 'floor', tenantId: device.tenantId, siteId: device.siteId, deviceId: device.id, actorId, grants, requestId: String(request.id) }
}

/**
 * command() for the floor's own sign-in bookkeeping, on the core's clock. Floor writes need an Idempotency-Key
 * (core/command.ts: a device resends its queue); these commands are never replays (a sign-in mints a new token, a
 * wrong PIN must count again), so each takes a fresh server key. Their input and result never hold a token or a PIN.
 */
export function floorCommand<Result, State extends string = string, Facts = undefined>(
  core: FloorCore,
  context: FloorContext,
  spec: Omit<CommandSpec<State, Facts>, 'idempotencyKey'>,
  work: (tools: CommandTools) => Promise<Result>,
): Promise<CommandOutcome<Result>> {
  return runCommand(callerFor(core.database, context), { ...spec, idempotencyKey: `floor-auth.${newId()}` }, work, { ...COMMAND_SETTINGS, clock: core.clock })
}
