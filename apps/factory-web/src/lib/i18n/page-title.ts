import type { Metadata } from 'next'
import type { Locale } from './locales'
import { CATALOGUE, createScopedTranslator } from './messages'
import { requestLocale } from './server'

/**
 * Glitch hunt gh-b-16 (B28): a browser tab names its page in the person's language — `<page name> · Nexus Factory`, never a
 * fixed English title. The page name is a catalogue key: the menu's own label where the page is in a menu (`shell:nav.…` for
 * the office, `portal:nav.…` for the portal, `floor:tile.…` for the floor), else the page's name in `titles` (messages/<locale>/
 * titles.json). The product's name stays as it is in every language.
 *
 * A page exports `generateMetadata = pageTitle(key)` (a server page; a client page keeps its title in its folder's layout). The
 * language is the one the root layout picks (`requestLocale`): the person's own when their view knows them (the office's and
 * the portal's helpers pass it: shell/office/page-title.ts, portal/shell/page-title.ts), else the language cookie, else the
 * browser's, else Italian. src/lib/i18n/page-title.vitest.test.ts holds every page to it.
 */

/** The product's name, the end of every tab title (a name: never translated). */
export const PRODUCT_NAME = 'Nexus Factory'

/** A page name's key: `<namespace>:<key>` (`shell:nav.sales.orders`, `titles:office.sales.order`). */
export type TitleKey = `${string}:${string}`

/** The person's own language as their view's layout picks it, or null when nobody is known (signed out, the API away). */
export type PersonLocale = () => Promise<Locale | null>

/** A page's tab title in a language: its name, then the product's. */
export function pageTitleText(locale: Locale, key: TitleKey): string {
  return `${createScopedTranslator(locale, CATALOGUE[locale], 'titles')(key)} · ${PRODUCT_NAME}`
}

/** A page's `generateMetadata`: its name in the language of the request (the person's first, when `person` knows them). */
export function pageTitle(key: TitleKey, person?: PersonLocale): () => Promise<Metadata> {
  return async () => ({ title: pageTitleText(await requestLocale(person ? await person() : null), key) })
}
