import { officeTitle } from '../../../../../../shell/office/page-title'
import { MailboxPage } from '../../../../../../areas/me/mailbox/MailboxPage'

export const generateMetadata = officeTitle('shell:topbar.localMailbox')

/** `/w/<company>/me/mailbox` — the local test server's mailbox (B-W2b-F58; a 404 anywhere but FACTORY_ENV=local). */
export default function Page({ params }: { params: Promise<{ company: string }> }) {
  return <MailboxPage params={params} />
}
