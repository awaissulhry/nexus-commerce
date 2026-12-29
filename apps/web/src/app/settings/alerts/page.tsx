import { AlertsPage } from '../_alerts/AlertsPage'

export const metadata = { title: 'Alerts · Settings · Nexus' }

/** Everything is read in the browser: the session cookie lives on the API's address. */
export default function AlertsSettingsPage() {
  return <AlertsPage />
}
