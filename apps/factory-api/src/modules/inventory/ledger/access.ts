import { heldGrains } from '@nexus/factory-domain/auth/grains/grains'
import { ForbiddenError, NotFoundError, UnauthenticatedError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, EVERY_PARTY_WORDS, grantsFor, reachesEveryParty, type Actor, type Permission, type ScopeSet } from '@nexus/factory-domain/core/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf, type FloorContext, type OfficeContext, type RequestContext, type SystemContext } from '../../../core/context'

/**
 * Who works on stock, and where (plan A1 §2.2, §3.11): the office over the companies and sites its grants reach, a floor
 * device at its own site only (can() pins it, row-level security too), and the system (the worker's handlers, imports)
 * for its tenant. Every stock row carries its site; the site's company is the scope company.
 */

export type StockContext = OfficeContext | FloorContext | SystemContext

export function stockContextOf(caller: CommandCaller): StockContext {
  const context = caller.factoryContext
  if (!context) throw new UnauthenticatedError()
  if (context.audience !== 'office' && context.audience !== 'floor' && context.audience !== 'system') throw new ForbiddenError()
  return context
}

export function officeContextOf(caller: CommandCaller): OfficeContext {
  const context = stockContextOf(caller)
  if (context.audience !== 'office') throw new ForbiddenError()
  return context
}

/** The caller holds the cost grain (A1 §2.6: values are shown only to it). */
export const seesCost = (context: RequestContext): boolean => heldGrains(actorOf(context)).has('cost')

export const SITE_SELECT = { id: true, companyId: true, code: true, name: true, status: true } as const
export interface SiteRow {
  readonly id: string
  readonly companyId: string
  readonly code: string
  readonly name: string
  readonly status: string
}

/**
 * The site the caller works at with this permission: a floor device's own site (another one is not found), an office
 * site its grants reach for the permission (else forbidden; one it may not see at all is not found). The system passes.
 */
export async function siteFor(caller: CommandCaller, siteId: string | undefined | null, permission: Permission, path = 'siteId'): Promise<SiteRow> {
  const context = stockContextOf(caller)
  const wanted = siteId ?? (context.audience === 'floor' ? context.siteId : null)
  if (!wanted) throw new NotFoundError(`Name the site (${path}).`, `Indica lo stabilimento (${path}).`)
  if (!isUuid(wanted) || (context.audience === 'floor' && wanted !== context.siteId)) throw new NotFoundError('Site not found.')
  const site = await caller.withClient((client) => client.site.findUnique({ where: { id: wanted }, select: SITE_SELECT }))
  if (!site) throw new NotFoundError('Site not found.')
  if (context.audience !== 'system' && !can(actorOf(context), permission, { companyId: site.companyId, siteId: site.id })) throw new ForbiddenError()
  return site
}

/** The site of a row the caller reads: may it, with this permission? (A row it may not see is not found.) */
export function mayAt(context: StockContext, permission: Permission, row: { readonly companyId: string; readonly siteId: string }): boolean {
  if (context.audience === 'system') return true
  return can(actorOf(context), permission, { companyId: row.companyId, siteId: row.siteId })
}

/** Who posted a row: the office user or the floor worker (with the device); the system is nobody. */
export function postedBy(context: StockContext): { readonly createdById: string | null; readonly deviceId: string | null; readonly audience: 'OFFICE' | 'FLOOR' | 'SYSTEM' } {
  if (context.audience === 'office') return { createdById: context.actorId, deviceId: null, audience: 'OFFICE' }
  if (context.audience === 'floor') return { createdById: context.actorId, deviceId: context.deviceId, audience: 'FLOOR' }
  return { createdById: null, deviceId: null, audience: 'SYSTEM' }
}

// ── B-PR-10 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * B-PR-10 — the warehouse decision of the brand wall (production plan §2: "a view that mixes brands needs access to every
 * brand"). The warehouse is one stock for every customer: its ledger and a move's record, the reservations, the remnants, the
 * stock counts, a figure's explanation, the locations, a move's undo or reversal add up and name every customer's work orders
 * and stock (a balance is everyone's issues together). A person limited to some customers gets 403 in words that name none of
 * them; floor devices and the system pass (a device reaches every customer of its site). A work order's own warehouse records
 * (its kit, pick list, protector lots, the hides found for it, its substitutes, a roll issued to it) are walled by its customer
 * instead (../issue/picking.ts mayPick, B-PR-05), so a person limited to a customer still works that customer's kits.
 */
export function assertWholeWarehouse(context: StockContext, permission: Permission, place?: WarehousePlace): void {
  if (context.audience === 'office' && !reachesWholeWarehouse(actorOf(context), permission, place)) throw new ForbiddenError(EVERY_PARTY_WORDS.en, EVERY_PARTY_WORDS.it)
}

/**
 * FR-1f (fix round 2026-12-21; the B-PR-10 weak spot): the check above asked only whether ANY grant of the person reached every
 * customer — whatever its permission, company or site. A person whose stock rights were limited to customer B, with one more grant
 * over every customer for something else (the threads, another company, another site), passed it and read every customer's
 * stock. Now it asks the route's own permission:
 *
 *   - at a place (a company and site the handler already knows): a grant holding the permission that covers it reaches every
 *     customer (core/permissions reachesEveryParty, as a view that mixes customers asks: assertEveryParty);
 *   - over every place the person reads (a list, a search, a write that names its site later): EVERY grant holding the permission
 *     reaches every customer, or is covered — its companies and sites — by one that does. A person limited to some customers at
 *     one site is refused here (the list would mix that site's customers); at a place they reach whole, they pass.
 *
 * Floor devices and the system pass as before (a device reaches every customer of its site). People who reach every customer
 * (the production unit, the stores) pass as before.
 */
export type WarehousePlace = { readonly companyId?: string | null; readonly siteId?: string | null }

const covers = (outer: ScopeSet, inner: ScopeSet): boolean => outer === 'all' || (inner !== 'all' && inner.every((id) => outer.includes(id)))

export function reachesWholeWarehouse(actor: Actor, permission: Permission, place?: WarehousePlace): boolean {
  // A place names its site (review N5: a company alone would pass on a whole grant at any site of it); without one, every place.
  if (place?.siteId) return reachesEveryParty(actor, permission, { ...(place.companyId ? { companyId: place.companyId } : {}), siteId: place.siteId })
  if (!reachesEveryParty(actor, permission)) return false
  const grants = grantsFor(actor, permission)
  const whole = grants.filter((grant) => grant.parties === 'all')
  return grants.every((grant) => grant.parties === 'all' || whole.some((wide) => covers(wide.companies, grant.companies) && covers(wide.sites, grant.sites)))
}

/**
 * gh-s4 (glitch hunt SK-1..SK-3): the office context of a module whose EVERY route reads or writes the whole warehouse (the stock
 * counts, the transfers between sites, finished goods on hand), with the check above: they list every customer's items, garments
 * and stock, so a person limited to some customers gets the 403 in words that name none of them, as `GET /inventory/stock` does.
 * FR-1f: with the route's permission.
 */
export function wholeWarehouseContextOf(caller: CommandCaller, permission: Permission): OfficeContext {
  const context = officeContextOf(caller)
  assertWholeWarehouse(context, permission)
  return context
}

/**
 * FR-1f (review S1): a route that learns its place from what it reads (a site named in the body, a count, a transfer, a
 * location, a move, a scanned label) asks twice. First, before it reads anything, this fence: the route's right reaches every
 * customer at one place at least, else the same 403 as before (a person limited everywhere learns nothing, not even whether
 * the record is there). Then, once the place is known and before anything is sent, assertWholeWarehouse at that place: a person
 * who reaches every customer at site S1 works at S1 even when limited at site S2, and is refused at S2.
 */
export function assertWholeAnywhere(context: StockContext, permission: Permission): void {
  if (context.audience === 'office' && !reachesEveryParty(actorOf(context), permission)) throw new ForbiddenError(EVERY_PARTY_WORDS.en, EVERY_PARTY_WORDS.it)
}

/** FR-1f (review S1): the office context of a route that checks the place later (above). */
export function wholeAnywhereContextOf(caller: CommandCaller, permission: Permission): OfficeContext {
  const context = officeContextOf(caller)
  assertWholeAnywhere(context, permission)
  return context
}

/** FR-1f (review S1): a site row's place (siteFor's answer). */
export const placeOf = (site: { readonly id: string; readonly companyId: string }): WarehousePlace => ({ companyId: site.companyId, siteId: site.id })

/**
 * FR-1f (review S1): a list's check. Over every site the person reads, the rule over every place (assertWholeWarehouse without
 * a place). Narrowed to one site (`siteId` asked; every row of the list is of that site), that site's place as well: a person
 * who reaches every customer there reads it, even when limited at another site. A site that is not there answers as the list
 * over every site does.
 */
export async function assertWholeWarehouseList(caller: CommandCaller, context: StockContext, permission: Permission, siteId?: string | null): Promise<void> {
  if (context.audience !== 'office') return
  const actor = actorOf(context)
  if (reachesWholeWarehouse(actor, permission)) return
  const site = siteId && isUuid(siteId) && reachesEveryParty(actor, permission) ? await caller.withClient((client) => client.site.findUnique({ where: { id: siteId }, select: { id: true, companyId: true } })) : null
  if (!site || !reachesWholeWarehouse(actor, permission, placeOf(site))) throw new ForbiddenError(EVERY_PARTY_WORDS.en, EVERY_PARTY_WORDS.it)
}

/** FR-1f: the door of a list filter (platform/list-filters) whose list reads the whole warehouse with `permission`. */
export const wholeWarehouseDoor =
  (permission: Permission) =>
  (caller: CommandCaller): OfficeContext =>
    wholeWarehouseContextOf(caller, permission)
// ── end B-PR-10 ──────────────────────────────────────────────────────────────────────────────────────────────────────────
