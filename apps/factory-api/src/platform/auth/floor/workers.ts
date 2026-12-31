import type { FastifyRequest } from 'fastify'
import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { badgeCodeHash, badgeHint, newBadgeCode, printedBadgeCode } from '@nexus/factory-domain/auth/floor/badge'
import { signsOnFloor } from '@nexus/factory-domain/auth/floor/first-pin'
import { hashPin, isPinLocked, randomPin, type PinContext } from '@nexus/factory-domain/auth/floor/pin'
import { badgeStatus, workerStatus } from '@nexus/factory-domain/auth/floor/status'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { inWords, ConflictError, ForbiddenError, InvalidStateError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { PEOPLE_EMPLOYEES_MANAGE } from '@nexus/factory-domain/people/employees/permissions'
import { namesFromDisplayName } from '@nexus/factory-domain/people/employees/rules'
import { newId } from '@nexus/factory-domain/core/ids'
import { can, scopeWhere, type Permission } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { idempotencyKeyFrom, type CommandTools, type CommandTx } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { recordOfWorkerInCommand } from '../../../modules/people/employees/writes'
import { languageOnForWorker } from '../../admin/org/floor-languages'
import { requireStepUp } from '../office/account'
import type { OfficeAuth } from '../sessions/office-auth'
import type { CreateWorkerBody, EditWorkerBody, RevokeBadgeBody, WorkerStatusBody, WorkerView } from './contract'
import { activeSite, assertReaches, officeContextOf } from './registry'
import { endSessions, floorRolesOf } from './store'
import { markSaidAlone, ownerAlone } from '../../approvals/alone'
import { sameName } from '@nexus/factory-domain/approvals/alone'

/**
 * The Office's floor workers (plan A1 §2.3, §3.10; features PLT-018, PLT-019, PLT-058; GDPR art. 5(1)(c), Statuto dei
 * Lavoratori art. 4). A worker is what the work needs and nothing more: a name, a language, an optional employee number,
 * a site, a status, a badge, a PIN hash, optionally the office user they also are. Every route is scoped by record (the
 * worker's company and site); every write is one office command with its audit row (never a secret in it).
 *
 *   workers      add (no PIN yet: a PIN reset gives the first), edit name, language, employee number, office link
 *                (version); the language comes on for the site when its letter to the workers has it (the answer says so); deactivate (every sign-in ends) and reactivate.
 *   floor roles  the set of FLOOR roles a worker holds (WorkerRole): removed ones end, new ones start.
 *   badges       a new badge (128-bit code, shown once for printing) revokes the worker's older ones, is a new PIN and
 *                ends every sign-in of the worker; a lost or revoked badge ends its sign-ins at once.
 *   PIN reset    a random policy-valid PIN, shown once; the worker must choose their own at the next sign-in (they hold
 *                nothing until then), the lock is cleared, their sign-ins end.
 * Separation of duties: nobody links a worker to themselves, or manages the roles, badges or PIN of the worker linked
 * to themselves; another administrator does it (only an Owner who is alone does it themselves, while their company has switched that on). Floor roles (workers.roles, also at creation) and credentials
 * (workers.credentials) are access changes: they need a fresh step-up (A1 §3.10), checked after the record and its
 * scope, before the command.
 */

const WORKERS_VIEW: Permission = 'workers.view'
const WORKERS_MANAGE: Permission = 'workers.manage'
const WORKERS_ROLES: Permission = 'workers.roles'
const WORKERS_CREDENTIALS: Permission = 'workers.credentials'

const isUniqueViolation = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === 'P2002'
const duplicateCode = () => new ConflictError('Another worker of the tenant has this employee number.', 'Un’altra persona ha già questa matricola.')

const WORKER_VIEW_SELECT = {
  id: true,
  companyId: true,
  siteId: true,
  displayName: true,
  locale: true,
  employeeCode: true,
  userId: true,
  status: true,
  pinHash: true,
  pinMustChange: true,
  pinLockedUntil: true,
  version: true,
  badges: { where: { status: 'ACTIVE' }, orderBy: { issuedAt: 'desc' }, take: 1, select: { id: true, hint: true, issuedAt: true } },
  roles: { where: { endedAt: null }, orderBy: { createdAt: 'asc' }, select: { id: true, roleId: true, role: { select: { key: true, name: true } } } },
} as const satisfies Prisma.WorkerSelect

type WorkerRow = Prisma.WorkerGetPayload<{ select: typeof WORKER_VIEW_SELECT }>

function workerViewOf(row: WorkerRow, now: Date): WorkerView {
  const badge = row.badges[0]
  return {
    id: row.id,
    siteId: row.siteId,
    displayName: row.displayName,
    locale: row.locale,
    employeeCode: row.employeeCode,
    userId: row.userId,
    status: row.status,
    hasPin: row.pinHash !== null,
    pinMustChange: row.pinMustChange,
    locked: isPinLocked(row, now),
    badge: badge ? { id: badge.id, hint: badge.hint, issuedAt: toUtcIso(badge.issuedAt) } : null,
    roles: row.roles.map((entry) => ({ workerRoleId: entry.id, roleId: entry.roleId, key: entry.role.key, name: entry.role.name })),
    version: row.version,
  }
}

async function workerRow(client: FactoryClient | CommandTx, workerId: string): Promise<WorkerRow> {
  const row = await client.worker.findUnique({ where: { id: workerId }, select: WORKER_VIEW_SELECT })
  if (!row) throw new NotFoundError('Worker not found.')
  return row
}

/** The worker, if the office person may do `permission` on them (404 / 403 otherwise). */
async function reachableWorker(request: FastifyRequest, workerId: string, permission: Permission): Promise<WorkerRow> {
  const row = await request.withClient((client) => workerRow(client, workerId))
  assertReaches(officeContextOf(request), permission, row)
  return row
}

type OwnWorker = { readonly userId: string | null; readonly companyId: string }
const YOURSELF = ['This worker is you: ask another administrator to manage your floor roles, badge or PIN.', 'Questa persona sei tu: chiedi a un altro amministratore di gestire i tuoi ruoli di reparto, il badge o il PIN.'] as const

/**
 * Nobody manages the roles, the badge or the PIN of the worker who is themselves: another administrator does. Only an Owner who is alone may, in a
 * company that switched it on, while nobody else holds the right (platform/approvals/alone). True: that is this case, and the history says so.
 */
async function ownWorker(db: FactoryClient | CommandTx, context: OfficeContext, worker: OwnWorker, permission: Permission): Promise<boolean> {
  if (worker.userId === null || worker.userId !== context.actorId) return false
  if (await ownerAlone(db, context, worker.companyId, permission)) return true
  throw new ForbiddenError(...YOURSELF)
}
/** The same, asked again behind the command's own reads; a yes said alone is marked for the second person who comes. */
async function ownWorkerInCommand(tx: CommandTx, context: OfficeContext, worker: OwnWorker, permission: Permission): Promise<{ readonly alone?: true }> {
  if (!(await ownWorker(tx, context, worker, permission))) return {}
  await markSaidAlone(tx, worker.companyId, context.actorId)
  return { alone: true }
}

/** The floor roles of these ids, checked: FLOOR roles of the tenant, not retired (400 otherwise). */
export async function floorRoles(tx: CommandTx, roleIds: readonly string[]) {
  const unique = [...new Set(roleIds)]
  const roles = await tx.role.findMany({ where: { id: { in: unique } }, select: { id: true, key: true, system: true, audience: true, permissions: true } })
  const problems = unique.flatMap((roleId, index) => {
    const role = roles.find((entry) => entry.id === roleId)
    if (!role) return [{ path: `roleIds/${index}`, ...inWords('No role of the tenant has this id.', 'Nessun ruolo ha questo id.') }]
    if (role.audience !== 'FLOOR') return [{ path: `roleIds/${index}`, ...inWords('An office role is given to people (Office → Users), not to floor workers.', 'Un ruolo d’ufficio si dà agli utenti (Ufficio → Utenti), non a chi lavora in reparto.') }]
    if (role.system && templateOf(role.key)?.audience !== 'floor') return [{ path: `roleIds/${index}`, ...inWords('This floor role was retired; it gives nothing.', 'Questo ruolo di reparto è stato ritirato: non dà più nulla.') }]
    return []
  })
  if (problems.length > 0) throw new ValidationError('The floor roles are not valid.', problems, 'I ruoli di reparto non sono validi.')
  return roles
}

const APART_YOURSELF = ['This worker is you: ask another administrator to take them apart from your own sign-in.', 'Questa persona sei tu: chiedi a un altro amministratore di separarla dal tuo accesso.'] as const
const LINK_YOURSELF = ['You cannot link a floor worker to yourself: ask another administrator.', 'Non puoi collegare una persona di reparto a te: chiedi a un altro amministratore.'] as const
const JOIN_ASKS_WORKERS = [
  'This login and this worker of the floor would be one person from now on: who may change the workers of the floor joins them.',
  'Da ora questo accesso e questo operatore sarebbero la stessa persona: li unisce chi può modificare gli operatori di reparto.',
] as const
/** `companyId`: of a worker being made; an Owner who is alone makes the one who is themselves (platform/approvals/alone). Left out: never. */
async function checkUser(client: FactoryClient | CommandTx, context: OfficeContext, userId: string, companyId: string | null = null): Promise<void> {
  if (userId === context.actorId && !(companyId !== null && (await ownerAlone(client, context, companyId, WORKERS_MANAGE)))) throw new ForbiddenError(...LINK_YOURSELF)
  const user = await client.user.findUnique({ where: { id: userId }, select: { status: true } })
  if (!user || user.status === 'DEACTIVATED') throw new ValidationError('No current user of the tenant has this id.', [{ path: 'userId', ...inWords('Expected a user of the tenant.', 'Serve un utente dell’azienda.') }], 'Nessun utente attivo ha questo id.')
}

/** B-W2b-26: the account a linked worker names agrees with its employee record's (when the record names one). */
async function checkEmployeeAccount(tx: CommandTx, workerId: string, userId: string): Promise<void> {
  const worker = await tx.worker.findUnique({ where: { id: workerId }, select: { employee: { select: { userId: true } } } })
  const recordAccount = worker?.employee?.userId ?? null
  if (recordAccount !== null && recordAccount !== userId) {
    throw new ConflictError("This worker's employee record names another office account: one person has one account (change it on the employee record in People first).", 'La scheda di questa persona indica un altro account d’ufficio: una persona ha un solo account (prima cambialo nella sua scheda, in Persone).')
  }
}

export async function listWorkers(auth: OfficeAuth, request: FastifyRequest, query: { siteId?: string | undefined }) {
  const context = officeContextOf(request)
  const scope = scopeWhere(actorOf(context), WORKERS_VIEW, { company: 'companyId', site: 'siteId' }) as Prisma.WorkerWhereInput
  const rows = await request.withClient((client) =>
    client.worker.findMany({
      where: { AND: [scope, query.siteId ? { siteId: query.siteId } : {}] },
      orderBy: [{ siteId: 'asc' }, { displayName: 'asc' }, { id: 'asc' }],
      take: 1000,
      select: WORKER_VIEW_SELECT,
    }),
  )
  const now = auth.clock.now()
  return { workers: rows.map((row) => workerViewOf(row, now)) }
}

type WriteTools = Pick<CommandTools, 'tx' | 'now' | 'audit'>

export interface NewWorker {
  readonly id: string
  readonly companyId: string
  readonly siteId: string
  readonly displayName: string
  readonly locale: string
  readonly employeeCode: string | null
  readonly userId: string | null
  /** The staff record of the person, when they have one already. */
  readonly employeeId: string | null
}

/** Inserts one worker with their floor roles inside a command (the caller checked the rights, the site and the roles). No PIN yet. */
export async function addWorkerInCommand({ tx, now, audit }: WriteTools, actorId: string, worker: NewWorker, roles: readonly { readonly id: string; readonly key: string }[], said: { readonly alone?: true } = {}): Promise<void> {
  const { id, companyId, siteId, employeeId, ...data } = worker
  await tx.worker.create({ data: { id, companyId, siteId, ...data, employeeId, createdAt: now, createdById: actorId }, select: { id: true } })
  for (const role of roles) {
    await tx.workerRole.create({ data: { id: newId(), siteId, workerId: id, roleId: role.id, grantedById: actorId, createdAt: now }, select: { id: true } })
  }
  audit({ recordType: 'Worker', recordId: id, companyId, siteId, after: { ...data, ...(employeeId ? { employeeId } : {}), roles: roles.map((role) => role.key).sort(), ...said } })
}

export async function createWorker(auth: OfficeAuth, request: FastifyRequest, body: CreateWorkerBody) {
  const context = officeContextOf(request)
  const site = await request.withClient((client) => activeSite(client, body.siteId))
  assertReaches(context, WORKERS_MANAGE, { companyId: site.companyId, siteId: site.id })
  if ((body.roleIds ?? []).length > 0) {
    assertReaches(context, WORKERS_ROLES, { companyId: site.companyId, siteId: site.id })
    requireStepUp(auth, request)
  }
  const workerId = newId()
  const data = { displayName: body.displayName, locale: body.locale ?? 'it', employeeCode: body.employeeCode ?? null, userId: body.userId ?? null }
  const self = data.userId === context.actorId
  // Their own worker, and the roles of it: each is a right of its own, and nobody else holds it now.
  const selfAsks = async (client: FactoryClient | CommandTx) => {
    await checkUser(client, context, context.actorId, site.companyId)
    if ((body.roleIds ?? []).length > 0) await ownWorker(client, context, { userId: context.actorId, companyId: site.companyId }, WORKERS_ROLES)
  }
  if (self) {
    await request.withClient(selfAsks)
    requireStepUp(auth, request)
  }
  try {
    const { result } = await auth.command(context, { name: 'workers.create', idempotencyKey: idempotencyKeyFrom(request), input: body }, async (tools) => {
      const { tx, now, audit } = tools
      if (self) await selfAsks(tx)
      else if (data.userId) await checkUser(tx, context, data.userId, site.companyId)
      if (self) await markSaidAlone(tx, site.companyId, context.actorId)
      const roles = await floorRoles(tx, body.roleIds ?? [])
      await addWorkerInCommand({ tx, now, audit }, context.actorId, { id: workerId, companyId: site.companyId, siteId: site.id, ...data, employeeId: null }, roles, self ? { alone: true } : {})
      // One person, one row: whoever may keep staff records makes this one in the same act (a name of one word waits: a record has two).
      const keeps = can(actorOf(context), PEOPLE_EMPLOYEES_MANAGE, { companyId: site.companyId, siteId: site.id })
      const read = keeps ? namesFromDisplayName(data.displayName) : null
      // Somebody of this name stands in the register without a floor sign-in: most likely the same person, so no second record; the list of
      // everybody offers to join the two.
      const same = (text: string) => ({ equals: text, mode: 'insensitive' as const })
      const twin = read && (await tx.employee.findFirst({ where: { companyId: site.companyId, status: 'ACTIVE', firstName: same(read.firstName), lastName: same(read.lastName), workers: { none: {} } }, select: { id: true, firstName: true, lastName: true } }))
      if (read && !twin) await recordOfWorkerInCommand(tools, { workerId })
      const language = await languageOnForWorker({ tx, audit }, site, data.locale)
      // Said in the answer: until somebody joins the two, "Leaves…" on that record does not stop this badge.
      return { ...workerViewOf(await workerRow(tx, workerId), now), language, sameName: twin ? { employeeId: twin.id, name: `${twin.firstName} ${twin.lastName}` } : null }
    })
    return result
  } catch (error) {
    if (isUniqueViolation(error)) throw duplicateCode()
    throw error
  }
}

export async function editWorker(auth: OfficeAuth, request: FastifyRequest, workerId: string, body: EditWorkerBody) {
  const context = officeContextOf(request)
  const before = await reachableWorker(request, workerId, WORKERS_MANAGE)
  const changes = {
    ...(body.displayName !== undefined ? { displayName: body.displayName } : {}),
    ...(body.locale !== undefined ? { locale: body.locale } : {}),
    ...(body.employeeCode !== undefined ? { employeeCode: body.employeeCode } : {}),
    ...(body.userId !== undefined ? { userId: body.userId } : {}),
  }
  // One person in the program stays one person until somebody else says otherwise: who made a garment would else check it under the other name.
  if (changes.userId !== undefined && before.userId === context.actorId && changes.userId !== before.userId) throw new ForbiddenError(...APART_YOURSELF)
  try {
    const { result } = await auth.command(context, { name: 'workers.edit', input: body, record: { type: 'Worker', id: workerId, expectedVersion: body.version } }, async ({ tx, now, audit }) => {
      if (changes.userId) await checkUser(tx, context, changes.userId)
      // B-W2b-26: a worker linked to an employee record names that record's office account (one person, one account);
      // answered here in words, before the database refuses it at the commit.
      if (changes.userId) await checkEmployeeAccount(tx, workerId, changes.userId)
      await tx.worker.updateMany({ where: { id: workerId }, data: changes })
      const previous = Object.fromEntries(Object.keys(changes).map((key) => [key, before[key as keyof typeof changes]]))
      audit({ recordType: 'Worker', recordId: workerId, companyId: before.companyId, siteId: before.siteId, before: previous, after: changes })
      const language = changes.locale !== undefined && changes.locale !== before.locale && before.status === 'ACTIVE' ? await languageOnForWorker({ tx, audit }, { id: before.siteId, companyId: before.companyId }, changes.locale) : null
      return { ...workerViewOf(await workerRow(tx, workerId), now), language }
    })
    return result
  } catch (error) {
    if (isUniqueViolation(error)) throw duplicateCode()
    throw error
  }
}

export async function setWorkerStatus(auth: OfficeAuth, request: FastifyRequest, workerId: string, to: 'ACTIVE' | 'INACTIVE', body: WorkerStatusBody) {
  const context = officeContextOf(request)
  const before = await reachableWorker(request, workerId, WORKERS_MANAGE)
  const name = to === 'INACTIVE' ? 'workers.deactivate' : 'workers.reactivate'
  const { result } = await auth.command(
    context,
    { name, input: body, record: { type: 'Worker', id: workerId, ...(body.version ? { expectedVersion: body.version } : {}), transition: { machine: workerStatus, to } } },
    async ({ tx, now, audit }) => {
      const ended = to === 'INACTIVE' ? await endSessions(tx, { workerId }, 'WORKER_DEACTIVATED', now) : []
      audit({
        recordType: 'Worker',
        recordId: workerId,
        companyId: before.companyId,
        siteId: before.siteId,
        before: { status: before.status },
        after: { status: to, sessionsEnded: ended.length },
        ...(body.reason ? { reason: body.reason } : {}),
      })
      // Their language may have been taken off the site while they were away.
      if (to === 'ACTIVE') await languageOnForWorker({ tx, audit }, { id: before.siteId, companyId: before.companyId }, before.locale)
      return workerViewOf(await workerRow(tx, workerId), now)
    },
  )
  return result
}

/**
 * The floor roles of a worker. Who STARTS to sign with the PIN (factory-domain auth/floor/first-pin) and did not before gets a new PIN with it:
 * the one they have may have been chosen with a badge alone, by whoever held the badge. The old PIN stops, every sign-in ends, and the answer
 * tells the new one once, to who may also keep PINs (workers.credentials); for anybody else the worker stands without a PIN until the office
 * tells one.
 */
export async function setWorkerRoles(auth: OfficeAuth, request: FastifyRequest, workerId: string, roleIds: readonly string[]) {
  const context = officeContextOf(request)
  const before = await reachableWorker(request, workerId, WORKERS_ROLES)
  await request.withClient((client) => ownWorker(client, context, before, WORKERS_ROLES))
  requireStepUp(auth, request)
  const tells = can(actorOf(context), WORKERS_CREDENTIALS, before)
  // Minted and hashed before the command, like every told PIN; one that is not needed is thrown away.
  const told = tells ? await tellPinOf(auth)({ employeeCode: before.employeeCode }) : null
  const { result } = await auth.command(context, { name: 'workers.setRoles', input: { roleIds: [...new Set(roleIds)].sort() }, record: { type: 'Worker', id: workerId } }, async ({ tx, now, audit }) => {
    // The first PIN of the same moment waits here, or this waits for it: never a PIN chosen by badge alone under a role that signs.
    await tx.$queryRaw`SELECT 1 FROM "Worker" WHERE "id" = ${workerId}::uuid FOR UPDATE`
    const own = await ownWorkerInCommand(tx, context, before, WORKERS_ROLES)
    const wanted = await floorRoles(tx, roleIds)
    const live = await tx.workerRole.findMany({ where: { workerId, endedAt: null }, select: { id: true, roleId: true, role: { select: { key: true, permissions: true } } } })
    const ending = live.filter((entry) => !wanted.some((role) => role.id === entry.roleId))
    const adding = wanted.filter((role) => !live.some((entry) => entry.roleId === role.id))
    const starts = signsOnFloor(wanted) && !signsOnFloor(live.map((entry) => entry.role))
    if (ending.length > 0) await tx.workerRole.updateMany({ where: { id: { in: ending.map((entry) => entry.id) }, endedAt: null }, data: { endedAt: now, endedById: context.actorId } })
    for (const role of adding) {
      await tx.workerRole.create({ data: { id: newId(), siteId: before.siteId, workerId, roleId: role.id, grantedById: context.actorId, createdAt: now }, select: { id: true } })
    }
    const ended = starts ? await endSessions(tx, { workerId }, 'PIN_RESET', now) : []
    if (starts) await tx.worker.updateMany({ where: { id: workerId }, data: { pinHash: told?.hash ?? null, pinMustChange: told !== null, pinChangedAt: now, failedPinAttempts: 0, pinLockedUntil: null } })
    audit({
      recordType: 'Worker',
      recordId: workerId,
      companyId: before.companyId,
      siteId: before.siteId,
      before: { roles: live.map((entry) => entry.role.key).sort() },
      after: {
        roles: wanted.map((role) => role.key).sort(),
        added: adding.map((role) => role.key).sort(),
        ended: ending.map((entry) => entry.role.key).sort(),
        ...(starts ? { newPin: told ? 'told' : 'none', sessionsEnded: ended.length } : {}),
        ...own,
      },
    })
    return { worker: workerViewOf(await workerRow(tx, workerId), now), starts }
  })
  return { ...result.worker, startsToSign: result.starts, pin: result.starts ? (told?.pin ?? null) : null }
}

/** A PIN the office tells a worker, minted and hashed before the command: only its hash enters one, never an input, a result or an audit row. */
export interface ToldPin {
  readonly pin: string
  readonly hash: string
}
export type TellPin = (worker: PinContext) => Promise<ToldPin>
export const tellPinOf =
  (auth: Pick<OfficeAuth, 'pins'>): TellPin =>
  async (worker) => {
    const pin = randomPin(worker)
    return { pin, hash: await hashPin(pin, auth.pins) }
  }

/**
 * A new badge for a worker inside a command. It is always a new PIN too, and EVERY sign-in of the worker ends, not only those made with
 * the older badges: whoever took the first PIN with a paper that was not theirs is out, also by name. The worker chooses the next PIN with
 * the new badge; a worker whose role signs with the PIN (factory-domain auth/floor/first-pin) gets the one told (`told`), to be changed at
 * once. `code` was minted before the command and only its hash and hint are kept: neither the result nor the audit row holds it.
 */
export async function issueBadgeInCommand(
  { tx, now, audit }: WriteTools,
  actorId: string,
  worker: { readonly id: string; readonly companyId: string; readonly siteId: string },
  badgeId: string,
  code: string,
  told: ToldPin | null,
  /** It is one's own badge, given while alone (ownWorkerInCommand). */
  said: { readonly alone?: true } = {},
) {
  const signs = signsOnFloor(await floorRolesOf(tx, worker.id))
  if (signs && !told) throw new ConflictError('The floor role of this worker changed a moment ago: press again.', 'Il ruolo di reparto di questa persona è cambiato poco fa: premi di nuovo.')
  const older = await tx.badge.findMany({ where: { workerId: worker.id, status: 'ACTIVE' }, select: { id: true } })
  const olderIds = older.map((badge) => badge.id)
  const ended = await endSessions(tx, { workerId: worker.id }, 'BADGE_REVOKED', now)
  if (olderIds.length > 0) {
    await tx.badge.updateMany({ where: { id: { in: olderIds }, status: 'ACTIVE' }, data: { status: 'REVOKED', revokedAt: now, revokedById: actorId, version: { increment: 1 } } })
  }
  await tx.worker.updateMany({ where: { id: worker.id }, data: { pinHash: signs ? told!.hash : null, pinMustChange: signs, pinChangedAt: now, failedPinAttempts: 0, pinLockedUntil: null } })
  const hint = badgeHint(code)
  await tx.badge.create({ data: { id: badgeId, siteId: worker.siteId, workerId: worker.id, codeHash: badgeCodeHash(code), hint, issuedAt: now, issuedById: actorId, createdAt: now }, select: { id: true } })
  audit({ recordType: 'Badge', recordId: badgeId, companyId: worker.companyId, siteId: worker.siteId, after: { workerId: worker.id, ...said, hint, revokedBadges: olderIds, sessionsEnded: ended.length, newPin: signs ? 'told' : 'chosen with the badge' } })
  return { id: badgeId, hint, issuedAt: toUtcIso(now), signs }
}

export async function issueBadge(auth: OfficeAuth, request: FastifyRequest, workerId: string) {
  const context = officeContextOf(request)
  const before = await reachableWorker(request, workerId, WORKERS_CREDENTIALS)
  await request.withClient((client) => ownWorker(client, context, before, WORKERS_CREDENTIALS))
  if (before.status !== 'ACTIVE') throw new InvalidStateError('An inactive worker gets no badge; reactivate them first.', 'Una persona non attiva non riceve un badge: prima riattivala.')
  requireStepUp(auth, request)
  // Minted before the command: only its hash and hint enter it, never its result or its audit row.
  const code = newBadgeCode()
  const badgeId = newId()
  const told = signsOnFloor(await request.withClient((client) => floorRolesOf(client, workerId))) ? await tellPinOf(auth)({ employeeCode: before.employeeCode }) : null
  const spec = { name: 'workers.issueBadge' as const, idempotencyKey: idempotencyKeyFrom(request), input: null, record: { type: 'Worker' as const, id: workerId } }
  const { result, replayed } = await auth.command(context, spec, async ({ tx, now, audit }) => {
    const own = await ownWorkerInCommand(tx, context, before, WORKERS_CREDENTIALS)
    return issueBadgeInCommand({ tx, now, audit }, context.actorId, { id: workerId, companyId: before.companyId, siteId: before.siteId }, badgeId, code, told, own)
  })
  const { signs, ...badge } = result
  // A repeat answers from its receipt: the first badge, and no code and no PIN (they were never stored; issue a new badge).
  return { badge, code: replayed ? null : code, printed: replayed ? null : printedBadgeCode(code), signs, pin: replayed || !signs ? null : told!.pin }
}

export async function revokeBadge(auth: OfficeAuth, request: FastifyRequest, badgeId: string, body: RevokeBadgeBody) {
  const context = officeContextOf(request)
  const badge = await request.withClient((client) =>
    client.badge.findUnique({ where: { id: badgeId }, select: { id: true, workerId: true, status: true, worker: { select: { companyId: true, siteId: true, userId: true } } } }),
  )
  if (!badge) throw new NotFoundError('Badge not found.', 'Badge non trovato.')
  assertReaches(context, WORKERS_CREDENTIALS, badge.worker)
  await request.withClient((client) => ownWorker(client, context, badge.worker, WORKERS_CREDENTIALS))
  requireStepUp(auth, request)
  const to = body.status ?? 'REVOKED'
  const { result } = await auth.command(
    context,
    { name: 'workers.revokeBadge', input: { status: to }, record: { type: 'Badge', id: badgeId, transition: { machine: badgeStatus, to } } },
    async ({ tx, now, audit }) => {
      const own = await ownWorkerInCommand(tx, context, badge.worker, WORKERS_CREDENTIALS)
      // The PIN goes with the badge and every sign-in ends, also one made by name: whoever found the badge may have seen the PIN too.
      const ended = await endSessions(tx, { workerId: badge.workerId }, 'BADGE_REVOKED', now)
      await tx.badge.updateMany({ where: { id: badgeId }, data: { revokedAt: now, revokedById: context.actorId } })
      await tx.worker.updateMany({ where: { id: badge.workerId }, data: { pinHash: null, pinMustChange: false, pinChangedAt: now, failedPinAttempts: 0, pinLockedUntil: null } })
      audit({ recordType: 'Badge', recordId: badgeId, companyId: badge.worker.companyId, siteId: badge.worker.siteId, before: { status: badge.status }, after: { status: to, sessionsEnded: ended.length, ...own } })
      return { id: badgeId, workerId: badge.workerId, status: to, revokedAt: toUtcIso(now) }
    },
  )
  return result
}

export async function resetPin(auth: OfficeAuth, request: FastifyRequest, workerId: string, stopBadge = false) {
  const context = officeContextOf(request)
  const before = await reachableWorker(request, workerId, WORKERS_CREDENTIALS)
  await request.withClient((client) => ownWorker(client, context, before, WORKERS_CREDENTIALS))
  requireStepUp(auth, request)
  // Minted (and hashed) before the command: only the hash enters it, never its result or its audit row.
  const { pin, hash: pinHash } = await tellPinOf(auth)({ employeeCode: before.employeeCode })
  const spec = { name: 'workers.resetPin' as const, idempotencyKey: idempotencyKeyFrom(request), input: stopBadge ? { stopBadge } : null, record: { type: 'Worker' as const, id: workerId } }
  const { replayed } = await auth.command(context, spec, async ({ tx, now, audit }) => {
    const own = await ownWorkerInCommand(tx, context, before, WORKERS_CREDENTIALS)
    const ended = await endSessions(tx, { workerId }, 'PIN_RESET', now)
    await tx.worker.updateMany({ where: { id: workerId }, data: { pinHash, pinMustChange: true, pinChangedAt: now, failedPinAttempts: 0, pinLockedUntil: null } })
    const stopped = stopBadge ? await tx.badge.updateMany({ where: { workerId, status: 'ACTIVE' }, data: { status: 'LOST', revokedAt: now, revokedById: context.actorId, version: { increment: 1 } } }) : null
    audit({ recordType: 'Worker', recordId: workerId, companyId: before.companyId, siteId: before.siteId, after: { pinReset: true, pinMustChange: true, ...own, sessionsEnded: ended.length, ...(stopped ? { badgesStopped: stopped.count } : {}) } })
    return null
  })
  // A repeat answers from its receipt: the first reset stands, its PIN is not shown again (reset again for a new one).
  return { pin: replayed ? null : pin, pinMustChange: true as const }
}

/**
 * "The worker of my name on the floor is me": said by an Owner who is alone, with the press that switches it on or later on the same page
 * (platform/admin/alone). From then on the program knows that who made a garment and who checks it is one person. Only an active worker of the
 * company with their very name, joined to nobody; nobody else may join them for it (then that person does). A second administrator takes it
 * apart again where the worker is changed.
 */
export async function joinSelfInCommand({ tx, now, audit }: WriteTools, context: OfficeContext, companyId: string, workerIds: readonly string[]): Promise<void> {
  if (!(await ownerAlone(tx, context, companyId, WORKERS_MANAGE))) throw new ForbiddenError(...LINK_YOURSELF)
  const me = await tx.user.findUniqueOrThrow({ where: { id: context.actorId }, select: { displayName: true } })
  for (const workerId of new Set(workerIds)) {
    await tx.$queryRaw`SELECT 1 FROM "Worker" WHERE "id" = ${workerId}::uuid FOR UPDATE`
    const worker = await tx.worker.findFirst({ where: { id: workerId, companyId, status: 'ACTIVE', userId: null }, select: { siteId: true, displayName: true } })
    if (!worker || !sameName(worker.displayName, me.displayName)) throw new ValidationError('Not a worker of your name who is joined to nobody.', [{ path: 'body/workerIds', ...inWords('Expected a worker of your own name.', 'Serve un operatore con il tuo nome.') }], 'Non è un operatore con il tuo nome, libero.')
    await checkEmployeeAccount(tx, workerId, context.actorId)
    await tx.worker.updateMany({ where: { id: workerId }, data: { userId: context.actorId, version: { increment: 1 }, updatedAt: now } })
    audit({ action: 'workers.joinSelf', recordType: 'Worker', recordId: workerId, companyId, siteId: worker.siteId, before: { userId: null }, after: { userId: context.actorId, alone: true } })
  }
  await markSaidAlone(tx, companyId, context.actorId)
}

/**
 * A staff record that names a login, and the floor workers of it, are one person: whoever joins them on the record (people/employees) joins the
 * workers to the login here too, or the four eyes would still count two. The rule is the one of this page: who may change these workers, and nobody
 * themselves, but for the Owner who is alone and the worker of their own name. Taking them apart stays here (editWorker): a record that lets go of a worker or of a login leaves the join as it is.
 */
export async function joinRecordInCommand({ tx, now, audit }: WriteTools, context: OfficeContext, record: { readonly id: string; readonly companyId: string; readonly userId: string | null }, /** A fresh code, asked where they join themselves. */ stepUp: () => void): Promise<void> {
  if (record.userId === null) return
  const apart = await tx.worker.findMany({ where: { employeeId: record.id, userId: null }, select: { id: true, siteId: true, displayName: true }, orderBy: { id: 'asc' } })
  if (apart.length === 0) return
  if (apart.some((worker) => !can(actorOf(context), WORKERS_MANAGE, { companyId: record.companyId, siteId: worker.siteId }))) throw new ForbiddenError(...JOIN_ASKS_WORKERS)
  const self = record.userId === context.actorId
  if (self) {
    // Only the worker of their very name: joined to somebody else's, the work of two people would count as one person's.
    const me = await tx.user.findUniqueOrThrow({ where: { id: context.actorId }, select: { displayName: true } })
    if (!apart.every((worker) => sameName(worker.displayName, me.displayName)) || !(await ownerAlone(tx, context, record.companyId, WORKERS_MANAGE))) throw new ForbiddenError(...LINK_YOURSELF)
    stepUp()
  }
  for (const worker of apart) {
    await tx.worker.updateMany({ where: { id: worker.id, userId: null }, data: { userId: record.userId, version: { increment: 1 }, updatedAt: now } })
    audit({ action: self ? 'workers.joinSelf' : 'workers.join', recordType: 'Worker', recordId: worker.id, companyId: record.companyId, siteId: worker.siteId, before: { userId: null }, after: { userId: record.userId, ...(self ? { alone: true } : {}) } })
  }
  if (self) await markSaidAlone(tx, record.companyId, context.actorId)
}
