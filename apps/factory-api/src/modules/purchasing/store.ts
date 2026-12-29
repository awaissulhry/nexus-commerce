import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { heldGrains } from '@nexus/factory-domain/auth/grains/grains'
import { ForbiddenError, NotFoundError, UnauthenticatedError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { anyOf, can, scopeWhere, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { decimalText } from '@nexus/factory-domain/product/units/units'
import { PURCHASING_VIEW } from '@nexus/factory-domain/purchasing/permissions'
import type { CommandCaller, CommandTools, CommandTx } from '../../core/command'
import { actorOf, type OfficeContext } from '../../core/context'

/**
 * The purchase orders' reads (factory-db supply.prisma PurchaseOrder, PurchaseOrderLine): the columns every read names,
 * who may see and act on an order, and the item, supplier and site facts a line and a send need. Office only: can() on
 * the order's company, delivery site AND supplier, so a role limited to some suppliers or sites reaches only theirs. A
 * reader takes a command's transaction or a scoped client: row-level security decides what it finds.
 */

export type Reader = FactoryClient | CommandTx

export function officeContextOf(caller: CommandCaller): OfficeContext {
  const context = caller.factoryContext
  if (!context) throw new UnauthenticatedError()
  if (context.audience !== 'office') throw new ForbiddenError()
  return context
}

export interface OrderScope {
  readonly companyId: string
  readonly siteId: string
  readonly partyId: string
}

export const mayOn = (context: OfficeContext, permission: Permission, scope: OrderScope): boolean =>
  can(actorOf(context), permission, { companyId: scope.companyId, siteId: scope.siteId, partyId: scope.partyId })

/** What a record is called in Italian, with its word for "not found". */
const NOT_FOUND_IT: Readonly<Record<string, string>> = {
  'Purchase order': 'L’ordine d’acquisto non si trova.',
  Supplier: 'Il fornitore non si trova.',
  'Subcontract order': 'L’ordine al terzista non si trova.',
  'Work order': 'L’ordine di lavoro non si trova.',
  'Supplier claim': 'La contestazione non si trova.',
  'Plan line': 'La riga del piano non si trova.',
  Line: 'La riga non si trova.',
}

/** The caller may see the order (purchasing.view, else 404) and do `permission` on it (else 403). */
export function assertMay(context: OfficeContext, permission: Permission, scope: OrderScope | null, what = 'Purchase order'): asserts scope is OrderScope {
  if (!scope || !mayOn(context, PURCHASING_VIEW, scope)) throw new NotFoundError(`${what} not found.`, NOT_FOUND_IT[what])
  if (!mayOn(context, permission, scope)) throw new ForbiddenError()
}

/** The caller holds the cost grain (A1 §2.6): purchase prices are costs. */
export const seesCost = (context: OfficeContext): boolean => heldGrains(actorOf(context)).has('cost')

export const actorIdOf = (tools: Pick<CommandTools, 'context'>): string | null => (tools.context.audience === 'office' ? tools.context.actorId : null)

export const ORDER_COLUMNS = {
  id: true,
  companyId: true,
  siteId: true,
  number: true,
  partyId: true,
  shipToPartyId: true, // gh-c WS-PU-4: the ship-to wall (officeOrder)
  developmentStyleId: true, // gh-c WS-PU-6: the development style's brand (officeOrder)
  contactId: true,
  status: true,
  revision: true,
  currency: true,
  orderDate: true,
  requestedDate: true,
  incoterms: true,
  paymentTerms: true,
  note: true,
  internalNote: true,
  netAmount: true,
  sentAt: true,
  sentById: true,
  // B-W2a-52: the supplier's confirm-by deadline (SCM-087).
  confirmBy: true,
  confirmedAt: true,
  confirmedVia: true,
  confirmLinkId: true,
  confirmedByName: true,
  supplierRef: true,
  confirmNote: true,
  declinedAt: true,
  declineReason: true,
  closedAt: true,
  cancelledAt: true,
  cancelReason: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  createdById: true,
  // B-W2b-311 (SCM-008): a sample order may go to a supplier that is still a prospect.
  kind: true,
} as const satisfies Prisma.PurchaseOrderSelect
export type OrderRow = Prisma.PurchaseOrderGetPayload<{ select: typeof ORDER_COLUMNS }>

export const LINE_COLUMNS = {
  id: true,
  purchaseOrderId: true,
  seq: true,
  itemId: true,
  itemColourId: true,
  description: true,
  supplierArticleCode: true,
  supplierColourCode: true,
  quantity: true,
  uom: true,
  baseQuantity: true,
  unitPrice: true,
  // No invoice comes for its goods: a present, or new goods for bad ones (./price-after).
  noInvoice: true,
  netAmount: true,
  needDate: true,
  grade: true,
  thicknessMinMm: true,
  thicknessMaxMm: true,
  oneDyeBatch: true,
  areaTolerancePct: true,
  estimatedHides: true,
  requiresCrViTest: true,
  note: true,
  confirmedQuantity: true,
  confirmedDate: true,
  // B-W2a-52: a line cancelled or closed short (SCM-059, SCM-060) changes no more and takes no goods.
  cancelledAt: true,
  cancelledById: true,
  cancelReason: true,
  closedShortAt: true,
  closedShortById: true,
  closeShortReason: true,
  version: true,
} as const satisfies Prisma.PurchaseOrderLineSelect
export type LineRow = Prisma.PurchaseOrderLineGetPayload<{ select: typeof LINE_COLUMNS }>

export const ITEM_COLUMNS = {
  id: true,
  companyId: true,
  code: true,
  name: true,
  kind: true,
  status: true,
  baseUom: true,
  purchaseUom: true,
  purchaseFactor: true,
  consumptionUom: true,
  consumptionFactor: true,
  defaultSupplierId: true,
  supplierArticleCode: true,
  leadTimeDays: true,
  minOrderQty: true,
  orderMultiple: true,
  standardCost: true,
  currency: true,
  grade: true,
  thicknessMinMm: true,
  thicknessMaxMm: true,
  requiresCrViTest: true,
} as const satisfies Prisma.ItemSelect
export type ItemRow = Prisma.ItemGetPayload<{ select: typeof ITEM_COLUMNS }>

export const PARTY_COLUMNS = {
  id: true,
  companyId: true,
  code: true,
  legalName: true,
  roles: true,
  status: true,
  currency: true,
  language: true,
  paymentTerms: true,
  leadTimeDays: true,
  // B-W2b-311 (SCM-008): where the supplier stands with us (no new order on hold, blocked or inactive).
  supplierStatus: true,
  supplierStatusReason: true,
  supplierStatusChangedAt: true,
} as const satisfies Prisma.PartySelect
export type PartyRow = Prisma.PartyGetPayload<{ select: typeof PARTY_COLUMNS }>

// B-W2b-311 (SCM-004): what each contact receives (the PO goes to the contacts that receive POs).
export const CONTACT_COLUMNS = { id: true, partyId: true, name: true, email: true, roles: true, receives: true, language: true, status: true } as const satisfies Prisma.PartyContactSelect
export type ContactRow = Prisma.PartyContactGetPayload<{ select: typeof CONTACT_COLUMNS }>

export const SITE_COLUMNS = { id: true, companyId: true, code: true, name: true, address: true, status: true } as const satisfies Prisma.SiteSelect
export type SiteRow = Prisma.SiteGetPayload<{ select: typeof SITE_COLUMNS }>

/** A decimal column as plain text ("5", "1.2"); null stays null. */
export const decimal = (value: { toString(): string } | null): string | null => (value === null ? null : decimalText(value.toString()))
/** A decimal column with four places (a quantity as stored). */
export const quantityText = (value: { toFixed(places: number): string }): string => value.toFixed(4)
/** A Date column of type DATE as YYYY-MM-DD. */
export const dayOf = (value: Date | null): string | null => (value === null ? null : value.toISOString().slice(0, 10))
/** YYYY-MM-DD as the Date a DATE column takes. */
export const dayValue = (value: string): Date => new Date(`${value}T00:00:00.000Z`)

export const unitsOf = (item: Pick<ItemRow, 'baseUom' | 'purchaseUom' | 'purchaseFactor' | 'consumptionUom' | 'consumptionFactor'>) => ({
  baseUom: item.baseUom,
  purchaseUom: item.purchaseUom,
  purchaseFactor: item.purchaseFactor.toString(),
  consumptionUom: item.consumptionUom,
  consumptionFactor: item.consumptionFactor.toString(),
})

export const readOrder = (db: Reader, id: string): Promise<OrderRow | null> => (isUuid(id) ? db.purchaseOrder.findUnique({ where: { id }, select: ORDER_COLUMNS }) : Promise.resolve(null))

export const readLines = (db: Reader, orderId: string): Promise<LineRow[]> => db.purchaseOrderLine.findMany({ where: { purchaseOrderId: orderId }, orderBy: { seq: 'asc' }, select: LINE_COLUMNS })

/**
 * gh-c wall sweep (12-07; lead 43): a purchase order is the supplier's, and also the business of a customer it names —
 *   - WS-PU-4: it ships to a customer's or a brand's address (po-depth shipToHidesParty): its depth names the party, the address,
 *     the contact and the phone (a workshop's ship-to names no customer);
 *   - WS-PU-6: a sample order buys for a brand's development style: it names the style.
 * A person whose role does not reach that customer neither lists nor opens the order (not found, as another customer's record):
 * the list and the order answer the same way. The list's filter:
 */
export function orderPartyWhere(actor: Actor): Prisma.PurchaseOrderWhereInput {
  const shipTo = anyOf([{ shipToPartyId: null }, { shipToParty: { is: { NOT: { roles: { hasSome: ['CUSTOMER', 'BRAND'] } } } } }, scopeWhere(actor, PURCHASING_VIEW, { party: 'shipToPartyId' })]) as Prisma.PurchaseOrderWhereInput
  const brand = scopeWhere(actor, PURCHASING_VIEW, { party: { field: 'brandPartyId', nullable: true } }) as Prisma.StyleWhereInput // product styles' styleBrandWhere
  const style: Prisma.PurchaseOrderWhereInput = Object.keys(brand).length === 0 ? {} : { OR: [{ developmentStyleId: null }, { developmentStyle: { is: brand } }] }
  return { AND: [shipTo, style] }
}

/** The same rule on one order. */
export async function orderReached(db: Reader, actor: Actor, order: { readonly companyId: string; readonly shipToPartyId: string | null; readonly developmentStyleId: string | null }): Promise<boolean> {
  if (order.shipToPartyId) {
    const party = await db.party.findUnique({ where: { id: order.shipToPartyId }, select: { roles: true } })
    if (party && (party.roles.includes('CUSTOMER') || party.roles.includes('BRAND')) && !can(actor, PURCHASING_VIEW, { companyId: order.companyId, partyId: order.shipToPartyId })) return false
  }
  if (order.developmentStyleId) {
    const style = await db.style.findUnique({ where: { id: order.developmentStyleId }, select: { brandPartyId: true } })
    if (style?.brandPartyId && !can(actor, PURCHASING_VIEW, { companyId: order.companyId, partyId: style.brandPartyId })) return false
  }
  return true
}

/** The order the caller may see, and act on with `permission` (default: see). */
export async function officeOrder(caller: CommandCaller, orderId: string, permission: Permission = PURCHASING_VIEW): Promise<OrderRow> {
  const context = officeContextOf(caller)
  const order = await caller.withClient((client) => readOrder(client, orderId))
  assertMay(context, permission, order)
  if (!(await caller.withClient((client) => orderReached(client, actorOf(context), order!)))) throw new NotFoundError('Purchase order not found.', 'L’ordine d’acquisto non si trova.') // gh-c WS-PU-4, WS-PU-6
  return order!
}

/** The office user, as their mail and the thread show them (the company's purchasing desk when they have no user row). */
export async function senderOf(db: Reader, context: OfficeContext) {
  const user = await db.user.findUnique({ where: { id: context.actorId }, select: { displayName: true, email: true } })
  return { userId: context.actorId, name: user?.displayName ?? 'Ufficio acquisti', email: user?.email ?? null }
}
