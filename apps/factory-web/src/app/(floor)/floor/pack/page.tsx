import { PackPhone } from '../../../../floor/tasks/pack/phone/PackPhone'
import { pageTitle } from '../../../../lib/i18n/page-title'

export const generateMetadata = pageTitle('floor:tile.pack')

/** B-W2b-F6: visited once, a tablet opens this page with no network for a day (floor/moves.ts). */
export const unstable_dynamicStaleTime = 86_400

/** `/floor/pack[?box=<shipment>]` — pack a box (SCR-098): scan the pieces in, weigh it, one press closes it and prints its label. */
export default function FloorPackPage() {
  return <PackPhone />
}
