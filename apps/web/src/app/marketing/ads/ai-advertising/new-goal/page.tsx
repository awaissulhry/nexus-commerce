/** An AI goal: a new one, or `?mode=edit&goal=<id>` for one that runs; `?draft=` goes on where the person stopped. */
import type { Metadata } from 'next'
import { GoalPage } from './GoalMaker'

export const metadata: Metadata = { title: 'New goal | Ads' }
export const dynamic = 'force-dynamic'
export default function Page() { return <GoalPage /> }
