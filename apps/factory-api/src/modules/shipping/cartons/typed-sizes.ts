import { typedSizes, type TypedSize } from '@nexus/factory-domain/shipping/packaging/typed-sizes'
import { PARCEL_PACKAGING_KINDS } from '@nexus/factory-domain/shipping/packaging/rules'
import type { CommandTx } from '../../../core/command'

/** A size typed longer ago than this is not offered any more. */
const REMEMBERED_DAYS = 365
const MOST_BOXES = 500

/**
 * The box sizes of the company's closed boxes that name no box type (factory-domain shipping/packaging/typed-sizes): the phone offers the
 * last ones to the next box, the office is offered to keep one as a type. Read by who may read the company's parcels.
 */
export async function companyTypedSizes(db: CommandTx, companyId: string, now: Date): Promise<TypedSize[]> {
  const [boxes, types] = [
    await db.parcel.findMany({
      where: { shipment: { companyId }, packagingTypeId: null, cartonNumber: { not: null }, lengthCm: { not: null }, widthCm: { not: null }, heightCm: { not: null }, updatedAt: { gte: new Date(now.getTime() - REMEMBERED_DAYS * 86_400_000) } },
      select: { lengthCm: true, widthCm: true, heightCm: true, updatedAt: true },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: MOST_BOXES,
    }),
    await db.packagingType.findMany({ where: { companyId, active: true, kind: { in: [...PARCEL_PACKAGING_KINDS] } }, select: { innerLengthCm: true, innerWidthCm: true, innerHeightCm: true } }),
  ]
  return typedSizes(
    boxes.map((box) => ({ lengthCm: box.lengthCm!.toFixed(2), widthCm: box.widthCm!.toFixed(2), heightCm: box.heightCm!.toFixed(2), at: box.updatedAt })),
    types.map((type) => ({ innerLengthCm: type.innerLengthCm?.toFixed(2) ?? null, innerWidthCm: type.innerWidthCm?.toFixed(2) ?? null, innerHeightCm: type.innerHeightCm?.toFixed(2) ?? null })),
  )
}

/** The company has a box type a parcel can be packed in: then a box names one, or the size it has instead. */
export async function hasBoxTypes(db: CommandTx, companyId: string): Promise<boolean> {
  return (await db.packagingType.count({ where: { companyId, active: true, kind: { in: [...PARCEL_PACKAGING_KINDS] } } })) > 0
}
