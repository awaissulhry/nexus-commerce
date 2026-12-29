import type { Prisma } from '@nexus/factory-db'
import { placeLocaleOf, readerLocaleOf } from '@nexus/factory-domain/production/calls/place'

/** Words the factory or the app keeps in its two languages. */
export interface TwoWords {
  readonly it: string
  readonly en: string
}

/**
 * A notice stays as it was written, and each person has their own: words that are a value in it (what a machine has, what kind of accident it is) are said in
 * the language of who reads them, else in the company's. Never in English for everybody.
 */
export async function readerWords(tx: Pick<Prisma.TransactionClient, 'user' | 'company'>, companyId: string, userIds: readonly string[]): Promise<(userId: string, words: TwoWords) => string> {
  const company = placeLocaleOf((await tx.company.findUnique({ where: { id: companyId }, select: { locale: true } }))?.locale)
  const locales = new Map((userIds.length === 0 ? [] : await tx.user.findMany({ where: { id: { in: [...new Set(userIds)] } }, select: { id: true, locale: true } })).map((user) => [user.id, user.locale]))
  return (userId, words) => (readerLocaleOf(locales.get(userId), company) === 'it' ? words.it : words.en)
}
