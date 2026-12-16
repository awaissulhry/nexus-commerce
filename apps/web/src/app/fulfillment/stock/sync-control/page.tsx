import { SyncScreen } from '../_sync/SyncScreen'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * Stock › Stock sync (ISR v2 ST-13): the rebuilt sync control page inside the Stock frame (boards S13, S13a, S13P,
 * S13s): which listings follow the pool, which are pinned or held, what each channel shows, with the bulk switches.
 * Routes & policies, Push health, Drift and History are tabs of this page (`?tab=`); ST-14 and ST-15 rebuild them.
 */
export default function SyncControlPage() {
  return <SyncScreen />
}
