import { ReturnPage } from '../../../../floor/warehouse/return/ReturnPage'
import { pageTitle } from '../../../../lib/i18n/page-title'

export const generateMetadata = pageTitle('floor-warehouse:returns.title')

/** Visited once, a phone opens this page with no network for a day (floor/moves.ts). */
export const unstable_dynamicStaleTime = 86_400

/** `/floor/return` — what customers send back; `?id=<return>`: "The goods are here", one press; `?code=`: what a scan named. */
export default function FloorReturnPage() {
  return <ReturnPage />
}
