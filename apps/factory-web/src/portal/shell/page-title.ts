import type { Metadata } from 'next'
import type { Locale } from '../../lib/i18n/locales'
import { pageTitleText, type TitleKey } from '../../lib/i18n/page-title'
import { requestLocale } from '../../lib/i18n/server'
import { kindsOf, localeOfPerson } from './model'
import type { PortalKind } from './nav/portal-nav'
import { loadPortalSession } from './server'

/**
 * Glitch hunt gh-b-16 (B28): a portal page's tab title in the reader's own language, as the frame picks it
 * (`app/(portal)/p/[party]/layout.tsx`: the person's language; nobody signed in: the request's). The session is the frame's own
 * read (`loadPortalSession`, React `cache`: no second call).
 */

/**
 * A page whose name depends on who reads it, as its menu row does (`/orders` is Orders for a customer and Purchase orders for a
 * supplier): the first kind written that the person reads as, else `other` — the order the page itself picks its screen in.
 */
export type PortalTitleKeys = Partial<Record<PortalKind, TitleKey>> & { other: TitleKey }

export function portalTitleKey(keys: TitleKey | PortalTitleKeys, kinds: readonly PortalKind[]): TitleKey {
  if (typeof keys === 'string') return keys
  for (const [kind, key] of Object.entries(keys)) if (kind !== 'other' && key && kinds.includes(kind as PortalKind)) return key
  return keys.other
}

/** A portal page's `generateMetadata`: `export const generateMetadata = portalTitle('portal:nav.documents')`. */
export function portalTitle(keys: TitleKey | PortalTitleKeys): () => Promise<Metadata> {
  return async () => {
    const load = await loadPortalSession()
    const me = load.kind === 'signed_in' ? load.me : null
    const locale: Locale = await requestLocale(me ? localeOfPerson(me.user.locale) : null)
    return { title: pageTitleText(locale, portalTitleKey(keys, me ? kindsOf(me) : [])) }
  }
}
