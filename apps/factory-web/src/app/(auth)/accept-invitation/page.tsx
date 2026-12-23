import type { Metadata } from 'next'
import { pageTitle } from '../../../lib/i18n/page-title'
import { chosenLocale } from '../../../lib/i18n/server'
import { OfficeAuth } from '../_auth/OfficeAuth'

const title = pageTitle('titles:auth.invitation')

export async function generateMetadata(): Promise<Metadata> {
  return { ...(await title()), referrer: 'no-referrer' }
}

/** `/accept-invitation#token=…` — the address in the invitation mail (the API's `auth.link('/accept-invitation', …)`). */
export default async function AcceptInvitationPage() {
  // What the reader themself reads in (picked before, or their browser's): the app stays in it after joining.
  return <OfficeAuth start="invite" reads={await chosenLocale()} />
}
