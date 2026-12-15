/**
 * Stock › Stock sync › History (ISR v2 ST-14, board S18): the full history is the Stock sync page's History tab now.
 * This address keeps working: it opens the tab (a `?scope=` filter comes along). The old HistoryClient stays until
 * ST-18 removes it.
 */
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { workspaceHref } from '@/lib/workspaces/paths'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export default async function SyncControlHistoryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const scope = typeof sp.scope === 'string' ? sp.scope.trim().toUpperCase() : ''
  const q = new URLSearchParams({ tab: 'history' })
  if (['LISTING', 'MEMBERSHIP', 'LOCATION', 'POLICY'].includes(scope)) q.set('scope', scope)
  const workspaceId = (await headers()).get('x-nexus-page-workspace')
  redirect(workspaceHref(workspaceId, `/fulfillment/stock/sync-control?${q.toString()}`))
}
