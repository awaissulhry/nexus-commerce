import type { Prisma } from '@nexus/factory-db'
import { ConflictError, ForbiddenError, NotFoundError, type Issue, saidOf } from '@nexus/factory-domain/core/errors'
import { can, scopeWhere, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import type { LabourRefusal } from '@nexus/factory-domain/production/labour/rules'
import { PRODUCTION_LABOUR_VIEW } from '@nexus/factory-domain/production/labour/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf, type FloorContext, type OfficeContext } from '../../../core/context'
import { readLine, sitesById, type LineRow, type SiteRow } from './store'
import { assertEveryParty, everyPartyActor } from '../work-orders/scope' // B-PR-07

/**
 * Who reaches labour records (B-W2b-45), and the refusal every route answers with: the office within its grants (can()
 * on the line's or the record's company and site), a floor device only at its own site, for the signed-in worker's own
 * records.
 */

/** A labour action refused by its rule (factory-domain production/labour/rules): a 409 with `refusal/<CODE>` and the fix. */
export class LabourRefusedError extends ConflictError {
  override name = 'LabourRefusedError'
  override readonly issues: readonly Issue[]
  constructor(readonly refusal: LabourRefusal) {
    super(refusal.message, saidOf(refusal).words?.it)
    this.issues = [
      { path: `refusal/${refusal.code}`, ...saidOf(refusal) },
      { path: 'fix', message: refusal.fix },
    ]
  }
}

export const refuse = (refusal: LabourRefusal): never => {
  throw new LabourRefusedError(refusal)
}

export function officeOf(caller: Pick<CommandCaller, 'factoryContext'>): OfficeContext {
  const context = caller.factoryContext
  if (!context || context.audience !== 'office') throw new ForbiddenError()
  return context
}

export function floorOf(caller: Pick<CommandCaller, 'factoryContext'>): FloorContext {
  const context = caller.factoryContext
  if (!context || context.audience !== 'floor') throw new ForbiddenError()
  return context
}

/** The record's company and site are reached with the permission (and with production.labour.view): else 404. */
export function reaches(context: OfficeContext, permission: Permission, place: { readonly companyId: string; readonly siteId: string }): boolean {
  const actor = actorOf(context)
  return can(actor, PRODUCTION_LABOUR_VIEW, place) && can(actor, permission, place)
}

/** A line of a site the caller reaches with the permission, and its site; 404 otherwise (its existence is not told). */
export async function officeLine(caller: CommandCaller, lineId: string, permission: Permission): Promise<{ readonly line: LineRow; readonly site: SiteRow }> {
  const context = officeOf(caller)
  const found = await caller.withClient(async (db) => {
    const line = await readLine(db, lineId)
    const site = line ? (await sitesById(db, [line.siteId])).get(line.siteId) : undefined
    return line && site ? { line, site } : null
  })
  if (!found || !reaches(context, permission, { companyId: found.site.companyId, siteId: found.site.id })) throw new NotFoundError('Line not found.', 'Linea non trovata.')
  assertEveryCustomer(context, { companyId: found.site.companyId, siteId: found.site.id }) // B-PR-07
  return found
}

// ── B-PR-07 ──
/**
 * B-PR-07 (production plan §2: a view that mixes brands needs access to every brand; L5 "Factory only: … labour and pay"): a
 * line's day, a labour record, a dispute and the labour lists hold every customer's work orders. A person limited to some
 * customers gets 403 in words that name none.
 */
export function assertEveryCustomer(context: OfficeContext, place: { readonly companyId: string; readonly siteId: string }): void {
  assertEveryParty(actorOf(context), PRODUCTION_LABOUR_VIEW, place)
}

/** The scope of the labour lists: the sites where the caller reaches every customer (none: 403 in the same words). */
export const labourActor = (context: OfficeContext) => everyPartyActor(actorOf(context), PRODUCTION_LABOUR_VIEW)
// ── end B-PR-07 ──

/** N33: the door of the lists' choices, with the same 403 for a person limited to some customers. */
export const labourDoor = (caller: CommandCaller): OfficeContext => {
  const context = officeOf(caller)
  labourActor(context)
  return context
}
/** N33: the lines of the labour lists (their sites, as `linesInScope` reads them). */
export const labourLines = (actor: Actor): Prisma.LineWhereInput => ({ site: { is: scopeWhere(everyPartyActor(actor, PRODUCTION_LABOUR_VIEW), PRODUCTION_LABOUR_VIEW, { company: 'companyId', site: 'id' }) as Prisma.SiteWhereInput } })
