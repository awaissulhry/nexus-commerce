import { Suspense } from 'react'
import { officeTitle } from '../../../../../../shell/office/page-title'
import { Notifications } from '../../../../../../areas/home/notifications/Notifications'

export const generateMetadata = officeTitle('shell:nav.home.notifications')

/** Home › Notifications (SCR-005, B-W2a-40; `?tab=MENTION|ASSIGNMENT|APPROVAL|SYSTEM`, `?state=SNOOZED|DONE`). */
export default function Page() {
  return (
    <Suspense>
      <Notifications />
    </Suspense>
  )
}
