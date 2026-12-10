import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { workspaceHref } from '@/lib/workspaces/paths'
import { legacyRootRedirect } from './_lib/outboundParams'
import ShipQueueClient from './_queue/ShipQueueClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * Outbound › Ship queue (plan U2). The old query addresses of this page redirect here, on the server (P3 §1: a
 * `next.config` rule that matches on the query would loop, because Next carries the old query along):
 * `?tab=shipments` → the Shipments page, `?tab=pending` → the Ship queue's default tab, `?drawer=` → `?order=`.
 * An old `?id=<shipmentId>` stays; the shell's OrderModalHost finds its order.
 */
export default async function OutboundPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const target = legacyRootRedirect(await searchParams)
  if (target) redirect(workspaceHref((await headers()).get('x-nexus-page-workspace'), target))
  return <ShipQueueClient />
}
