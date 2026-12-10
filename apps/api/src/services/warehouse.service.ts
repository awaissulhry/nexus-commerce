/**
 * Settings › Locations › Warehouses — edit a warehouse's name, address and default flag (PATCH /stock/warehouses/:id).
 * The carrier fields (Sendcloud sender, carrier account, province, pickup phone) stay with PATCH
 * /fulfillment/warehouses/:id; nothing here touches them.
 *
 * A business keeps exactly one default warehouse (defaultStockLocation refuses two, default-stock-location.ts): making a
 * warehouse the default clears every other own warehouse's flag in the same transaction, and the default is never
 * simply switched off — another one is chosen instead. A refusal is a LocationWriteError (status, code, sentence).
 */
import prisma from '../db.js'
import { LocationWriteError } from './stock/location-write.service.js'
import { OWN_WAREHOUSES } from './stock-pool/shared-warehouses.js'

export interface UpdateWarehouseInput {
  name?: string
  addressLine1?: string | null
  addressLine2?: string | null
  postalCode?: string | null
  /** Same as postalCode (the board's word); postalCode wins when both are sent. */
  postcode?: string | null
  city?: string | null
  /** ISO 3166-1 alpha-2, e.g. "IT". */
  country?: string
  isDefault?: boolean
}

const COUNTRY = /^[A-Z]{2}$/

/** A free-text address field: trimmed, and blank = cleared. */
function text(value: unknown, field: string): string | null {
  if (value === null) return null
  if (typeof value !== 'string') throw new LocationWriteError(400, `${field} must be text.`, 'INVALID_FIELD')
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

export async function updateWarehouse(id: string, input: UpdateWarehouseInput) {
  const data: { name?: string; addressLine1?: string | null; addressLine2?: string | null; postalCode?: string | null; city?: string | null; country?: string } = {}
  if (input.name !== undefined) {
    const name = typeof input.name === 'string' ? input.name.trim() : ''
    if (!name) throw new LocationWriteError(400, 'A warehouse needs a name.', 'MISSING_FIELDS')
    data.name = name
  }
  if (input.addressLine1 !== undefined) data.addressLine1 = text(input.addressLine1, 'addressLine1')
  if (input.addressLine2 !== undefined) data.addressLine2 = text(input.addressLine2, 'addressLine2')
  const postal = input.postalCode !== undefined ? input.postalCode : input.postcode
  if (postal !== undefined) data.postalCode = text(postal, 'postalCode')
  if (input.city !== undefined) data.city = text(input.city, 'city')
  if (input.country !== undefined) {
    const country = typeof input.country === 'string' ? input.country.trim().toUpperCase() : ''
    if (!COUNTRY.test(country)) throw new LocationWriteError(400, 'country must be a two-letter country code, e.g. IT.', 'INVALID_FIELD')
    data.country = country
  }
  if (input.isDefault !== undefined && typeof input.isDefault !== 'boolean') {
    throw new LocationWriteError(400, 'isDefault must be true or false.', 'INVALID_FIELD')
  }

  return prisma.$transaction(async (tx) => {
    const warehouse = await tx.warehouse.findUnique({
      where: { id },
      select: { id: true, isDefault: true, isActive: true, sharedFromLocationId: true, stockLocation: { select: { id: true, type: true, isActive: true } } },
    })
    if (!warehouse) throw new LocationWriteError(404, 'Warehouse not found', 'NO_WAREHOUSE')
    if (warehouse.sharedFromLocationId) {
      throw new LocationWriteError(409, 'This warehouse is another business\'s shared address: it is edited there.', 'SHARED_WAREHOUSE')
    }

    if (input.isDefault === true && !warehouse.isDefault) {
      const location = warehouse.stockLocation
      if (!warehouse.isActive || !location || location.type !== 'WAREHOUSE' || !location.isActive) {
        throw new LocationWriteError(409, 'Only an active warehouse with an active stock location can be the default.', 'DEFAULT_NEEDS_ACTIVE_LOCATION')
      }
      // Every other own warehouse, not only the ones flagged now: two people choosing a default at once then wait on
      // each other's rows and the later one wins, so one default stays.
      await tx.warehouse.updateMany({ where: { ...OWN_WAREHOUSES, id: { not: id } }, data: { isDefault: false } })
    }
    if (input.isDefault === false && warehouse.isDefault) {
      const others = await tx.warehouse.count({ where: { ...OWN_WAREHOUSES, id: { not: id }, isDefault: true } })
      if (others === 0) {
        throw new LocationWriteError(409, 'A business needs one default warehouse: make another warehouse the default instead.', 'ONE_DEFAULT_NEEDED')
      }
    }

    const updated = await tx.warehouse.update({
      where: { id },
      data: { ...data, ...(input.isDefault !== undefined ? { isDefault: input.isDefault } : {}) },
    })
    // The name lives on both rows; the warehouse's location carries the same one.
    if (data.name !== undefined && warehouse.stockLocation) {
      await tx.stockLocation.update({ where: { id: warehouse.stockLocation.id }, data: { name: data.name } })
    }
    return updated
  })
}
