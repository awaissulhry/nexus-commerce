import type { ReactNode } from 'react'
import { notFound } from 'next/navigation'
import { messagesFor } from '../../../../lib/i18n/messages'
import { WordListsLater } from '../../../../lib/i18n/lists'
import { ProgramLists } from '../../../../lib/i18n/ProgramLists'
import { TableLater } from '../../../../lib/table/TableLater'
import { OUTSIDE_SHARED_LISTS } from '../../../../lib/i18n/shared-lists'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { requestLocale } from '../../../../lib/i18n/server'
import { addressNamesParty, localeOfPerson, portalPrefix, RESERVED_SEGMENTS } from '../../../../portal/shell/model'
import { portalTitle } from '../../../../portal/shell/page-title'
import { PortalGate } from '../../../../portal/shell/PortalGate'
import { PortalShell } from '../../../../portal/shell/PortalShell'
import { loadPortalBranding, loadPortalSession } from '../../../../portal/shell/server'

/**
 * gh-b-16: the tab title of the portal's Home, a client page that cannot name itself (every other portal page names its own, in its
 * page or its folder's layout).
 */
export const generateMetadata = portalTitle('portal:nav.home')

/**
 * One partner's portal (`/p/<party code>/…`; B-W2b-173, SCR-027): the portal session (`GET /portal/me`, the portal cookie
 * only), the person's own language (SCM-101: theirs after sign-in), the company's branding, and the frame. No session — or
 * the first visit's terms still due — goes to sign-in and comes back to the same address; an address of another
 * organisation says so. Every portal page sits in this frame.
 */
export default async function PartyLayout({ children, params }: { children: ReactNode; params: Promise<{ party: string }> }) {
  const { party } = await params
  if (RESERVED_SEGMENTS.has(party)) notFound()
  const load = await loadPortalSession()
  if (load.kind !== 'signed_in' || load.me.termsDue) {
    // No person yet: the page's language (the cookie, else the browser's).
    const locale = load.kind === 'signed_in' ? localeOfPerson(load.me.user.locale) : await requestLocale()
    return (
      <I18nProvider locale={locale} messages={messagesFor(locale, ['shell', 'portal'])}>
        {load.kind === 'unavailable' ? <PortalGate kind="api" code={load.code} /> : <PortalGate kind="sign-in" />}
      </I18nProvider>
    )
  }
  const { me } = load
  const locale = localeOfPerson(me.user.locale)
  if (!addressNamesParty(party, me.party)) {
    return (
      <I18nProvider locale={locale} messages={messagesFor(locale, ['shell', 'portal'])}>
        <PortalGate kind="other" ownHref={portalPrefix(me.party.code)} />
      </I18nProvider>
    )
  }
  // PR-15: the frame alone reads the company's branding (a page's tab title never does), kept a minute for everyone.
  const branding = await loadPortalBranding(me.company.id)
  return (
    <I18nProvider locale={locale} messages={messagesFor(locale, ['shell', 'portal'])}>
      <PortalShell me={me} branding={branding}>
        {children}
        <ProgramLists />
        <TableLater />
        <WordListsLater languages={[locale]} lists={OUTSIDE_SHARED_LISTS} />
      </PortalShell>
    </I18nProvider>
  )
}
