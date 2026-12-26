/** Where a campaign begins, what was started before, and changes by a file of Excel. */
import type { Metadata } from 'next'
import { Create } from './_start/Create'

export const metadata: Metadata = { title: 'New campaign & Excel | Ads' }
export const dynamic = 'force-dynamic'
export default function Page() { return <Create /> }
