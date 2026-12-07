import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { SettingsHistory } from '../../../../../../../areas/people/settings/history/SettingsHistory'

export const generateMetadata = officeTitle('titles:office.people.peopleSettingsHistory')

/** People › People settings › Audit log (a new tab, audit.read): every change of these settings, newest first. */
export default function PeopleSettingsHistoryRoute() {
  return (
    <Suspense>
      <SettingsHistory />
    </Suspense>
  )
}
