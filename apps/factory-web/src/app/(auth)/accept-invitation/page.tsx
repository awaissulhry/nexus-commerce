import type { Metadata } from 'next'
import { pageTitle } from '../../../lib/i18n/page-title'
import { OfficeAuth } from '../_auth/OfficeAuth'

const title = pageTitle('titles:auth.invitation')

export async function generateMetadata(): Promise<Metadata> {
  return { ...(await title()), referrer: 'no-referrer' }
}

/** `/accept-invitation#token=…` — the address in the invitation mail (the API's `auth.link('/accept-invitation', …)`). */
export default function AcceptInvitationPage() {
  return <OfficeAuth start="invite" />
}
