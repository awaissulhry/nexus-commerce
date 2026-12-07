import type { Metadata } from 'next'
import { pickLocale, type Locale } from '../../lib/i18n/locales'
import { pageTitle, type TitleKey } from '../../lib/i18n/page-title'
import { loadOfficeSession } from '../../lib/session/server'

/**
 * Glitch hunt gh-b-16 (B28): an office page's tab title in the person's own language, as the office layout picks it
 * (`app/(office)/layout.tsx`: the person's `locale`). The session is the layout's own read (`loadOfficeSession`, React `cache`:
 * no second call). Nobody signed in: the request's language (lib/i18n/page-title.ts).
 */
export async function officePersonLocale(): Promise<Locale | null> {
  const load = await loadOfficeSession()
  return load.kind === 'signed_in' ? pickLocale({ person: load.session.user.locale }) : null
}

/** An office page's `generateMetadata`: `export const generateMetadata = officeTitle('shell:nav.sales.orders')`. */
export function officeTitle(key: TitleKey): () => Promise<Metadata> {
  return pageTitle(key, officePersonLocale)
}
