import { GivePage } from '../../../../floor/warehouse/give/GivePage'
import { pageTitle } from '../../../../lib/i18n/page-title'

export const generateMetadata = pageTitle('floor-warehouse:give.title')

/** Visited once, a phone opens this page with no network for a day (floor/moves.ts). */
export const unstable_dynamicStaleTime = 86_400

/** `/floor/give?work=<work order>` — the warehouse gives the material of one work: scan the thing, and it is given. */
export default function FloorGivePage() {
  return <GivePage />
}
