import TeamPage from './TeamPage'

export const metadata = { title: 'Team and access · Settings · Nexus' }

/** Everything is read in the browser: the session cookie lives on the API's address. */
export default function SettingsTeamPage() {
  return <TeamPage />
}
