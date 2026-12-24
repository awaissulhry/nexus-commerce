import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { workspaceHref } from '@/lib/workspaces/paths'

/** The business comes on the request (`/w/<id>/…`), so the jump to the dashboard keeps it. */
export default async function AdsIndex() {
  redirect(workspaceHref((await headers()).get('x-nexus-page-workspace'), '/marketing/ads/dashboard'))
}
