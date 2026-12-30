import { NotFoundError, InvalidStateError } from '@nexus/factory-domain/core/errors'
import { FILES_READ, FILES_UPLOAD } from '@nexus/factory-domain/auth/permissions/catalogue'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import { legalProblems } from '@nexus/factory-domain/documents/legal'
import { quantityText } from '@nexus/factory-domain/inventory/ledger/moves'
import { INVENTORY_RECEIVE, INVENTORY_REVERSE } from '@nexus/factory-domain/inventory/permissions'
import { isAreaUnit, lineDifference } from '@nexus/factory-domain/inventory/receipts/rules'
import { supplierLanguageOf } from '@nexus/factory-domain/purchasing/orders'
import { Dec, ZERO } from '@nexus/factory-domain/tax/decimal'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { companyLegalOf } from '../../../platform/documents/documents'
import { companyMailReady } from '../../../platform/email-out/outbound'
import { contactsOf } from '../../purchasing/claims/send'
import { differenceTolerance, lineTolerancesOf, toleranceShown, underShown } from '../../purchasing/receiving'
import { gradesOf } from '../hides/facts'
import { officeContextOf } from '../ledger/access'
import { expectedOrdersOf } from '../receipts/filters'
import { countsHides, expectedOf, readEarlierLots, readItems, readOrderLines } from '../receipts/store'
import { mayTellSupplier } from './came'
import { holdPlaceOf, materialPlaces, placeKey, STORING_KINDS } from './places'

/**
 * What the window "It came…" shows before anything is written (inventory.receive over the order's site and supplier): every thing still to
 * come with its number filled in, in the unit it was ordered in, and the place it goes to; the supplier's own notice (its boxes, its paper);
 * who reads our message there and in which language, so the page composes the very text the supplier gets. No price.
 */
export async function deliveryWindow(caller: CommandCaller, query: { readonly purchaseOrderId: string }) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  const order = isUuid(query.purchaseOrderId)
    ? await caller.withClient((client) =>
        client.purchaseOrder.findFirst({
          where: { AND: [{ id: query.purchaseOrderId }, expectedOrdersOf(actor)] },
          select: { id: true, number: true, version: true, companyId: true, siteId: true, partyId: true, site: { select: { id: true, code: true, name: true } }, party: { select: { legalName: true, tradeName: true, language: true } } },
        }),
      )
    : null
  if (!order || !can(actor, INVENTORY_RECEIVE, order)) throw new NotFoundError('Purchase order not found, or nothing of it is still to come.')
  const place = { companyId: order.companyId, siteId: order.siteId, partyId: order.partyId }
  const letterhead = legalProblems(await companyLegalOf(caller, order.companyId)).length === 0
  return caller.withClient(async (client) => {
    const { lines, received } = await readOrderLines(client, order.id)
    const items = await readItems(client, lines.map((line) => line.itemId))
    const colours = new Map((await client.itemColour.findMany({ where: { id: { in: lines.flatMap((line) => (line.itemColourId ? [line.itemColourId] : [])) } }, select: { id: true, name: true } })).map((row) => [row.id, row]))
    const codes = new Map((await client.purchaseOrderLine.findMany({ where: { purchaseOrderId: order.id }, select: { id: true, supplierArticleCode: true } })).map((row) => [row.id, row.supplierArticleCode]))
    const tolerances = await lineTolerancesOf(client, lines.map((line) => ({ ...line, order })))
    const earlier = await readEarlierLots(client, lines.map((line) => line.id))
    const usual = await materialPlaces(client, order.siteId, lines.map((line) => ({ itemId: line.itemId, itemColourId: line.itemColourId, itemKind: items.get(line.itemId)!.kind })))
    const open = lines.flatMap((line) => {
      if (line.cancelledAt || line.closedShortAt) return []
      const expected = expectedOf(line, received.get(line.id) ?? ZERO)
      const before = received.get(line.id) ?? ZERO
      const difference = lineDifference({ expected, receivedBefore: before, receiving: '0', ...differenceTolerance(tolerances.get(line.id), line.areaTolerancePct) })
      if (expected.isZero() || (difference.complete && before.gt(0))) return []
      const item = items.get(line.itemId)!
      const base = new Dec(line.baseQuantity.toString())
      // Hides are measured, also when the order counts them: their area stands in the material's own unit (as at the door).
      const measured = item.tracking === 'HIDE' && !isAreaUnit(line.uom)
      const inUnit = (value: InstanceType<typeof Dec>) => quantityText(base.gt(0) && !measured ? value.times(line.quantity.toString()).dividedBy(base) : value)
      // How many: the hides of the order itself where it counts them (what the supplier confirmed), else what is thought.
      const number = line.uom === 'HIDE' ? new Dec((line.confirmedQuantity ?? line.quantity).toString()).ceil().toNumber() : line.estimatedHides
      const colour = line.itemColourId ? colours.get(line.itemColourId) : undefined
      const found = usual.get(placeKey(line))
      return [
        {
          purchaseOrderLineId: line.id,
          seq: line.seq,
          item: { id: item.id, code: item.code, name: item.name, kind: item.kind, tracking: item.tracking, baseUom: item.baseUom },
          colour: colour ? { id: colour.id, name: colour.name } : null,
          supplierCode: codes.get(line.id) ?? null,
          uom: measured ? item.baseUom : line.uom,
          ordered: quantityText(measured ? base : line.quantity.toString()),
          open: inUnit(Dec.max(ZERO, expected.minus(before))),
          cameBefore: inUnit(before),
          hides: item.tracking !== 'HIDE' || number === null ? null : Math.max(0, number - (earlier.get(line.id)?.hides ?? 0)),
          countsHides: countsHides(line, before),
          toleranceFrom: tolerances.get(line.id)?.source ?? ('NONE' as const),
          overPct: toleranceShown(tolerances.get(line.id), line.areaTolerancePct),
          underPct: underShown(tolerances.get(line.id), line.areaTolerancePct),
          waitsTest: line.requiresCrViTest || item.requiresCrViTest || item.isPpeComponent,
          oneDyeBatch: line.oneDyeBatch,
          place: found ?? null,
        },
      ]
    })
    if (open.length === 0) throw new InvalidStateError(`Everything of ${order.number} came already.`, `Di ${order.number} è già arrivato tutto.`)
    const notice = await client.shipNotice.findFirst({ where: { purchaseOrderId: order.id, status: 'SENT' }, orderBy: [{ expectedDate: 'asc' }, { id: 'asc' }], select: { id: true, parcels: true, note: true, ddtNumber: true, ddtDate: true } })
    const { contacts } = await contactsOf(client, order.partyId)
    const contact = contacts[0] ?? null
    const mailbox = await companyMailReady(client, order.companyId)
    const hold = await holdPlaceOf(client, order.siteId)
    // By its name, as people call it, with the code that stands on its label.
    const holdName = hold ? (await client.location.findUnique({ where: { id: hold.id }, select: { name: true } }))?.name.trim() : undefined
    return {
      order: { id: order.id, number: order.number, version: order.version, companyId: order.companyId, site: order.site },
      supplier: { id: order.partyId, name: order.party.tradeName ?? order.party.legalName },
      notice: notice ? { id: notice.id, parcels: notice.parcels, note: notice.note, ddtNumber: notice.ddtNumber, ddtDate: notice.ddtDate ? businessDate(notice.ddtDate, 'UTC') : null } : null,
      lines: open,
      places: await client.location.findMany({ where: { siteId: order.siteId, status: 'ACTIVE', blockedAt: null, kind: { in: [...STORING_KINDS, 'RECEIVING'] } }, orderBy: { code: 'asc' }, take: 1000, select: { id: true, code: true, name: true } }),
      holdPlace: hold ? (holdName && holdName !== hold.code ? `${holdName} (${hold.code})` : hold.code) : null,
      grades: (await gradesOf(client)).filter((grade) => grade.active).sort((a, b) => a.sortOrder - b.sortOrder).map((grade) => grade.code),
      contact: contact ? { id: contact.id, name: contact.name, email: contact.email! } : null,
      language: supplierLanguageOf(contact?.language ?? null, order.party.language),
      mail: { ready: mailbox && contact !== null && letterhead, why: contact === null ? ('NO_CONTACT' as const) : !mailbox ? ('NO_MAILBOX' as const) : letterhead ? null : ('NO_COMPANY' as const) },
      may: { tell: mayTellSupplier(actor, place), takeBack: can(actor, INVENTORY_REVERSE, place), photos: can(actor, FILES_UPLOAD, place), letter: can(actor, FILES_READ, place) },
    }
  })
}
