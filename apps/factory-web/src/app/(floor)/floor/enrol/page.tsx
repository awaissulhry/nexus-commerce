import { FloorEnrol } from '../../../../floor/enrol/Enrol'
import { pageTitle } from '../../../../lib/i18n/page-title'

export const generateMetadata = pageTitle('titles:floor.setUpThisTablet')

/** `/floor/enrol` — set up this tablet with the office's one-time code (SCR-020); `#token=…` from the QR code. */
export default function FloorEnrolPage() {
  return <FloorEnrol />
}
