import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { workspaceHref } from '@/lib/workspaces/paths'

/** Shared money of all channels is a part of the Budget Manager; this address goes on working. */
export default async function MarketingBudgetsPage() {
  redirect(workspaceHref((await headers()).get('x-nexus-page-workspace'), '/marketing/ads/budget-manager?tab=pools'))
}
