import { FILES_UPLOAD } from '@nexus/factory-domain/auth/permissions/catalogue'
import { inWords, ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can, scopeWhere } from '@nexus/factory-domain/core/permissions'
import { DOOR_KINDS } from '@nexus/factory-domain/inventory/deliveries/own'
import { INVENTORY_RECEIVE, INVENTORY_REVERSE } from '@nexus/factory-domain/inventory/permissions'
import { INVENTORY_UNPLANNED_DECIDE } from '@nexus/factory-domain/inventory/unplanned/permissions'
import { isAreaUnit } from '@nexus/factory-domain/inventory/receipts/rules'
import { UNPLANNED_LIMITS } from '@nexus/factory-domain/inventory/unplanned/rules'
import { convertibleUnits } from '@nexus/factory-domain/product/units/units'
import type { Prisma } from '@nexus/factory-db'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { officeContextOf } from '../ledger/access'
import { receivingOrderWhere } from '../../purchasing/receiving'
import { isUniqueViolation } from '../../parties/store'
import type { Reader } from '../receipts/store'
import { useNoteInCommand } from '../door-notes/notes'
import { askBuyerInCommand } from '../unplanned/buyer'
import { receiveUnplannedInCommand, type UnplannedLineBody } from '../unplanned/floor'
import { lastHoldingPlace, UNPLANNED_ITEM_COLUMNS } from '../unplanned/store'
import { materialAtTheDoor, mayMakeMaterial, mayMakeSupplier, supplierAtTheDoor, type DoorMaterial } from './door'
import { putOwnInStock } from './own'
import { holdPlaceInCommand, holdPlaceOf, materialPlaces, placeKey, placesOfKinds, STORING_KINDS } from './places'

/**
 * Goods that came and no order of ours says so, taken in at the office (inventory.receive over the site and the supplier): who brought it,
 * what, how many. A supplier and a material nobody wrote down yet are made in the same press by who may make them (./door). Then either
 *
 *   in stock    "it is ours", by who may decide on goods without an order (inventory.unplanned.decide): straight to its place (./own)
 *   aside       with the same command the goods-in tablet uses (modules/inventory/unplanned): they wait where the last ones waited, else on
 *               the hold shelf; nothing of them can be used until somebody decides. The buyer is asked in the same command.
 */

/** Suppliers and materials to pick, and where the goods will wait. */
export async function withoutOrderWindow(caller: CommandCaller, query: { readonly siteId: string; readonly q?: string | undefined }) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  const has = query.q ? { contains: query.q, mode: 'insensitive' as const } : null
  return caller.withClient(async (client) => {
    const site = isUuid(query.siteId) ? await client.site.findUnique({ where: { id: query.siteId }, select: { id: true, code: true, name: true, companyId: true } }) : null
    if (!site || !can(actor, INVENTORY_RECEIVE, { companyId: site.companyId, siteId: site.id })) throw new NotFoundError('Site not found.')
    // With each, their orders that are still open here: these goods may be the ones of such an order.
    const suppliers = await client.party.findMany({
      where: { AND: [scopeWhere(actor, INVENTORY_RECEIVE, { party: 'id' }) as Prisma.PartyWhereInput, { roles: { has: 'SUPPLIER' }, status: { in: ['ACTIVE', 'PROSPECT'] }, OR: [{ companyId: null }, { companyId: site.companyId }] }, has ? { OR: [{ code: has }, { legalName: has }, { tradeName: has }] } : {}] },
      orderBy: [{ legalName: 'asc' }, { id: 'asc' }],
      take: UNPLANNED_LIMITS.suppliers,
      select: { id: true, code: true, legalName: true, tradeName: true, purchaseOrders: { where: { AND: [{ siteId: site.id }, receivingOrderWhere()] }, orderBy: [{ orderDate: 'desc' }, { id: 'desc' }], take: 3, select: { id: true, number: true } } },
    })
    const items = await client.item.findMany({
      where: { status: 'ACTIVE', tracking: { not: 'SERIAL' }, kind: { not: 'FINISHED' }, AND: [{ OR: [{ companyId: null }, { companyId: site.companyId }] }, has ? { OR: [{ code: has }, { name: has }] } : {}] },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: UNPLANNED_LIMITS.items,
      select: UNPLANNED_ITEM_COLUMNS,
    })
    const colours = await client.itemColour.findMany({ where: { itemId: { in: items.map((item) => item.id) }, status: 'ACTIVE' }, orderBy: [{ code: 'asc' }, { id: 'asc' }], select: { id: true, itemId: true, code: true, name: true } })
    const own = await materialPlaces(client, site.id, items.map((item) => ({ itemId: item.id, itemColourId: null, itemKind: item.kind })))
    const usual = await placesOfKinds(client, site.id, DOOR_KINDS)
    const at = { companyId: site.companyId, siteId: site.id }
    return {
      may: {
        keep: can(actor, INVENTORY_UNPLANNED_DECIDE, at),
        newSupplier: mayMakeSupplier(actor, site.companyId),
        newMaterial: mayMakeMaterial(actor, site.companyId),
        photos: can(actor, FILES_UPLOAD, at),
        takeBack: can(actor, INVENTORY_REVERSE, at),
      },
      places: await client.location.findMany({ where: { siteId: site.id, status: 'ACTIVE', blockedAt: null, kind: { in: [...STORING_KINDS, 'RECEIVING'] } }, orderBy: { code: 'asc' }, take: 1000, select: { id: true, code: true, name: true } }),
      usual: DOOR_KINDS.flatMap((kind) => (usual.has(kind) ? [{ kind, placeId: usual.get(kind)!.id }] : [])),
      site: { id: site.id, code: site.code, name: site.name },
      waitsAt: await waitsAt(client, site.id),
      suppliers: suppliers.map((row) => ({ id: row.id, code: row.code, name: row.tradeName ?? row.legalName, openOrders: row.purchaseOrders })),
      items: items.map((item) => ({
        id: item.id,
        code: item.code,
        name: item.name,
        kind: item.kind,
        tracking: item.tracking as 'NONE' | 'LOT' | 'HIDE',
        baseUom: item.baseUom,
        uoms: convertibleUnits({ baseUom: item.baseUom, purchaseUom: item.purchaseUom, purchaseFactor: item.purchaseFactor.toString(), consumptionUom: item.consumptionUom, consumptionFactor: item.consumptionFactor.toString() }).filter((uom) => item.tracking !== 'HIDE' || isAreaUnit(uom)),
        placeId: own.get(placeKey({ itemId: item.id, itemColourId: null }))?.id ?? null,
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

export type WithoutOrderLine = Omit<UnplannedLineBody, 'itemId'> & {
  /** One of our materials, or one nobody wrote down yet. */
  readonly itemId?: string | undefined
  readonly newItem?: DoorMaterial | undefined
  /** In stock only: each hide's area; where it goes, when not to its usual place. */
  readonly hideAreas?: readonly string[] | undefined
  readonly locationId?: string | null | undefined
  readonly theirLot?: string | null | undefined
}
export interface WithoutOrderBody {
  readonly siteId: string
  readonly supplierId?: string | undefined
  readonly newSupplier?: { readonly name: string } | undefined
  /** "It is ours": straight into stock. Left out: it waits aside for the buyer. */
  readonly keep?: boolean | undefined
  /** What was written at the door about these goods (../door-notes): used up by this press. */
  readonly doorNoteId?: string | undefined
  readonly supplierDdtNumber?: string | null | undefined
  readonly note?: string | null | undefined
  readonly lines: readonly WithoutOrderLine[]
}

export async function takeInWithoutOrder(caller: CommandCaller, body: WithoutOrderBody, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  const site = isUuid(body.siteId) ? await caller.withClient((client) => client.site.findUnique({ where: { id: body.siteId }, select: { id: true, companyId: true, code: true } })) : null
  if (!site || !can(actor, INVENTORY_RECEIVE, { companyId: site.companyId, siteId: site.id })) throw new NotFoundError('Site not found.')
  if (body.keep && !can(actor, INVENTORY_UNPLANNED_DECIDE, { companyId: site.companyId, siteId: site.id })) throw new ForbiddenError('Putting goods without an order in stock needs the right to decide on them.', 'Per mettere a magazzino merce senza ordine serve il permesso di decidere su di essa.')
  if (Boolean(body.supplierId) === Boolean(body.newSupplier)) throw new ValidationError('Say who brought it: one of our suppliers, or a new name.', [{ path: 'body/supplierId', ...inWords('One of the two.', 'Uno dei due.') }], 'Di’ chi l’ha portata: uno dei nostri fornitori, oppure un nome nuovo.')
  if (body.supplierId) {
    const supplier = isUuid(body.supplierId) ? await caller.withClient((client) => client.party.findUnique({ where: { id: body.supplierId! }, select: { id: true, roles: true, status: true, companyId: true } })) : null
    // One answer for a supplier that is not there and for one this person does not reach. A possible supplier may bring goods: only an order
    // to it waits for its approval.
    const ours = supplier && supplier.roles.includes('SUPPLIER') && ['ACTIVE', 'PROSPECT'].includes(supplier.status) && (supplier.companyId === null || supplier.companyId === site.companyId)
    if (!ours || !can(actor, INVENTORY_RECEIVE, { companyId: site.companyId, siteId: site.id, partyId: supplier.id })) throw new ValidationError('Pick one of our suppliers.', [{ path: 'body/supplierId', ...inWords('A supplier of ours.', 'Un nostro fornitore.') }], 'Scegli uno dei nostri fornitori.')
  }
  const wrong = body.lines.findIndex((line) => Boolean(line.itemId) === Boolean(line.newItem))
  if (wrong >= 0) throw new ValidationError('Say what it is: one of our materials, or a new one.', [{ path: `body/lines/${wrong}/itemId`, ...inWords('One of the two.', 'Uno dei due.') }], 'Di’ che cos’è: uno dei nostri materiali, oppure uno nuovo.')

  const { result } = await command(caller, { name: 'inventory.receiveWithoutOrder', idempotencyKey, input: body }, async (tools) => {
    // 1. Who and what, made where nobody wrote them down yet. The same new thing on two lines is one material.
    const supplier = body.newSupplier ? await supplierAtTheDoor(tools, site.companyId, body.newSupplier.name) : { id: body.supplierId!, made: false }
    // A name typed that is a supplier of ours: the same wall as when it is picked.
    if (!supplier.made && !can(actor, INVENTORY_RECEIVE, { companyId: site.companyId, siteId: site.id, partyId: supplier.id })) throw new ValidationError('Pick one of our suppliers.', [{ path: 'body/supplierId', ...inWords('A supplier of ours.', 'Un nostro fornitore.') }], 'Scegli uno dei nostri fornitori.')
    const madeMaterials: string[] = []
    const lines: UnplannedLineBody[] = []
    for (const [index, { itemId, newItem, hideAreas: _areas, locationId: _place, theirLot: _lot, ...line }] of body.lines.entries()) {
      const item = newItem ? await materialAtTheDoor(tools, site.companyId, newItem, supplier.id, `body/lines/${index}`) : { id: itemId!, made: false }
      if (item.made) madeMaterials.push(newItem!.name.trim())
      lines.push({ ...line, itemId: item.id })
    }
    const made = { supplier: supplier.made, materials: madeMaterials }
    const paper = body.supplierDdtNumber?.trim() || null

    // 2. In stock, in its place.
    if (body.keep) {
      const receipt = await receiveUnplannedInCommand(tools, { site, supplierId: supplier.id, placeId: null, body: { ...body, lines } })
      const done = await putOwnInStock(
        tools,
        { id: receipt.receiptId, number: receipt.number, companyId: site.companyId, siteId: site.id, supplierId: supplier.id, receivedAt: receipt.receivedAt, paper },
        receipt.lines.map((line, index) => ({ ...line, hideAreas: body.lines[index]!.hideAreas, theirLot: body.lines[index]!.theirLot, locationId: body.lines[index]!.locationId, path: `body/lines/${index}` })),
        `inventory.receiveWithoutOrder:${idempotencyKey ?? `g-${newId()}`}`,
      )
      if (body.doorNoteId) await useNoteInCommand(tools, body.doorNoteId, { id: receipt.receiptId, siteId: site.id }, context)
      return { receipt: { id: receipt.receiptId, number: receipt.number }, inStock: true, waitsAt: null, buyer: null, made, ...done }
    }

    // 3. Or aside, until somebody decides.
    const place = (await waitsAt(tools.tx, site.id)) ?? (await holdPlaceInCommand(tools, site))
    const { receiptId, number } = await receiveUnplannedInCommand(tools, { site, supplierId: supplier.id, placeId: place.id, body: { ...body, lines } })
    if (body.doorNoteId) await useNoteInCommand(tools, body.doorNoteId, { id: receiptId, siteId: site.id }, context)
    const taskId = await askBuyerInCommand(tools, receiptId, context.actorId)
    const task = taskId ? await tools.tx.task.findUnique({ where: { id: taskId }, select: { assigneeId: true } }) : null
    const buyer = task?.assigneeId ? ((await tools.tx.user.findUnique({ where: { id: task.assigneeId }, select: { displayName: true } }))?.displayName ?? null) : null
    return { receipt: { id: receiptId, number }, inStock: false, waitsAt: place.code, buyer, made, places: [], hides: 0, waitsCheck: [] }
  }).catch((error: unknown) => {
    if (isUniqueViolation(error)) throw new ConflictError('Somebody made the same supplier or material in this moment. Try again: it is in the list now.', 'Qualcuno ha creato lo stesso fornitore o materiale in questo momento. Riprova: ora è nell’elenco.')
    throw error
  })
  return result
}
