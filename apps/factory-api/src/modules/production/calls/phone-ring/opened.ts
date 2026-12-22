import { placeFor, placeOfStation, readerLocaleOf, stationShown, toldPlaceOf } from '@nexus/factory-domain/production/calls/place'
import { placeLocalesOf, type CallRow, type Reader } from '../store'

/** Where an opened call is, in the language of who opened it; null: nobody said it yet. */
export async function openedPlaceOf(db: Reader, call: Pick<CallRow, 'standsElsewhere' | 'place'> & { readonly station: { readonly companyId: string; readonly code: string; readonly name: string } }, workerId: string): Promise<string | null> {
  const locale = readerLocaleOf((await db.worker.findUnique({ where: { id: workerId }, select: { locale: true } }))?.locale, (await placeLocalesOf(db, [call.station.companyId]))(call.station.companyId))
  const departments = call.place === null ? [] : await db.department.findMany({ where: { OR: [{ companyId: null }, { companyId: call.station.companyId }] }, select: { name: true, shortName: true, nameI18n: true } })
  const place = call.place === null ? null : placeFor(call.place, departments, locale)
  const { told } = toldPlaceOf({ standsElsewhere: call.standsElsewhere, place, stationCode: call.station.code, basket: null, team: null }, locale)
  return told === 'STATION' ? stationShown(placeOfStation(call.station), place, locale) : place
}
