import { isUuid } from '@nexus/factory-domain/core/ids'
import type { Actor, Permission } from '@nexus/factory-domain/core/permissions'
import { customersOf, NO_CUSTOMER, reachesCustomers, seesEveryCustomer, type Customers } from '../../quality/wall'
import type { Reader } from '../issue/store'

/**
 * FR-1f (fix round 2026-12-21; the brand wall, Owner rule 2026-11-16: "One brand must not be able to see anything related to
 * any other brand. But we, as the production unit, should be able to see it all."): the warehouse tasks' customer wall. A task
 * names the record it is for (`sourceType` + `sourceId`: a work order to pick for, a receipt to put away, a hold, a purchase
 * order …) and the lot and item it moves; read with inventory.stock.view over its company and site only, a person limited to
 * some customers (RoleAssignment.partyIds) met another customer's work order, and a `sourceId` asked in the list said whether
 * such a record exists. Now a task is shown only when the person reaches EVERY customer it names (quality/wall.ts
 * reachesCustomers, the wall the records themselves keep):
 *
 *   - its source: a work order its customer (of no customer: every-customer people only); a hold what it holds; a customer's
 *     lot (Lot.ownerPartyId: its own material, sent to us) that customer, and a receipt the customers whose lots it brought in;
 *     our own lots and receipts, purchase orders, suppliers, transfers and count schedules name none (as FR-1c's trace wall:
 *     ../trace/wall.ts);
 *   - its lot: a lot of a customer's own material names that customer;
 *   - its item: a garment of a brand's style names that brand.
 *
 * A source that is not read back (gone, or not an id) names customer work of no customer: every-customer people only. A task
 * not reached is not listed, not counted, and its id answers as a wrong id. A person who reaches every customer reads nothing
 * more (`seesEveryCustomer`) and gets the tasks exactly as before.
 */

export interface TaskFacts {
  readonly id: string
  readonly companyId: string
  readonly siteId: string
  readonly sourceType: string | null
  readonly sourceId: string | null
  readonly lotId: string | null
  readonly itemId: string | null
}

export const TASK_FACTS = { id: true, companyId: true, siteId: true, sourceType: true, sourceId: true, lotId: true, itemId: true } as const

const UNNAMED: Customers = Object.freeze({ parties: Object.freeze([]) as readonly string[], unnamed: true })
const merge = (...all: readonly Customers[]): Customers => ({ parties: [...new Set(all.flatMap((one) => one.parties))].sort(), unnamed: all.some((one) => one.unnamed) })
const ofParty = (partyId: string | null | undefined): Customers => (partyId ? { parties: [partyId], unnamed: false } : NO_CUSTOMER)
/** The sources read through quality/wall.ts customersOf (a work order, a hold). */
const VIA_QUALITY = new Set(['WorkOrder', 'QualityHold'])

/** The customers each task names (by task id). */
export async function taskCustomersOf(db: Reader, rows: readonly TaskFacts[]): Promise<Map<string, Customers>> {
  const idsOf = (type: string) => [...new Set(rows.filter((row) => row.sourceType === type && row.sourceId !== null && isUuid(row.sourceId)).map((row) => row.sourceId!))]
  const unique = (values: readonly (string | null)[]) => [...new Set(values.filter((value): value is string => value !== null && isUuid(value)))]
  const some = (ids: readonly string[]) => ids.length > 0

  const quality = await customersOf(db, rows.filter((row) => row.sourceType !== null && row.sourceId !== null && VIA_QUALITY.has(row.sourceType)).map((row) => ({ type: row.sourceType!, id: row.sourceId! })))
  const receipts = idsOf('GoodsReceipt')
  const receiptFound = new Set(some(receipts) ? (await db.goodsReceipt.findMany({ where: { id: { in: receipts } }, select: { id: true } })).map((row) => row.id) : [])
  // A receipt names the customers whose own material it brought in (their lots); a supplier is no customer.
  const receiptOwners = new Map<string, string[]>()
  if (receiptFound.size > 0) {
    for (const lot of await db.lot.findMany({ where: { ownerPartyId: { not: null }, receiptLine: { receiptId: { in: [...receiptFound] } } }, select: { ownerPartyId: true, receiptLine: { select: { receiptId: true } } } })) {
      if (!lot.receiptLine || !lot.ownerPartyId) continue
      receiptOwners.set(lot.receiptLine.receiptId, [...(receiptOwners.get(lot.receiptLine.receiptId) ?? []), lot.ownerPartyId])
    }
  }
  const lots = unique([...rows.map((row) => row.lotId), ...idsOf('Lot')])
  const lotOwner = new Map(some(lots) ? (await db.lot.findMany({ where: { id: { in: lots } }, select: { id: true, ownerPartyId: true } })).map((row) => [row.id, row.ownerPartyId] as const) : [])
  // A garment's brand: its item's variant's style (our own collection names none).
  const items = unique(rows.map((row) => row.itemId))
  const itemVariant = new Map(some(items) ? (await db.item.findMany({ where: { id: { in: items }, variantId: { not: null } }, select: { id: true, variantId: true } })).map((row) => [row.id, row.variantId!] as const) : [])
  const variantIds = [...new Set(itemVariant.values())]
  const variantStyle = new Map(some(variantIds) ? (await db.variant.findMany({ where: { id: { in: variantIds } }, select: { id: true, styleId: true } })).map((row) => [row.id, row.styleId] as const) : [])
  const styles = await customersOf(db, [...new Set(variantStyle.values())].map((id) => ({ type: 'Style', id })))

  const sourceOf = (row: TaskFacts): Customers => {
    if (row.sourceType === null || row.sourceId === null) return NO_CUSTOMER
    switch (row.sourceType) {
      case 'WorkOrder':
      case 'QualityHold':
        return quality.get(`${row.sourceType}:${row.sourceId}`) ?? UNNAMED
      case 'GoodsReceipt':
        return receiptFound.has(row.sourceId) ? merge(NO_CUSTOMER, ...(receiptOwners.get(row.sourceId) ?? []).map(ofParty)) : UNNAMED
      case 'Lot':
        return lotOwner.has(row.sourceId) ? ofParty(lotOwner.get(row.sourceId)) : UNNAMED
      default:
        // A purchase order to a supplier, a transfer between our sites, a count schedule: no customer.
        return NO_CUSTOMER
    }
  }
  return new Map(
    rows.map((row) => {
      const variant = row.itemId ? itemVariant.get(row.itemId) : undefined
      const style = variant ? variantStyle.get(variant) : undefined
      return [row.id, merge(sourceOf(row), row.lotId ? ofParty(lotOwner.get(row.lotId)) : NO_CUSTOMER, style ? (styles.get(`Style:${style}`) ?? NO_CUSTOMER) : NO_CUSTOMER)] as const
    }),
  )
}

/** The tasks of customers the person does not reach with `permission` (by id). Every-customer people: none, without a read. */
export async function hiddenTasks(db: Reader, actor: Actor, permission: Permission, rows: readonly TaskFacts[]): Promise<Set<string>> {
  if (rows.length === 0 || seesEveryCustomer(actor, permission)) return new Set()
  const customers = await taskCustomersOf(db, rows)
  return new Set(rows.filter((row) => !reachesCustomers(actor, permission, row, customers.get(row.id) ?? UNNAMED)).map((row) => row.id))
}

/** One task (or a source a task is made for) as the person may name it: true when it is another customer's. */
export async function taskHidden(db: Reader, actor: Actor, permission: Permission, row: TaskFacts): Promise<boolean> {
  return (await hiddenTasks(db, actor, permission, [row])).has(row.id)
}
