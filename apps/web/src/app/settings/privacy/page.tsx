import PrivacyClient from './PrivacyClient'

export const metadata = { title: 'Data and privacy · Settings · Nexus' }

/** Everything is read in the browser: the session cookie lives on the API's address. */
export default function PrivacyPage() {
  return <PrivacyClient />
}
