/** The business a buyer's page belongs to, as the server knows it. Null = not known: the page then names nobody. */
export interface PublicSeller { name: string; email: string }
export const sellerOf = (value: unknown): PublicSeller | null => {
  const seller = value as Partial<PublicSeller> | null | undefined
  return seller && typeof seller.name === 'string' && seller.name.trim() !== '' && typeof seller.email === 'string' && seller.email.includes('@') ? { name: seller.name, email: seller.email } : null
}

export const UNSUBSCRIBED_LANGUAGES = ['it', 'de', 'fr', 'es', 'en'] as const
export type UnsubscribedLanguage = (typeof UNSUBSCRIBED_LANGUAGES)[number]
/** The language of the mail (`lang`, from the server); without it the first language the browser asks for that we have; else English. */
export function unsubscribedLanguage(lang: string | null | undefined, acceptLanguage: string | null | undefined): UnsubscribedLanguage {
  const known = (value: string | undefined): UnsubscribedLanguage | undefined => UNSUBSCRIBED_LANGUAGES.find((l) => l === value?.trim().toLowerCase().split('-')[0])
  if (known(lang ?? undefined)) return known(lang ?? undefined)!
  for (const part of (acceptLanguage ?? '').split(',')) { const found = known(part.split(';')[0]); if (found) return found }
  return 'en'
}
