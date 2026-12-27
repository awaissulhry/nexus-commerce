import { GroupsPage } from './GroupsPage'

export const metadata = { title: 'Buyer groups · Nexus' }

/** Everything is read in the browser: the session cookie lives on the API's address. */
export default function BuyerGroupsPage() {
  return <GroupsPage />
}
