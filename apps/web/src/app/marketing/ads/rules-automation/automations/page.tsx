/** One automation by its id, and the limits of what the ads may cost a day. The list of all of them is the Control room. */
import { movedTo, type OldQuery } from '../../_shared/movedTo'
import { AutomationsClient } from './AutomationsClient'
import { automationsMoved } from './moved'

export const dynamic = 'force-dynamic'

export default async function Page({ searchParams }: { searchParams: OldQuery }) {
  const moved = automationsMoved(await searchParams)
  if (moved) return movedTo(moved.to, Promise.resolve(moved.asked))
  return <AutomationsClient />
}
