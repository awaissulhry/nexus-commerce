import { cookies } from 'next/headers'
import { pageTitle } from '../../../../lib/i18n/page-title'
import { addressFromCookie, PORTAL_ADDRESS_COOKIE } from '../../../../portal/signin/model'
import { PortalSignIn } from '../../../../portal/signin/PortalSignIn'

export const generateMetadata = pageTitle('portal-signin:meta.unsubscribeTitle')

/**
 * `/p/unsubscribe#token=…` — the link at the foot of every portal notification mail: whose mail it is, one press to stop it, what still
 * comes, and the way back. Opening the page changes nothing (a mail filter that follows links stops nobody's mail). No sign-in needed: the
 * link is signed for one person and can only stop their mail. The head shows the portal this device signed in to last, when there is one.
 */
export default async function PortalUnsubscribePage() {
  return <PortalSignIn start={{ kind: 'unsubscribe', address: addressFromCookie((await cookies()).get(PORTAL_ADDRESS_COOKIE)?.value) }} />
}
