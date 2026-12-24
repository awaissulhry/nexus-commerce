/** The languages of the pages outside the app. Buyers: five, the language of their mail. The team: English or Italian. Pure. */
export type Lang = 'en' | 'it' | 'de' | 'fr' | 'es'
export type TeamLang = 'en' | 'it'
export const LANGUAGES: ReadonlyArray<{ value: Lang; label: string }> = [{ value: 'en', label: 'English' }, { value: 'it', label: 'Italiano' }, { value: 'de', label: 'Deutsch' }, { value: 'fr', label: 'Français' }, { value: 'es', label: 'Español' }]
export const BUYER_LANGS: readonly Lang[] = ['en', 'it', 'de', 'fr', 'es']
export const TEAM_LANGS: readonly TeamLang[] = ['en', 'it']

/** The picker's own name, said by a screen reader. */
export const PICKER: Record<Lang, string> = { en: 'Language', it: 'Lingua', de: 'Sprache', fr: 'Langue', es: 'Idioma' }

function known<T extends Lang>(value: unknown, list: readonly T[]): T | undefined {
  const code = typeof value === 'string' ? value.trim().toLowerCase().split('-')[0] : ''
  return list.find((lang) => lang === code)
}
/** The first language a browser asks for that we have. */
function fromBrowser<T extends Lang>(accept: string | null | undefined, list: readonly T[]): T | undefined {
  for (const part of (accept ?? '').split(',')) { const found = known(part.split(';')[0], list); if (found) return found }
  return undefined
}
/** A buyer's page: what the link says, else what the server knows of the order, else the phone's language, else English. */
export const buyerLang = (asked: unknown, server?: unknown, accept?: string | null): Lang => known(asked, BUYER_LANGS) ?? known(server, BUYER_LANGS) ?? fromBrowser(accept, BUYER_LANGS) ?? 'en'
/** A page of the team: the language picked before on this device, else the browser's when it is Italian, else English. */
export const teamLang = (picked: unknown, accept?: string | null): TeamLang => known(picked, TEAM_LANGS) ?? fromBrowser(accept, TEAM_LANGS) ?? 'en'
