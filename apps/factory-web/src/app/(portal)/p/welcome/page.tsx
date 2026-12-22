import { pageTitle } from '../../../../lib/i18n/page-title'
import { PortalSignIn } from '../../../../portal/signin/PortalSignIn'

export const generateMetadata = pageTitle('portal-signin:meta.welcomeTitle')

/**
 * `/p/welcome#token=…` — the first visit of one invited person, by the invitation's own link (given by hand or by mail; it lives as long
 * as the invitation). The page reads the link without using it; only the press on Start does, so a chat app or a mail filter that opens
 * the address first cannot burn it.
 */
export default function PortalWelcomePage() {
  return <PortalSignIn start={{ kind: 'welcome' }} />
}
