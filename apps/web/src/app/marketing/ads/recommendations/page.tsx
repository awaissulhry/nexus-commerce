/**
 * The ideas of Nexus stand in Suggestions. This address stays so that old links, bookmarks and messages open the same thing there
 * (`view=recommendations` is read as "Who asks: Nexus idea"). `RecommendationsClient.tsx` here is parked.
 */
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { workspaceHref } from '@/lib/workspaces/paths'

export const dynamic = 'force-dynamic'

export default async function Page() {
  // The business comes on the request (`/w/<id>/…`), so the redirect keeps it.
  redirect(workspaceHref((await headers()).get('x-nexus-page-workspace'), '/marketing/ads/suggestions?view=recommendations'))
}
