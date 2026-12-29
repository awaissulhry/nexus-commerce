import type { ReactNode } from 'react'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { messagesFor } from '../../lib/i18n/messages'
import { pickLocale } from '../../lib/i18n/locales'
import { WordListsLater } from '../../lib/i18n/lists'
import { ProgramLists } from '../../lib/i18n/ProgramLists'
import { TableLater } from '../../lib/table/TableLater'
import { OFFICE_SHARED_LISTS } from '../../lib/i18n/shared-lists'
import { I18nProvider } from '../../lib/i18n/provider'
import { OfficeSessionProvider } from '../../lib/session/context'
import { loadOfficeSession } from '../../lib/session/server'
import { REQUEST_PATH_HEADER } from '../../lib/session/session'
import { OfficeUnavailable } from '../../shell/office/OfficeUnavailable'
import { signInHref } from '../(auth)/_auth/auth-model'

/**
 * The Office view's session loader (A1 §1.1, PLT-037: every office page needs a signed-in office session). It asks the
 * API who is signed in (`GET /auth/office/me`, the request's factory cookies); no session → sign-in (B-W0-26 builds
 * it), carrying the page asked for (`?next=`, glitch hunt B25: src/proxy.ts names it). The person's own language is the
 * page's (PLT-127). The company comes one level down, in `w/[company]/layout.tsx`.
 */
export default async function OfficeLayout({ children }: { children: ReactNode }) {
  const load = await loadOfficeSession()
  if (load.kind === 'signed_out') redirect(signInHref((await headers()).get(REQUEST_PATH_HEADER)))
  if (load.kind !== 'signed_in') return <OfficeUnavailable code={load.kind === 'unavailable' ? load.code : load.kind} />
  const locale = pickLocale({ person: load.session.user.locale })
  return (
    <I18nProvider locale={locale} messages={messagesFor(locale, ['shell'])}>
      <OfficeSessionProvider session={load.session}>{children}</OfficeSessionProvider>
      <ProgramLists />
      <TableLater />
      <WordListsLater languages={[locale]} lists={OFFICE_SHARED_LISTS} />
    </I18nProvider>
  )
}
