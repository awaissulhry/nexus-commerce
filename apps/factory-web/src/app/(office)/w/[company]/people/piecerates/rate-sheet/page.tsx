import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { RateSheet } from '../../../../../../../areas/people/piecerates/sheet/RateSheet'

export const generateMetadata = officeTitle('titles:office.people.rateSheet')

/** People › Piece rates › Rate sheet (a new tab: for publication and the notice board, printed from the browser). */
export default function PeopleRateSheetPage() {
  return (
    <Suspense>
      <RateSheet />
    </Suspense>
  )
}
