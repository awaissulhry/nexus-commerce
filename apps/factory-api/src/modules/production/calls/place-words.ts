import { placeFor, readerLocaleOf, type PlaceLocale, type ReaderLocale } from '@nexus/factory-domain/production/calls/place'
import type { CallContext } from './access'
import type { Reader } from './store'

/**
 * A call from no station says its place in words, kept in the company's language. Who reads it may read another one: here the place comes in
 * the language of the reader (the office user's, the worker's; Urdu only where the site offers it), so that who comes to help knows where
 * to go. A department's name is turned (factory-domain calls/place placeFor); every other place stays as it was said.
 */

/** The names of the departments a place may be: the whole factory's and those of these companies. */
const namedPlaces = (db: Pick<Reader, 'department'>, companyIds: readonly string[]) =>
  db.department.findMany({ where: { OR: [{ companyId: null }, { companyId: { in: [...companyIds] } }] }, select: { name: true, shortName: true, nameI18n: true } })

/** The language of who reads; null: not known, or one the screen does not speak there. */
async function ownLocaleOf(db: Reader, context: CallContext): Promise<string | null> {
  if (context.audience === 'office') return (await db.user.findUnique({ where: { id: context.actorId }, select: { locale: true } }))?.locale ?? null
  const locale = (await db.worker.findUnique({ where: { id: context.actorId }, select: { locale: true } }))?.locale ?? null
  if (locale !== 'ur') return locale
  return (await db.site.findUnique({ where: { id: context.siteId }, select: { floorLocales: true } }))?.floorLocales.includes('ur') ? locale : null
}

/** The place of one call for each person it is told to: their language by their id, and the place in it (the bell, the mail and the push). */
export async function placeForUsers(db: Pick<Reader, 'department' | 'user'>, place: string | null, companyId: string, company: PlaceLocale, userIds: readonly string[]): Promise<(userId: string) => { readonly place: string | null; readonly locale: ReaderLocale }> {
  const locales = new Map((userIds.length === 0 ? [] : await db.user.findMany({ where: { id: { in: [...new Set(userIds)] } }, select: { id: true, locale: true } })).map((user) => [user.id, user.locale]))
  const departments = place === null ? [] : await namedPlaces(db, [companyId])
  return (userId) => {
    const locale = readerLocaleOf(locales.get(userId), company)
    return { place: place === null ? null : placeFor(place, departments, locale), locale }
  }
}

/** What a call is about ("Machine problem"), for each person it is told to, in their own language: the words of the factory's list; its code where the list lacks it. */
export async function kindForUsers(db: Pick<Reader, 'reasonCode' | 'user'>, code: string, company: PlaceLocale, userIds: readonly string[]): Promise<(userId: string) => string> {
  const words = await db.reasonCode.findFirst({ where: { list: 'HELP_CALL', code }, select: { labelIt: true, labelEn: true, labelI18n: true } })
  if (!words) return () => code
  const locales = new Map((userIds.length === 0 ? [] : await db.user.findMany({ where: { id: { in: [...new Set(userIds)] } }, select: { id: true, locale: true } })).map((user) => [user.id, user.locale]))
  return (userId) => {
    const locale = readerLocaleOf(locales.get(userId), company)
    return locale === 'it' ? words.labelIt : locale === 'en' ? words.labelEn : ((words.labelI18n as Record<string, string> | null)?.[locale] ?? words.labelEn)
  }
}

export type PlaceReader = (call: { readonly place: string | null; readonly companyId: string }) => { readonly place: string | null; readonly locale: ReaderLocale }

/** How this reader reads the places of these calls (those sent from no station). */
export async function placeReaderOf(db: Reader, context: CallContext, calls: readonly { readonly place: string | null; readonly companyId: string }[], companyLocaleOf: (companyId: string) => PlaceLocale): Promise<PlaceReader> {
  if (calls.length === 0) return ({ place, companyId }) => ({ place, locale: companyLocaleOf(companyId) })
  const own = await ownLocaleOf(db, context)
  const departments = calls.some((call) => call.place !== null) ? await namedPlaces(db, [...new Set(calls.map((call) => call.companyId))]) : []
  return ({ place, companyId }) => {
    const locale = readerLocaleOf(own, companyLocaleOf(companyId))
    return { place: place === null ? null : placeFor(place, departments, locale), locale }
  }
}
