import type { PersonMeasures } from '@nexus/factory-domain/compliance/labels/person'
import { businessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import { certificateGateFor, measurementsOf, type GateAnswer } from '../certificates/gate'
import type { Reader } from './store'

/** One cell of a garment label: its size, and whose measures it is made to (WorkOrderSize.measurementProfileId). */
export interface LabelledCell {
  readonly styleId: string
  readonly colourwayId: string
  readonly size: string
  /** Made to one person's measures: the size its pattern started from, if any, is not its size. */
  readonly madeToMeasure: boolean
  readonly measurementProfileId: string | null
}

/**
 * What every garment label asks of the certificate, at this one place: does it cover the garment on that day. Of a garment made to measure the
 * client has to be able to read a person's measures: the floor asks before its command, through the tenant's system view (production/serials/facts).
 */
export const labelCertificate = (client: Reader, cell: LabelledCell, date: BusinessDate): Promise<GateAnswer> => certificateGateFor(client, { styleId: cell.styleId, colourwayId: cell.colourwayId, size: cell.size }, date)

/**
 * The records of measures that labels of garments made to measure speak from, by the revision each garment is cut to: that revision, then the
 * later ones of the same person, the newest first (factory-domain compliance/labels/person says which one the label takes). Body data: the
 * floor role reads none of it, so a floor request asks through the tenant's system view, and no screen shows what is read here.
 */
export async function personsOnLabels(client: Reader, profileIds: readonly string[]): Promise<Map<string, PersonMeasures[]>> {
  const ids = [...new Set(profileIds)]
  if (ids.length === 0) return new Map()
  const own = await client.measurementProfile.findMany({ where: { id: { in: ids } }, select: { ...REVISION, partyId: true, riderName: true, garmentType: true, revision: true } })
  const out = new Map<string, PersonMeasures[]>()
  // The list the measures of such a garment are written from (sales/mtm): a point it does not have is written by nobody.
  const lists = await client.measurementTemplate.findMany({ where: { code: { in: [...new Set(own.map((row) => row.garmentType))] } }, select: { id: true, code: true } })
  const points = await client.measurementPoint.findMany({ where: { templateId: { in: lists.map((list) => list.id) }, status: 'ACTIVE' }, select: { templateId: true, code: true } })
  for (const row of own) {
    const later = await client.measurementProfile.findMany({ where: { partyId: row.partyId, riderName: row.riderName, garmentType: row.garmentType, revision: { gt: row.revision } }, select: REVISION, orderBy: { revision: 'desc' } })
    const list = lists.find((one) => one.code === row.garmentType)
    const asked = list ? points.filter((point) => point.templateId === list.id).map((point) => point.code) : undefined
    out.set(row.id, [row, ...later].map((revision) => ({ ...(asked ? { asked } : {}), profileId: revision.id, takenOn: businessDate(revision.takenAt), checked: revision.reviewStatus === 'CONFIRMED', measures: measurementsOf(revision.measurements) })))
  }
  return out
}
const REVISION = { id: true, reviewStatus: true, measurements: true, takenAt: true } as const
