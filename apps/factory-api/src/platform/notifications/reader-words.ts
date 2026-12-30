import type { Prisma } from '@nexus/factory-db'
import { placeLocaleOf, readerLocaleOf } from '@nexus/factory-domain/production/calls/place'
import { reasonLabel, type ReasonWords } from '@nexus/factory-domain/reasons/rules'

/** Words of a list: Italian and English, and what other languages the factory gave them. */
export interface ListWords {
  readonly it: string
  readonly en: string
  readonly more?: ReasonWords | null | undefined
}

/** A row of a list (a symptom, a kind of help call) as its words. */
export const listWords = (row: { readonly labelIt: string; readonly labelEn: string; readonly labelI18n?: unknown }): ListWords => ({ it: row.labelIt, en: row.labelEn, more: row.labelI18n as ReasonWords | null | undefined })

/**
 * A notice stays as it was written, and each person has their own: words that are a value in it (what a machine has, what kind of accident it is) are said in
 * the language of who reads them, else in the company's. Never in English for everybody; English only where the factory gave a language no word of its own.
 */
export async function readerWords(tx: Pick<Prisma.TransactionClient, 'user' | 'company'>, companyId: string, userIds: readonly string[]): Promise<(userId: string, words: ListWords) => string> {
  const company = placeLocaleOf((await tx.company.findUnique({ where: { id: companyId }, select: { locale: true } }))?.locale)
  const locales = new Map((userIds.length === 0 ? [] : await tx.user.findMany({ where: { id: { in: [...new Set(userIds)] } }, select: { id: true, locale: true } })).map((user) => [user.id, user.locale]))
  return (userId, words) => reasonLabel({ labelIt: words.it, labelEn: words.en, labelI18n: words.more }, readerLocaleOf(locales.get(userId), company))
}
