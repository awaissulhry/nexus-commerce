/**
 * SG.4 (2026-08-21) — Recommendations folded into Suggestions as its 7th tab (operator
 * decision 1). This route survives only as a redirect so old links, bookmarks and in-app
 * references keep landing somewhere true. The feed itself lives in
 * `../suggestions/RecommendationsView.tsx`; `RecommendationsClient.tsx` here is parked.
 */
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { workspaceHref } from '@/lib/workspaces/paths'

export const dynamic = 'force-dynamic'

export default async function Page() {
  // The business comes on the request (`/w/<id>/…`), so the redirect keeps it.
  redirect(workspaceHref((await headers()).get('x-nexus-page-workspace'), '/marketing/ads/suggestions?view=recommendations'))
}
