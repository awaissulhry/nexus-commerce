import { FloorStart } from '../../../floor/basket/home/FloorStart'
import { pageTitle } from '../../../lib/i18n/page-title'

export const generateMetadata = pageTitle('titles:floor.home')

/** B-W2b-F6: visited once, a tablet opens this page with no network for a day (floor/moves.ts). */
export const unstable_dynamicStaleTime = 86_400

/** `/floor` — the floor home: the station's tiles and the scan strip (SCR-022); owb-fl5: on a phone, the basket home. */
export default function FloorHomePage() {
  return <FloorStart />
}
