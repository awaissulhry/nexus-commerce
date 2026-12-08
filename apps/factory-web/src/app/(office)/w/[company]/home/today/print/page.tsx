import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { TodayPrint } from '../../../../../../../areas/home/today/TodayPrint'

export const generateMetadata = officeTitle('titles:office.home.myList')

/** Home › Today › Print my list (opened in a new tab from Today's overflow menu). */
export default function TodayPrintPage() {
  return (
    <Suspense>
      <TodayPrint />
    </Suspense>
  )
}
