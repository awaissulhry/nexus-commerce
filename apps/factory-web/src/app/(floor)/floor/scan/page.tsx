import { FloorScan } from '../../../../floor/scan/Scan'
import { pageTitle } from '../../../../lib/i18n/page-title'

export const generateMetadata = pageTitle('floor:tile.scan')

/** B-W2b-F6: visited once, a tablet opens this page with no network for a day (floor/moves.ts). */
export const unstable_dynamicStaleTime = 86_400

/** `/floor/scan` — scan anything: any label of the factory opens its card (SCR-024). */
export default function FloorScanPage() {
  return <FloorScan />
}
