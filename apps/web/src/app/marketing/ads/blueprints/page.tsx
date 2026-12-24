/**
 * AX3.5 — Blueprints moved into the Campaign Builder as "Replicate Structure".
 *
 * Replication is a way of creating campaigns, so it belongs with the other
 * builder types rather than in the nav rail. This route stays as a permanent
 * redirect: the operator runbook, and any bookmark, still work.
 */
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { workspaceHref } from '@/lib/workspaces/paths'

export const dynamic = 'force-dynamic'
export default async function BlueprintsPage() {
  // The business comes on the request (`/w/<id>/…`), so the redirect keeps it.
  redirect(workspaceHref((await headers()).get('x-nexus-page-workspace'), '/marketing/ads/campaign-builder/replicate'))
}
