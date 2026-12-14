/**
 * SCG.2 — full Sync Control history (opens from the Stock sync page's History tab). Server-paginated over the complete
 * SyncControlAudit trail. Drawn in the Stock frame since ST-13 (the page header is the frame's); ST-14 rebuilds it (S18).
 */

import { StockFrame } from '../../_shell/StockShell'
import HistoryClient from './HistoryClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export default function SyncControlHistoryPage() {
  return (
    <StockFrame kind="page" title="Stock sync — History" subtitle="Every control change: who, what, before → after">
      <HistoryClient />
    </StockFrame>
  )
}
