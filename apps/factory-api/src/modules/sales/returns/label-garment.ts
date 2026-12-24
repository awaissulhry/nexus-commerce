import type { Actor } from '@nexus/factory-domain/core/permissions'
import { protects } from '@nexus/factory-domain/product/styles/rules'
import { SALES_RETURNS_DECIDE } from '@nexus/factory-domain/sales/returns/permissions'
import { readSkus, skuKey, type SkuRow } from '../../inventory/finished/post'
import { reachesStyleBrand } from '../../product/styles/store'
import type { Reader } from './store'

/**
 * WHICH GARMENT OF OURS IS IT, by what stands on its label: its own number, or its item code or barcode. For a garment that came back and was never
 * sold to this customer: the stock has to know what it is. A garment of a brand the person does not reach, or of another company, is as unknown as a
 * wrong number.
 */
export interface LabelGarment {
  readonly style: { readonly id: string; readonly code: string; readonly name: string; readonly ppe: boolean }
  readonly colourway: { readonly id: string; readonly code: string; readonly name: string }
  readonly size: string
  /** Null: this colour and size has no item code yet, so the stock cannot take it. */
  readonly sku: SkuRow | null
}

export async function garmentByLabel(db: Reader, actor: Actor, companyId: string, label: string): Promise<LabelGarment | null> {
  const text = label.trim()
  if (text === '') return null
  const serial = await db.garmentSerial.findFirst({ where: { serial: { equals: text, mode: 'insensitive' } }, select: { workOrderSize: { select: { styleId: true, colourwayId: true, size: true } } } })
  const cell = serial?.workOrderSize ?? (await db.variant.findFirst({ where: { OR: [{ sku: { equals: text, mode: 'insensitive' } }, { gtin: text }] }, select: { styleId: true, colourwayId: true, size: true } }))
  if (!cell || !(await reachesStyleBrand(db, actor, SALES_RETURNS_DECIDE, cell.styleId))) return null
  const style = await db.style.findUnique({ where: { id: cell.styleId }, select: { id: true, code: true, name: true, ppeCategory: true, protectionSaid: true, companyId: true } })
  const colourway = await db.colourway.findUnique({ where: { id: cell.colourwayId }, select: { id: true, code: true, name: true } })
  if (!style || !colourway || (style.companyId !== null && style.companyId !== companyId)) return null
  const sku = (await readSkus(db, style.id, [cell])).get(skuKey(cell.colourwayId, cell.size)) ?? null
  return { style: { id: style.id, code: style.code, name: style.name, ppe: protects(style) }, colourway, size: cell.size, sku }
}
