import { LineDisplay } from '../../../../floor/display/LineDisplay'
import { pageTitle } from '../../../../lib/i18n/page-title'

export const generateMetadata = pageTitle('titles:floor.lineBoard')

/** `/floor/display` — the line TV board of a DISPLAY device: read-only, nobody signed in (SCR-173). */
export default function FloorDisplayPage() {
  return <LineDisplay />
}
