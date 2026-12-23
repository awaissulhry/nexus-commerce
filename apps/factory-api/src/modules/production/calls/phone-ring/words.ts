import { placeFor, placeNamesOf, placeOfStation, readerLocaleOf, toldPlaceOf, type ReaderLocale } from '@nexus/factory-domain/production/calls/place'
import { lockPlaceOf, lockWordsOf, type LockWords, type RingSays } from '@nexus/factory-domain/production/calls/phone-ring'
import type { CallKind } from '@nexus/factory-domain/production/calls/rules'
import { placeLocalesOf, type Reader } from '../store'

/** What a ring needs to know of its call to say it. */
export interface SaidCall {
  readonly siteId: string
  readonly standsElsewhere: boolean
  readonly place: string | null
  /** A person hurt: where who called is since. */
  readonly callerPlace: string | null
  readonly escalatedAt: Date | null
  readonly type: { readonly code: string; readonly kind: string }
  readonly station: { readonly companyId: string; readonly code: string; readonly name: string }
}

/** The words of a call on a lock screen, for each language a reader has: the kind and the place, nothing else (factory-domain calls/phone-ring). */
export async function lockWordsFor(db: Reader, call: SaidCall, says: RingSays, nobodyThere = false): Promise<(locale: string | null) => LockWords> {
  const company = (await placeLocalesOf(db, [call.station.companyId]))(call.station.companyId)
  const typed = call.place !== null || call.callerPlace !== null
  // What a person typed or picked is said only when it is a place of the factory: then its departments, lines and stations are read.
  const departments = typed ? await db.department.findMany({ where: { OR: [{ companyId: null }, { companyId: call.station.companyId }] }, select: { name: true, shortName: true, nameI18n: true } }) : []
  const lines = typed ? await db.line.findMany({ where: { siteId: call.siteId }, select: { name: true } }) : []
  const stations = typed ? await db.station.findMany({ where: { siteId: call.siteId }, select: { code: true, name: true } }) : []
  const known = [...departments.flatMap(placeNamesOf), ...lines.map((line) => line.name), ...stations.map(placeOfStation)]
  const said = new Map<ReaderLocale, LockWords>()
  return (own) => {
    const locale = readerLocaleOf(own, company)
    const ready = said.get(locale)
    if (ready) return ready
    const place = call.place === null ? null : placeFor(call.place, departments, locale)
    const caller = call.callerPlace === null ? null : placeFor(call.callerPlace, departments, locale)
    const { told } = toldPlaceOf({ standsElsewhere: call.standsElsewhere, place, stationCode: call.station.code, basket: null, team: null }, locale)
    const name = told === 'STATION' ? placeOfStation(call.station) : place
    const words = lockWordsOf({ code: call.type.code, kind: call.type.kind as CallKind, says, escalated: call.escalatedAt !== null, nobodyThere, place: lockPlaceOf(told, name, known, { place: caller, locale }) }, locale)
    said.set(locale, words)
    return words
  }
}
