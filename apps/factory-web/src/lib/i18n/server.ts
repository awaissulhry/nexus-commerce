import { cookies, headers } from 'next/headers'
import { LOCALE_COOKIE, localeFromAcceptLanguage, localeOf, pickLocale, type Locale } from './locales'

/** The language this reader chose (the cookie, else their browser's); null: none of ours, the page only falls back. */
export async function chosenLocale(): Promise<Locale | null> {
  const [jar, list] = await Promise.all([cookies(), headers()])
  return localeOf(jar.get(LOCALE_COOKIE)?.value) ?? localeFromAcceptLanguage(list.get('accept-language'))
}

/** The request's language before anyone is known: the language cookie, else Accept-Language, else Italian. */
export async function requestLocale(person?: string | null): Promise<Locale> {
  const [jar, list] = await Promise.all([cookies(), headers()])
  return pickLocale({ person, cookie: jar.get(LOCALE_COOKIE)?.value, acceptLanguage: list.get('accept-language') })
}
