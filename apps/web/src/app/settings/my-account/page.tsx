import { loadMyAccount } from '../_account/loadMyAccount'
import { MyAccount } from '../_account/MyAccount'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'My account · Settings · Nexus' }

export default async function MyAccountPage() {
  return <MyAccount me={await loadMyAccount()} />
}
