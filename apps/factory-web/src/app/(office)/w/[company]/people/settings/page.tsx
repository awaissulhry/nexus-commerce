import { officeTitle } from '../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { OneCardOfAddress } from '../../../../../../lib/one-card/OneCardOfAddress'
import { PeopleSettingsPage } from '../../../../../../areas/people/settings/PeopleSettingsPage'

export const generateMetadata = officeTitle('shell:nav.people.settings')

/**
 * People › People settings (SCR-265; areas/people/nav.ts, permission people.privacy.view): rounding and grace, absence codes,
 * working-time limits, the privacy of people data. The site is the top bar's.
 */
export default function PeopleSettingsRoute() {
  return (
    <Suspense>
      <OneCardOfAddress cards={['switches']}>
        <PeopleSettingsPage />
      </OneCardOfAddress>
    </Suspense>
  )
}
