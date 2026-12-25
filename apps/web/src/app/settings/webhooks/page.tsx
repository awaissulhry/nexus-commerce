import WebhooksClient from './WebhooksClient'

export const metadata = { title: 'Outgoing webhooks · Settings · Nexus' }

/** Everything is read in the browser: the session cookie lives on the API's address, so a read on this server is always refused. */
export default function WebhooksPage() {
  return <WebhooksClient />
}
