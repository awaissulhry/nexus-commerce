import { loadMyAccount } from '../_account/loadMyAccount'
import { MyAccount } from '../_account/MyAccount'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'My account · Nexus' }

/** The same page as Settings › My account, for a person without a business in the address (or without the right to open Settings). */
export default async function PersonalPage() {
  return <MyAccount me={await loadMyAccount()} />
}
