import { preload } from 'react-dom'
import { FloorStart } from '../../../floor/basket/home/FloorStart'
import { programsOnlyOf } from '../../../lib/ahead/files-of'
import { pageTitle } from '../../../lib/i18n/page-title'

export const generateMetadata = pageTitle('titles:floor.home')

/** B-W2b-F6: visited once, a tablet opens this page with no network for a day (floor/moves.ts). */
export const unstable_dynamicStaleTime = 86_400

/** `/floor` — the floor home: the station's tiles and the scan strip (SCR-022); owb-fl5: on a phone, the basket home. */
export default async function FloorHomePage() {
  // With nobody signed in this page leads on to the sign-in: its own program comes beside these.
  for (const program of await programsOnlyOf('(floor)/floor/sign-in', '(floor)/floor')) preload(program, { as: 'script', fetchPriority: 'low' })
  return <FloorStart />
}
