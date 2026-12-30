import { inWords, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { can } from '@nexus/factory-domain/core/permissions'
import { PLANNING_VIEW } from '@nexus/factory-domain/planning/permissions'
import { alwaysOf, alwaysPatch, alwaysProblem } from '@nexus/factory-domain/planning/settings/always'
import { PLANNING_ITEMS_MANAGE } from '@nexus/factory-domain/planning/settings/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { officeContextOf, siteFor } from '../access'
import { createItemParameters, editItemParameters, readItem } from '../settings/items'
import { ITEM_PLANNING_SELECT, itemPlanningValuesOf } from '../settings/store'
import type { SiteRow } from '../store'

/**
 * The number of a material that is wanted always, read and set in one press (planning.view; planning.items.manage). It is the same row the
 * page "Item parameters" keeps, written by the same two commands, so nothing is planned by two rules and the history is one.
 */

async function rowsOf(caller: CommandCaller, site: SiteRow, itemId: string) {
  return caller.withClient(async (client) => {
    const item = await readItem(client, itemId, actorOf(officeContextOf(caller)))
    if (!item || (item.companyId !== null && item.companyId !== site.companyId)) throw new NotFoundError('Material not found.')
    const rows = await client.itemPlanning.findMany({ where: { siteId: site.id, itemId: item.id }, select: ITEM_PLANNING_SELECT, orderBy: { id: 'asc' } })
    return { item, rows }
  })
}

export async function getAlways(caller: CommandCaller, query: { readonly siteId: string; readonly itemId: string }) {
  const site = await siteFor(caller, query.siteId, PLANNING_VIEW)
  const { item, rows } = await rowsOf(caller, site, query.itemId)
  return {
    site: { id: site.id, code: site.code, name: site.name },
    item: { id: item.id, code: item.code, name: item.name, baseUom: item.baseUom, colours: item.colours.map((colour) => ({ id: colour.id, code: colour.code, name: colour.name })) },
    numbers: rows
      .map((row) => ({ colour: row.itemColour ? { id: row.itemColour.id, code: row.itemColour.code, name: row.itemColour.name } : null, number: alwaysOf(itemPlanningValuesOf(row)) }))
      .sort((a, b) => (a.colour?.name ?? '').localeCompare(b.colour?.name ?? ''))
      .map(({ colour, number }) => ({ colour, always: number?.always ?? null, upTo: number?.upTo ?? null })),
    may: can(actorOf(officeContextOf(caller)), PLANNING_ITEMS_MANAGE, { companyId: site.companyId, siteId: site.id }),
  }
}

export async function setAlways(caller: CommandCaller, body: { readonly siteId: string; readonly itemId: string; readonly itemColourId: string | null; readonly always: string | null; readonly upTo?: string | null | undefined }, idempotencyKey?: string) {
  const site = await siteFor(caller, body.siteId, PLANNING_ITEMS_MANAGE)
  const next = body.always === null ? null : { always: body.always, upTo: body.upTo ?? null }
  const problem = next ? alwaysProblem(next) : null
  if (problem === 'NUMBER') throw new ValidationError('Give a number above 0.', [{ path: 'body/always', ...inWords('Above 0.', 'Sopra 0.') }], 'Scrivi un numero sopra 0.')
  if (problem === 'UP_TO') throw new ValidationError('"Up to" is more than the number you want always.', [{ path: 'body/upTo', ...inWords('More than the number you want always.', 'Più del numero che vuoi avere sempre.') }], '«Fino a» è più del numero che vuoi avere sempre.')
  const { rows } = await rowsOf(caller, site, body.itemId)
  const row = rows.find((entry) => (entry.itemColour?.id ?? null) === body.itemColourId)
  const patch = alwaysPatch(row ? itemPlanningValuesOf(row) : null, next)
  if (row) await editItemParameters(caller, row.id, { version: row.version, ...patch }, idempotencyKey)
  else if (next) await createItemParameters(caller, { siteId: site.id, itemId: body.itemId, itemColourId: body.itemColourId, ...patch }, idempotencyKey)
  return getAlways(caller, body)
}
