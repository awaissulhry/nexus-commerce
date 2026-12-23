import type { Metadata } from 'next'
import type { Locale } from '../../lib/i18n/locales'
import { pageTitleText, type TitleKey } from '../../lib/i18n/page-title'
import { requestLocale } from '../../lib/i18n/server'
import type { PortalKind } from './nav/portal-nav'
import { loadPortalTitleFacts } from './server'

/**
 * Glitch hunt gh-b-16 (B28): a portal page's tab title in the reader's own language, as the frame picks it
 * (`app/(portal)/p/[party]/layout.tsx`: the person's language; nobody signed in: the request's). PR-21: the person's language and
 * kinds come from `loadPortalTitleFacts` — Next renders a title for every portal link it prefetches, so a title uses its session's
 * read of the last few seconds instead of reading `GET /portal/me` each time (server.ts, title-keeper.ts).
 */

/**
 * A page whose name depends on who reads it, as its menu row does (`/orders` is Orders for a customer and Purchase orders for a
 * supplier): the first kind written that the person reads as, else `other` — the order the page itself picks its screen in.
 */
export type PortalTitleKeys = Partial<Record<PortalKind, TitleKey>> & { other: TitleKey }
/** A customer without this right reads the page under another name, as its menu row says it (Papers, where Money & papers is not theirs). */
export interface PortalTitleWithout {
  readonly permission: string
  readonly key: TitleKey
}

export function portalTitleKey(keys: TitleKey | PortalTitleKeys, kinds: readonly PortalKind[]): TitleKey {
  if (typeof keys === 'string') return keys
  for (const [kind, key] of Object.entries(keys)) if (kind !== 'other' && key && kinds.includes(kind as PortalKind)) return key
  return keys.other
}

/** A portal page's `generateMetadata`: `export const generateMetadata = portalTitle('portal:nav.documents')`. */
export function portalTitle(keys: TitleKey | PortalTitleKeys, without?: PortalTitleWithout): () => Promise<Metadata> {
  return async () => {
    const facts = await loadPortalTitleFacts()
    const locale: Locale = await requestLocale(facts?.locale ?? null)
    const less = without && facts?.kinds.includes('CUSTOMER') && !facts.permissions.includes(without.permission) ? without.key : null
    return { title: pageTitleText(locale, less ?? portalTitleKey(keys, facts?.kinds ?? [])) }
  }
}
