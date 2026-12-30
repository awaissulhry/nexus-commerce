import { ALONE_DOORS, ALONE_RIGHTS, doorsUpTo, sameName, type AloneRight } from '@nexus/factory-domain/approvals/alone'
import { APPROVALS_DECIDE } from '@nexus/factory-domain/approvals/permissions'
import { ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { can, type Permission } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { command, type CommandCaller, type CommandTx } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { aloneFacts, aloneSays, maySwitchOn, ownerAlone } from '../../approvals/alone'
import { joinSelfInCommand } from '../../auth/floor/workers'
import { peopleNames } from '../../approvals/store'
import { ifNothingChanged, NothingChanged } from '../../../core/nothing-changed'

/**
 * The switch of a company: "While you are the only person who may say yes, you may say yes to your own ask" (factory-domain approvals/alone).
 * The Owner presses it, with a fresh code, and nobody else; who keeps the company's settings may switch it off. Who and when stay on the company and in its history. The press
 * opens nothing by itself: every yes asks again, in its own command and in the database, whether nobody else could.
 */
const COLUMNS = { id: true, legalName: true, aloneYesAt: true, aloneYesById: true, aloneYesList: true, aloneYesOffAt: true } as const
const WORKERS_MANAGE: Permission = 'workers.manage'

function officeOf(caller: CommandCaller): OfficeContext {
  const context = caller.factoryContext
  if (context?.audience !== 'office') throw new ForbiddenError()
  return context
}

type Db = Parameters<Parameters<CommandCaller['withClient']>[0]>[0] | CommandTx

async function viewOf(db: Db, context: OfficeContext, companyId: string) {
  const row = await db.company.findUniqueOrThrow({ where: { id: companyId }, select: COLUMNS })
  const names = await peopleNames(db, [row.aloneYesById])
  const may = await maySwitchOn(db, context, companyId)
  const workers = may ? await workersOfMyName(db, context, companyId) : []
  const { others } = await aloneFacts(db, { companyId, personId: context.actorId, permission: APPROVALS_DECIDE })
  return {
    companyId: row.id,
    company: row.legalName,
    on: row.aloneYesAt ? { at: toUtcIso(row.aloneYesAt), by: names.get(row.aloneYesById!) ?? null } : null,
    list: row.aloneYesAt ? (row.aloneYesList ?? 1) : null,
    offAt: row.aloneYesOffAt ? toUtcIso(row.aloneYesOffAt) : null,
    others,
    maySwitchOn: may,
    workers,
    sure: workers.length === 1,
    joinsNew: may && (await ownerAlone(db, context, companyId, WORKERS_MANAGE)),
  }
}

/** The active workers of this company with the reader's very name, joined to nobody. */
async function workersOfMyName(db: Db, context: OfficeContext, companyId: string) {
  const me = await db.user.findUnique({ where: { id: context.actorId }, select: { displayName: true } })
  const rows = me ? await db.worker.findMany({ where: { companyId, status: 'ACTIVE', userId: null }, select: { id: true, displayName: true, site: { select: { name: true } } }, orderBy: { displayName: 'asc' } }) : []
  return rows.filter((row) => sameName(row.displayName, me!.displayName)).map((row) => ({ id: row.id, name: row.displayName, site: row.site.name })).slice(0, 20)
}

async function reached(caller: CommandCaller, context: OfficeContext, companyId: string): Promise<void> {
  const found = await caller.withClient((db) => db.company.findUnique({ where: { id: companyId }, select: { id: true } }))
  if (!found || !can(actorOf(context), 'companies.view', { companyId })) throw new NotFoundError('Company not found.')
}

export async function getAlone(caller: CommandCaller, companyId: string) {
  const context = officeOf(caller)
  await reached(caller, context, companyId)
  return caller.withClient((db) => viewOf(db, context, companyId))
}

export async function setAlone(caller: CommandCaller, companyId: string, asked: { readonly on: boolean; readonly list?: number | undefined; readonly workerIds?: readonly string[] | undefined }, stepUp: () => void, idempotencyKey: string | undefined) {
  const context = officeOf(caller)
  const { on } = asked
  // What a page that names no list has shown is the first one.
  const list = on ? (asked.list ?? 1) : null
  const workerIds = on ? [...new Set(asked.workerIds ?? [])].sort() : []
  await reached(caller, context, companyId)
  if (!can(actorOf(context), 'companies.manage', { companyId })) throw new ForbiddenError()
  if (on) {
    if (!(await caller.withClient((db) => maySwitchOn(db, context, companyId)))) throw new ForbiddenError('Only the Owner switches this on.', 'Lo attiva solo il titolare.')
    stepUp()
  }
  return command(caller, { name: 'org.aloneYes', idempotencyKey, input: { companyId, on, list, workerIds } }, async ({ tx, audit, now }) => {
    // One press at a time for this company: the second one finds it done.
    await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${companyId}::uuid FOR UPDATE`
    const before = await tx.company.findUniqueOrThrow({ where: { id: companyId }, select: COLUMNS })
    const was = before.aloneYesAt ? (before.aloneYesList ?? 1) : null
    // A list only grows while it is on: a page that shows an older one takes nothing away.
    const next = list === null ? null : Math.max(list, was ?? 1)
    if (next === was && workerIds.length === 0) throw new NothingChanged()
    if ((before.aloneYesAt !== null) !== on) {
      await tx.company.update({ where: { id: companyId }, data: on ? { aloneYesAt: now, aloneYesById: context.actorId, aloneYesList: next, aloneYesOffAt: null } : { aloneYesAt: null, aloneYesById: null, aloneYesList: null, aloneYesOffAt: now }, select: { id: true } })
      audit({ recordType: 'Company', recordId: companyId, companyId, before: { aloneYes: before.aloneYesAt !== null }, after: { aloneYes: on, ...(next === null ? {} : { list: next, opens: doorsUpTo(next) }) } })
    } else if (next !== null && was !== null && next > was) {
      // The list grew since: their yes is to what is really there, so they say it once more, by name.
      await tx.company.update({ where: { id: companyId }, data: { aloneYesList: next }, select: { id: true } })
      audit({ recordType: 'Company', recordId: companyId, companyId, before: { list: was }, after: { list: next, opens: doorsUpTo(next).filter((door) => ALONE_DOORS[door] > was) } })
    }
    if (workerIds.length > 0) await joinSelfInCommand({ tx, audit, now }, context, companyId, workerIds)
    return viewOf(tx, context, companyId)
  })
    .then(({ result }) => result)
    // The press found it as it was: nothing is written, and the answer says how it stands.
    .catch(ifNothingChanged(() => caller.withClient((db) => viewOf(db, context, companyId))))
}

/**
 * A second person opened the list of the yeses said alone (the history, its view "alone"): their Today says it once, until then. Who said them
 * is no second person, so their own look changes nothing. No fact of any yes changes.
 */
export async function lookedAtAlone(caller: CommandCaller, companyId: string, idempotencyKey: string | undefined) {
  const context = officeOf(caller)
  await reached(caller, context, companyId)
  if (!can(actorOf(context), 'audit.read', { companyId })) throw new ForbiddenError()
  return command(caller, { name: 'org.aloneLooked', idempotencyKey, input: { companyId } }, async ({ tx, audit, now }) => {
    await tx.$queryRaw`SELECT 1 FROM "Company" WHERE "id" = ${companyId}::uuid FOR UPDATE`
    const [row] = await tx.$queryRaw<{ keys: string[] | null }[]>`
      SELECT ARRAY(SELECT jsonb_object_keys("factory_alone_untold"("tenantId", "id", ${context.actorId}::uuid))) AS "keys" FROM "Company" WHERE "id" = ${companyId}::uuid`
    if (!row?.keys?.length) throw new NothingChanged()
    // What others said; their own stays, for somebody else to look at.
    await tx.$executeRaw`UPDATE "Company" SET "aloneUntold" = "aloneUntold" - ${row.keys}::text[] WHERE "id" = ${companyId}::uuid`
    audit({ recordType: 'Company', recordId: companyId, companyId, after: { aloneLooked: toUtcIso(now) } })
    return { looked: true }
  })
    .then(({ result }) => result)
    .catch(ifNothingChanged(() => ({ looked: false })))
}

/**
 * GET …/alone/mine: the rights the reader holds here and is alone for, in a company that said yes to a list with that door (`rights`); and those they
 * would be alone for once the Owner, who is this reader, switches it on (`offers`, with the company to switch it on for). `everywhere`: for a thing of
 * the whole group (a supplier, a customer, an operation of every company): alone in each of them, and each said yes. Their own facts only.
 */
export async function aloneMine(caller: CommandCaller, companyId: string, everywhere = false): Promise<{ rights: AloneRight[]; offers: { right: AloneRight; companyId: string }[] }> {
  const context = officeOf(caller)
  const actor = actorOf(context)
  if (!can(actor, 'home.view', { companyId })) throw new NotFoundError('Company not found.')
  const held = (Object.keys(ALONE_RIGHTS) as AloneRight[]).filter((right) => can(actor, right, { companyId }))
  return caller.withClient(async (db) => {
    const others = everywhere ? (await db.company.findMany({ where: { status: 'ACTIVE', id: { not: companyId } }, select: { id: true }, orderBy: { code: 'asc' } })).map((row) => row.id) : []
    const rights: AloneRight[] = []
    const offers: { right: AloneRight; companyId: string }[] = []
    for (const right of held) {
      const asked = [companyId, ...others].flatMap((company) => ([right, ...ALONE_RIGHTS[right].also] as Permission[]).map((permission) => ({ companyId: company, permission, door: ALONE_RIGHTS[right].door })))
      const says = await Promise.all(asked.map((one) => aloneSays(db, context, one)))
      const first = says.indexOf('SWITCH')
      if (says.includes(null)) continue
      if (first === -1) rights.push(right)
      else offers.push({ right, companyId: asked[first]!.companyId })
    }
    return { rights, offers }
  })
}
