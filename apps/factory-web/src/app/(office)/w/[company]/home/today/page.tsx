import { officeTitle } from '../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { Today } from '../../../../../../areas/home/today/Today'

export const generateMetadata = officeTitle('shell:nav.home.today')

/**
 * Home › Today (SCR-029; areas/home/nav.ts, permission home.view). The company layout above loaded the session and
 * draws the Office shell; the page is the client container, which loads Today through the API.
 */
export default function TodayPage() {
  return (
    <Suspense>
      <Today />
    </Suspense>
  )
}
