import { maybeShown, placeFor, placeOfStation, readerLocaleOf, toldPlaceOf, type ToldPlace } from '@nexus/factory-domain/production/calls/place'
import { placeLocalesOf, type CallRow, type Reader } from '../store'

export interface OpenedPlace {
  readonly told: ToldPlace
  /** Null: nobody said it yet. */
  readonly name: string | null
  /** Where who called is since: said under the place, as on the cards (../heard.ts). */
  readonly maybe: string | null
}

/** Where an opened call is, in the language of who opened it. */
export async function openedPlaceOf(db: Reader, call: Pick<CallRow, 'standsElsewhere' | 'place' | 'callerPlace'> & { readonly station: { readonly companyId: string; readonly code: string; readonly name: string } }, workerId: string): Promise<OpenedPlace> {
  const locale = readerLocaleOf((await db.worker.findUnique({ where: { id: workerId }, select: { locale: true } }))?.locale, (await placeLocalesOf(db, [call.station.companyId]))(call.station.companyId))
  const departments = call.place === null && call.callerPlace === null ? [] : await db.department.findMany({ where: { OR: [{ companyId: null }, { companyId: call.station.companyId }] }, select: { name: true, shortName: true, nameI18n: true } })
  const place = call.place === null ? null : placeFor(call.place, departments, locale)
  const { told } = toldPlaceOf({ standsElsewhere: call.standsElsewhere, place, stationCode: call.station.code, basket: null, team: null }, locale)
  const maybe = maybeShown(call.callerPlace === null ? null : placeFor(call.callerPlace, departments, locale), locale)
  return { told, name: told === 'STATION' ? placeOfStation(call.station) : place, maybe }
}
