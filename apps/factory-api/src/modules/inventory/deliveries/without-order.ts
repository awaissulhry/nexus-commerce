import { ForbiddenError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, scopeWhere } from '@nexus/factory-domain/core/permissions'
import { INVENTORY_RECEIVE } from '@nexus/factory-domain/inventory/permissions'
import { UNPLANNED_LIMITS } from '@nexus/factory-domain/inventory/unplanned/rules'
import { convertibleUnits } from '@nexus/factory-domain/product/units/units'
import type { Prisma } from '@nexus/factory-db'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { officeContextOf } from '../ledger/access'
import type { Reader } from '../receipts/store'
import { askBuyerInCommand } from '../unplanned/buyer'
import { receiveUnplannedInCommand, type UnplannedLineBody } from '../unplanned/floor'
import { lastHoldingPlace, UNPLANNED_ITEM_COLUMNS } from '../unplanned/store'
import { holdPlaceInCommand, holdPlaceOf } from './places'

/**
 * Goods that came and no order of ours says so, taken in at the office (inventory.receive over the site and the supplier): who brought it,
 * what, how many, with the same command the goods-in tablet uses (modules/inventory/unplanned). They wait where the last ones waited, else on
 * the hold shelf; nothing of them can be used until the buyer names their order, or they go back. The buyer is asked in the same command.
 */

/** Suppliers and materials to pick, and where the goods will wait. */
export async function withoutOrderWindow(caller: CommandCaller, query: { readonly siteId: string; readonly q?: string | undefined }) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  const has = query.q ? { contains: query.q, mode: 'insensitive' as const } : null
  return caller.withClient(async (client) => {
    const site = isUuid(query.siteId) ? await client.site.findUnique({ where: { id: query.siteId }, select: { id: true, code: true, name: true, companyId: true } }) : null
    if (!site || !can(actor, INVENTORY_RECEIVE, { companyId: site.companyId, siteId: site.id })) throw new NotFoundError('Site not found.')
    const suppliers = await client.party.findMany({
      where: { AND: [scopeWhere(actor, INVENTORY_RECEIVE, { party: 'id' }) as Prisma.PartyWhereInput, { roles: { has: 'SUPPLIER' }, status: 'ACTIVE', OR: [{ companyId: null }, { companyId: site.companyId }] }, has ? { OR: [{ code: has }, { legalName: has }, { tradeName: has }] } : {}] },
      orderBy: [{ legalName: 'asc' }, { id: 'asc' }],
      take: UNPLANNED_LIMITS.suppliers,
      select: { id: true, code: true, legalName: true, tradeName: true },
    })
    const items = await client.item.findMany({
      where: { status: 'ACTIVE', tracking: { not: 'SERIAL' }, kind: { not: 'FINISHED' }, AND: [{ OR: [{ companyId: null }, { companyId: site.companyId }] }, has ? { OR: [{ code: has }, { name: has }] } : {}] },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: UNPLANNED_LIMITS.items,
      select: UNPLANNED_ITEM_COLUMNS,
    })
    const colours = await client.itemColour.findMany({ where: { itemId: { in: items.map((item) => item.id) }, status: 'ACTIVE' }, orderBy: [{ code: 'asc' }, { id: 'asc' }], select: { id: true, itemId: true, code: true, name: true } })
    return {
      site: { id: site.id, code: site.code, name: site.name },
      waitsAt: await waitsAt(client, site.id),
      suppliers: suppliers.map((row) => ({ id: row.id, code: row.code, name: row.tradeName ?? row.legalName })),
      items: items.map((item) => ({
        id: item.id,
        code: item.code,
        name: item.name,
        kind: item.kind,
        tracking: item.tracking as 'NONE' | 'LOT' | 'HIDE',
        baseUom: item.baseUom,
        uoms: convertibleUnits({ baseUom: item.baseUom, purchaseUom: item.purchaseUom, purchaseFactor: item.purchaseFactor.toString(), consumptionUom: item.consumptionUom, consumptionFactor: item.consumptionFactor.toString() }),
        colours: colours.filter((colour) => colour.itemId === item.id).map((colour) => ({ id: colour.id, code: colour.code, name: colour.name })),
      })),
    }
  })
}

/** Where the last goods without an order waited, while that place is in use; else the hold shelf. */
async function waitsAt(db: Reader, siteId: string) {
  const last = await lastHoldingPlace(db, siteId)
  if (last && last.status === 'ACTIVE') return { id: last.id, code: last.code, name: last.name }
  const hold = await holdPlaceOf(db, siteId)
  return hold ? db.location.findUnique({ where: { id: hold.id }, select: { id: true, code: true, name: true } }) : null
}

export interface WithoutOrderBody {
  readonly siteId: string
  readonly supplierId: string
  readonly supplierDdtNumber?: string | null | undefined
  readonly note?: string | null | undefined
  readonly lines: readonly UnplannedLineBody[]
}

export async function takeInWithoutOrder(caller: CommandCaller, body: WithoutOrderBody, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  const found = await caller.withClient(async (client) => ({
    site: isUuid(body.siteId) ? await client.site.findUnique({ where: { id: body.siteId }, select: { id: true, companyId: true, code: true } }) : null,
    supplier: isUuid(body.supplierId) ? await client.party.findUnique({ where: { id: body.supplierId }, select: { id: true, roles: true, status: true, companyId: true } }) : null,
  }))
  const { site, supplier } = found
  if (!site || !can(actor, INVENTORY_RECEIVE, { companyId: site.companyId, siteId: site.id })) throw new NotFoundError('Site not found.')
  if (!supplier || !supplier.roles.includes('SUPPLIER') || supplier.status !== 'ACTIVE' || (supplier.companyId !== null && supplier.companyId !== site.companyId)) throw new ValidationError('Pick one of our active suppliers.', [{ path: 'body/supplierId', message: 'An active supplier.' }])
  if (!can(actor, INVENTORY_RECEIVE, { companyId: site.companyId, siteId: site.id, partyId: supplier.id })) throw new ForbiddenError('Receiving goods of this supplier needs the right to receive them.')
  const { result } = await command(caller, { name: 'inventory.receiveWithoutOrder', idempotencyKey, input: body }, async (tools) => {
    const place = (await waitsAt(tools.tx, site.id)) ?? (await holdPlaceInCommand(tools, site))
    const { receiptId, number } = await receiveUnplannedInCommand(tools, { site, supplierId: supplier.id, placeId: place.id, body })
    const taskId = await askBuyerInCommand(tools, receiptId, context.actorId)
    const task = taskId ? await tools.tx.task.findUnique({ where: { id: taskId }, select: { assigneeId: true } }) : null
    const buyer = task?.assigneeId ? ((await tools.tx.user.findUnique({ where: { id: task.assigneeId }, select: { displayName: true } }))?.displayName ?? null) : null
    return { receipt: { id: receiptId, number }, waitsAt: place.code, buyer }
  })
  return result
}
